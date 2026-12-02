begin;

alter table public.farm_health_plan_items drop constraint farm_health_plan_items_action_type_check,
  add constraint farm_health_plan_items_action_type_check check (action_type in (
    'vacunacion', 'desparasitacion', 'sangrado', 'tratamiento', 'raspaje_toros', 'control_clinico', 'otro', 'tacto'
  ));

create function public.link_existing_gallagher_work_to_plan(p_farm_id uuid, p_session_id uuid, p_item_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_session public.livestock_work_sessions%rowtype;
  v_item public.farm_health_plan_items%rowtype;
  v_import_id uuid;
  v_action_id uuid;
  v_existing_item uuid;
  v_animals uuid[];
begin
  if not public.is_super_admin() or not public.can_manage_farm(p_farm_id) then
    raise exception 'No tenés permiso para vincular esta jornada.' using errcode = '42501';
  end if;

  select * into v_session from public.livestock_work_sessions
  where id = p_session_id and farm_id = p_farm_id and source = 'gallagher' and status = 'confirmada'
  for update;
  if not found then raise exception 'La jornada confirmada de Gallagher ya no está disponible.'; end if;

  select id into v_import_id from public.livestock_imports
  where id = v_session.created_from_import_id and work_session_id = p_session_id and farm_id = p_farm_id
    and provider = 'gallagher' and status not in ('anulada', 'revertida', 'revertido');
  if not found then raise exception 'No encontramos el CSV original de la jornada.'; end if;

  select * into v_item from public.farm_health_plan_items where id = p_item_id and archived_at is null for share;
  if not found or v_item.action_type not in ('tacto', 'sangrado') or not exists (
    select 1 from public.health_plan_item_farms a where a.item_id = p_item_id and a.farm_id = p_farm_id and a.active
  ) then
    raise exception 'Elegí un trabajo activo de tacto o sangrado disponible para este campo.';
  end if;

  select id, health_plan_item_id into v_action_id, v_existing_item
  from public.livestock_work_session_actions where session_id = p_session_id and action_type = v_item.action_type;
  if v_existing_item = p_item_id then return v_action_id; end if;
  if v_existing_item is not null then raise exception 'Este trabajo ya tiene un vínculo con el plan.'; end if;

  with evidence as (
    select r.animal_id,
      lower(trim(f.value)) as mark
    from public.livestock_import_rows r
    cross join lateral jsonb_each_text(case when jsonb_typeof(r.raw_data->'rawCsv') = 'object'
      then r.raw_data->'rawCsv' else '{}'::jsonb end) f
    where r.import_id = v_import_id and r.animal_id is not null and r.result in ('NUEVO','EXISTENTE')
      and trim(f.value) <> ''
      and (case when v_item.action_type = 'sangrado'
        then lower(trim(f.key)) in ('sangrado.bruceliosis','sangrado.bruceiosis')
        else lower(trim(f.key)) in ('gestacion','gestación') end)
  ), eligible as (
    select animal_id from evidence group by animal_id
    having case when v_item.action_type = 'sangrado' then bool_and(mark = 'yes')
      else bool_or(mark in ('cabeza','cuerpo','cola','vacia','vacía','prenada','preñada'))
        and bool_and(mark in ('cabeza','cuerpo','cola','vacia','vacía','prenada','preñada'))
        and count(distinct (mark in ('vacia','vacía'))) = 1 end
  )
  select array_agg(animal_id) into v_animals from eligible;
  if v_animals is null then raise exception 'El CSV original no tiene marcas compatibles con este trabajo.'; end if;

  if v_item.action_type = 'tacto' and v_session.session_type <> 'tacto' then
    perform public.correct_gallagher_session_type(p_farm_id, p_session_id, v_session.session_type, 'tacto');
  end if;

  insert into public.livestock_work_session_actions as current_action
    (session_id, action_type, action_type_id, source, created_from_import_id, health_plan_item_id, metadata)
  values (p_session_id, v_item.action_type,
    (select id from public.livestock_action_type_catalog where code = v_item.action_type and active),
    'gallagher', v_import_id, p_item_id,
    jsonb_build_object('plan_item_name', v_item.name, 'plan_animal_group', v_item.animal_group, 'linked_after_import', true))
  on conflict (session_id, action_type) do update set health_plan_item_id = excluded.health_plan_item_id,
    created_from_import_id = coalesce(current_action.created_from_import_id, excluded.created_from_import_id),
    metadata = coalesce(current_action.metadata, '{}'::jsonb) || excluded.metadata
  where current_action.health_plan_item_id is null
  returning id into v_action_id;
  if v_action_id is null then raise exception 'Este trabajo ya tiene un vínculo con el plan.'; end if;

  insert into public.livestock_work_session_action_imports(action_id, import_id)
  values (v_action_id, v_import_id) on conflict do nothing;
  insert into public.livestock_work_session_action_animals(action_id, animal_id, created_from_import_id)
  select v_action_id, animal_id, v_import_id from unnest(v_animals) a(animal_id) on conflict do nothing;
  insert into public.livestock_work_session_action_animal_imports(action_id, animal_id, import_id)
  select v_action_id, animal_id, v_import_id from unnest(v_animals) a(animal_id) on conflict do nothing;

  insert into public.audit_logs(actor_id, farm_id, entity_type, entity_id, action, new_data)
  values (auth.uid(), p_farm_id, 'livestock_work_session', p_session_id::text, 'Vincular trabajo al plan existente',
    jsonb_build_object('action_id', v_action_id, 'plan_item_id', p_item_id, 'import_id', v_import_id, 'animals', cardinality(v_animals)));
  return v_action_id;
end;
$$;

revoke all on function public.link_existing_gallagher_work_to_plan(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.link_existing_gallagher_work_to_plan(uuid, uuid, uuid) to authenticated;

commit;
