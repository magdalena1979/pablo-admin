begin;

create function public.assign_herd_to_gallagher_session(
  p_farm_id uuid, p_session_id uuid, p_herd_id uuid, p_expected_herd_id uuid
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_previous_herd_id uuid;
begin
  if auth.uid() is null or not coalesce(public.is_super_admin(), false)
    or not coalesce(public.can_manage_farm(p_farm_id), false) then
    raise exception 'No tenés permiso para asignar el rodeo de esta jornada.' using errcode = '42501';
  end if;

  select herd_id into v_previous_herd_id
  from public.livestock_work_sessions
  where id = p_session_id and farm_id = p_farm_id and source = 'gallagher' and status = 'confirmada'
  for update;
  if not found then
    raise exception 'La jornada confirmada de Gallagher ya no está disponible.';
  end if;

  if v_previous_herd_id is not distinct from p_herd_id then return; end if;
  if v_previous_herd_id is distinct from p_expected_herd_id then
    raise exception 'El rodeo de la jornada cambió. Cerrá y volvé a abrir la revisión.';
  end if;

  if p_herd_id is not null then
    perform 1 from public.herds where id = p_herd_id and farm_id = p_farm_id and active for share;
    if not found then raise exception 'Elegí un rodeo activo del mismo establecimiento.'; end if;
  end if;

  update public.livestock_work_sessions set herd_id = p_herd_id where id = p_session_id;
  insert into public.audit_logs (actor_id, farm_id, entity_type, entity_id, action, old_data, new_data)
  values (auth.uid(), p_farm_id, 'livestock_work_session', p_session_id::text, 'Asignar rodeo de jornada',
    jsonb_build_object('herd_id', v_previous_herd_id), jsonb_build_object('herd_id', p_herd_id));
end;
$$;

revoke all on function public.assign_herd_to_gallagher_session(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.assign_herd_to_gallagher_session(uuid, uuid, uuid, uuid) to authenticated;

commit;
