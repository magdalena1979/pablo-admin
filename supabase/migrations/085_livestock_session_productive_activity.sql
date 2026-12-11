begin;

alter table public.livestock_work_sessions
  add column productive_activity text
  check (productive_activity in ('cria', 'recria', 'terminacion'));

create function public.default_livestock_session_productive_activity()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_configured text[];
begin
  select f.livestock_activities into v_configured from public.farms f where f.id = new.farm_id;
  if new.productive_activity is null then
    if cardinality(v_configured) = 1 then new.productive_activity := v_configured[1]; end if;
  elsif not coalesce(new.productive_activity = any(v_configured), false) then
    raise exception 'Elegí una actividad productiva configurada en el establecimiento.';
  end if;
  return new;
end;
$$;

create trigger default_livestock_session_productive_activity
before insert on public.livestock_work_sessions for each row
execute function public.default_livestock_session_productive_activity();

create function public.confirm_gallagher_csv_with_productive_activity(
  p_filename text, p_file_hash text, p_headers jsonb, p_rows jsonb,
  p_activities jsonb, p_health_links jsonb, p_confirmed_groups jsonb, p_locations jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_result jsonb;
  v_session jsonb;
  v_farm uuid;
  v_configured text[];
  v_activity text;
begin
  v_result := public.confirm_gallagher_csv_with_session_location(
    p_filename, p_file_hash, p_headers, p_rows, p_activities, p_health_links, p_confirmed_groups, p_locations
  );
  if coalesce((v_result->>'already_imported')::boolean, false) then return v_result; end if;

  for v_session in select value from jsonb_array_elements(v_result->'sessions') loop
    v_farm := (v_session->>'farm_id')::uuid;
    select livestock_activities into v_configured from public.farms where id = v_farm;
    if coalesce(cardinality(v_configured), 0) = 0 then continue; end if;
    v_activity := case when cardinality(v_configured) = 1 then v_configured[1]
      else nullif(p_locations->(v_farm::text)->>'activity', '') end;
    if v_activity is null or not (v_activity = any(v_configured)) then
      raise exception 'Elegí una actividad productiva del establecimiento antes de confirmar la jornada.';
    end if;
    update public.livestock_work_sessions set productive_activity = v_activity
    where id = (v_session->>'session_id')::uuid and farm_id = v_farm;
    if not found then raise exception 'No se pudo guardar la actividad de la jornada.'; end if;
  end loop;
  return v_result;
end;
$$;

revoke all on function public.confirm_gallagher_csv_with_productive_activity(text, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.confirm_gallagher_csv_with_productive_activity(text, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

create function public.assign_gallagher_session_productive_activity(
  p_farm_id uuid, p_session_id uuid, p_activity text, p_expected_activity text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_previous text;
  v_configured text[];
begin
  if auth.uid() is null or not coalesce(public.is_super_admin(), false)
    or not coalesce(public.can_manage_farm(p_farm_id), false) then
    raise exception 'No tenés permiso para asignar la actividad de esta jornada.' using errcode = '42501';
  end if;
  select livestock_activities into v_configured from public.farms where id = p_farm_id;
  if p_activity is null or not coalesce(p_activity = any(v_configured), false) then
    raise exception 'Elegí una actividad configurada en el establecimiento.';
  end if;
  select productive_activity into v_previous from public.livestock_work_sessions
  where id = p_session_id and farm_id = p_farm_id and source = 'gallagher' and status = 'confirmada'
  for update;
  if not found then raise exception 'La jornada confirmada de Gallagher ya no está disponible.'; end if;
  if v_previous is not distinct from p_activity then return; end if;
  if v_previous is distinct from p_expected_activity then
    raise exception 'La actividad cambió. Cerrá y volvé a abrir la revisión.';
  end if;
  update public.livestock_work_sessions set productive_activity = p_activity where id = p_session_id;
  insert into public.audit_logs (actor_id, farm_id, entity_type, entity_id, action, old_data, new_data)
  values (auth.uid(), p_farm_id, 'livestock_work_session', p_session_id::text, 'Asignar actividad productiva',
    jsonb_build_object('productive_activity', v_previous), jsonb_build_object('productive_activity', p_activity));
end;
$$;

revoke all on function public.assign_gallagher_session_productive_activity(uuid, uuid, text, text) from public, anon;
grant execute on function public.assign_gallagher_session_productive_activity(uuid, uuid, text, text) to authenticated;

commit;
