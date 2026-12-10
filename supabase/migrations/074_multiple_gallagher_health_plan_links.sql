begin;

-- Retire the old uniqueness rule regardless of its name. A database that
-- already went through this migration will have no matching constraint.
do $$
declare
  v_constraint name;
begin
  for v_constraint in
    select c.conname
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.livestock_work_session_actions'::regclass
      and c.contype = 'u'
      and array(
        select a.attname::text
        from pg_catalog.pg_attribute a
        where a.attrelid = c.conrelid and a.attnum = any(c.conkey)
        order by a.attname
      ) = array['action_type', 'session_id']
  loop
    execute format('alter table public.livestock_work_session_actions drop constraint %I', v_constraint);
  end loop;
end;
$$;

create unique index if not exists livestock_work_session_unlinked_action_type_unique
  on public.livestock_work_session_actions(session_id, action_type)
  where health_plan_item_id is null;

create unique index if not exists livestock_work_session_plan_item_unique
  on public.livestock_work_session_actions(session_id, health_plan_item_id)
  where health_plan_item_id is not null;

-- The generic importer still consolidates actions that have no plan item.
do $$
declare
  v_proc regprocedure;
  v_definition text;
  v_conflict constant text := 'on conflict(session_id,action_type) do update';
  v_updated_conflict constant text := 'on conflict(session_id,action_type) where health_plan_item_id is null do update';
begin
  select p.oid::regprocedure into strict v_proc
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'import_livestock_provider_v2';
  v_definition := pg_catalog.pg_get_functiondef(v_proc);
  if strpos(v_definition, v_updated_conflict) > 0 then
    return;
  end if;
  if strpos(v_definition, v_conflict) = 0 then
    raise exception 'No se encontró el conflicto de acciones del importador flexible.';
  end if;
  execute replace(v_definition, v_conflict, v_updated_conflict);
end;
$$;

create or replace function public.link_gallagher_session_plan_items(p_farm_id uuid, p_session_id uuid, p_links jsonb)
returns uuid[]
language plpgsql security definer set search_path = ''
as $$
declare
  v_session public.livestock_work_sessions%rowtype;
  v_item public.farm_health_plan_items%rowtype;
  v_import_id uuid;
  v_action_id uuid;
  v_ids uuid[] := '{}';
  v_choice jsonb;
  v_all boolean;
begin
  if not public.is_super_admin() or not public.can_manage_farm(p_farm_id) then
    raise exception 'No tenés permiso para vincular esta jornada.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_links) is distinct from 'array' then
    raise exception 'Revisá los trabajos seleccionados del plan sanitario.';
  end if;

  select * into v_session from public.livestock_work_sessions
  where id = p_session_id and farm_id = p_farm_id and source = 'gallagher' and status = 'confirmada'
  for update;
  if not found then raise exception 'La jornada confirmada de Gallagher ya no está disponible.'; end if;

  select id into v_import_id from public.livestock_imports
  where id = v_session.created_from_import_id and work_session_id = p_session_id and farm_id = p_farm_id
    and provider = 'gallagher' and status not in ('anulada', 'revertida', 'revertido')
  for share;
  if not found then raise exception 'No encontramos el CSV original de la jornada.'; end if;

  for v_choice in select value from jsonb_array_elements(p_links) order by value->>'itemId'
  loop
    select * into v_item from public.farm_health_plan_items where id = (v_choice->>'itemId')::uuid
      and archived_at is null for share;
    if not found or not exists (
      select 1 from public.health_plan_item_farms
      where item_id = v_item.id and farm_id = p_farm_id and active
    ) then raise exception 'Elegí trabajos activos del plan disponibles para este establecimiento.'; end if;

    v_all := coalesce((v_choice->>'allAnimals')::boolean, false);
    insert into public.livestock_work_session_actions
      (session_id, action_type, action_type_id, source, created_from_import_id, health_plan_item_id, metadata)
    values (p_session_id, v_item.action_type,
      (select id from public.livestock_action_type_catalog where code = v_item.action_type and active),
      'gallagher', v_import_id, v_item.id,
      jsonb_build_object('plan_item_name', v_item.name, 'plan_animal_group', v_item.animal_group, 'scope_confirmed_for_all', v_all))
    on conflict (session_id, health_plan_item_id) where health_plan_item_id is not null do nothing
    returning id into v_action_id;
    if v_action_id is null then
      select id into v_action_id from public.livestock_work_session_actions
      where session_id = p_session_id and health_plan_item_id = v_item.id;
      v_ids := array_append(v_ids, v_action_id);
      continue;
    end if;
    v_ids := array_append(v_ids, v_action_id);

    insert into public.livestock_work_session_action_imports(action_id, import_id)
    values (v_action_id, v_import_id) on conflict do nothing;

    with rows as (
      select r.animal_id, r.raw_data from public.livestock_import_rows r
      where r.import_id = v_import_id and r.animal_id is not null and r.result in ('NUEVO', 'EXISTENTE')
    ), evidence as (
      select r.animal_id, lower(trim(f.value)) as mark from rows r
      cross join lateral jsonb_each_text(case when jsonb_typeof(r.raw_data->'rawCsv') = 'object'
        then r.raw_data->'rawCsv' else '{}'::jsonb end) f
      where trim(f.value) <> '' and (
        (v_item.action_type = 'sangrado' and lower(trim(f.key)) in ('sangrado.bruceliosis','sangrado.bruceiosis'))
        or (v_item.action_type = 'tacto' and lower(trim(f.key)) in ('gestacion','gestación'))
      )
    ), eligible as (
      select r.animal_id from rows r where v_all
      union
      select e.animal_id from evidence e group by e.animal_id
      having case when v_item.action_type = 'sangrado' then bool_and(e.mark = 'yes')
        else bool_and(e.mark in ('cabeza','cuerpo','cola','vacia','vacía','prenada','preñada'))
          and count(distinct (e.mark in ('vacia','vacía'))) = 1 end
    )
    insert into public.livestock_work_session_action_animals(action_id, animal_id, created_from_import_id)
    select v_action_id, animal_id, v_import_id from eligible on conflict do nothing;

    insert into public.livestock_work_session_action_animal_imports(action_id, animal_id, import_id)
    select v_action_id, animal_id, v_import_id from public.livestock_work_session_action_animals
    where action_id = v_action_id on conflict do nothing;

    insert into public.audit_logs(actor_id, farm_id, entity_type, entity_id, action, new_data)
    values (auth.uid(), p_farm_id, 'livestock_work_session', p_session_id::text, 'Vincular trabajo al plan',
      jsonb_build_object('action_id', v_action_id, 'plan_item_id', v_item.id, 'import_id', v_import_id));
  end loop;
  return v_ids;
end;
$$;

revoke all on function public.link_gallagher_session_plan_items(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.link_gallagher_session_plan_items(uuid, uuid, jsonb) to authenticated;

create or replace function public.link_existing_gallagher_work_to_plan(p_farm_id uuid, p_session_id uuid, p_item_id uuid)
returns uuid language sql security invoker set search_path = ''
as $$
  select (public.link_gallagher_session_plan_items(p_farm_id, p_session_id, jsonb_build_array(
    jsonb_build_object('itemId', p_item_id, 'allAnimals', false))))[1]
$$;

create or replace function public.confirm_gallagher_csv_with_health_plan(
  p_filename text, p_file_hash text, p_headers jsonb, p_rows jsonb, p_session_type text, p_health_links jsonb
)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  v_result jsonb;
  v_session jsonb;
  v_farm uuid;
  v_session_id uuid;
  v_choices jsonb;
begin
  if p_session_type is null or p_session_type not in ('sanidad', 'tacto_sanidad', 'otro', 'tacto', 'raspaje_toros')
    or jsonb_typeof(p_health_links) is distinct from 'object' then
    raise exception 'Revisá el tipo de jornada y sus vínculos con el plan sanitario.';
  end if;
  v_result := public.confirm_gallagher_csv_with_session_type(p_filename, p_file_hash, p_headers, p_rows,
    case p_session_type when 'tacto_sanidad' then 'tacto' when 'sanidad' then 'otro' else p_session_type end);
  if coalesce((v_result->>'already_imported')::boolean, false) then return v_result; end if;
  for v_session in select value from jsonb_array_elements(v_result->'sessions')
  loop
    v_farm := (v_session->>'farm_id')::uuid;
    v_session_id := (v_session->>'session_id')::uuid;
    if p_session_type = 'sanidad' then
      update public.livestock_work_sessions set session_type = 'sanidad', updated_at = now(),
        type_id = (select id from public.livestock_session_type_catalog where code = 'sanidad' and active)
      where id = v_session_id and farm_id = v_farm and created_by = auth.uid() and lower(session_type) = 'otro';
      if not found then raise exception 'No se pudo clasificar la jornada sanitaria.'; end if;
    end if;
    v_choices := p_health_links->(v_farm::text);
    if v_choices is null then continue; end if;
    if jsonb_typeof(v_choices) = 'object' then
      if nullif(trim(v_choices->>'itemId'), '') is null then continue; end if;
      v_choices := jsonb_build_array(v_choices);
    end if;
    perform public.link_gallagher_session_plan_items(v_farm, v_session_id, v_choices);
  end loop;
  return v_result;
end;
$$;

commit;
