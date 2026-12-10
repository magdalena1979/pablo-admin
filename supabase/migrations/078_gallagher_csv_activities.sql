begin;

alter table public.livestock_work_sessions
  add column if not exists gallagher_activity_names text[] not null default '{}';

create or replace function public.confirm_gallagher_csv_activities(
  p_filename text, p_file_hash text, p_headers jsonb, p_rows jsonb,
  p_activities jsonb, p_health_links jsonb
)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  v_activity jsonb;
  v_name text;
  v_code text;
  v_codes text[] := '{}';
  v_names text[] := '{}';
  v_legacy_type text;
  v_result jsonb;
  v_session jsonb;
  v_links jsonb;
  v_receipt uuid;
begin
  if auth.uid() is null or not coalesce(public.is_super_admin(), false) then
    raise exception 'No tenés permiso para confirmar la importación.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_activities) is distinct from 'array'
    or jsonb_typeof(p_health_links) is distinct from 'object' then
    raise exception 'Revisá las actividades y los trabajos del plan.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('gallagher-csv:' || p_file_hash, 0));
  select id, summary into v_receipt, v_result
  from public.gallagher_csv_confirmations where file_hash = p_file_hash;
  if found then
    return v_result || jsonb_build_object('already_imported', true, 'confirmation_id', v_receipt);
  end if;

  for v_activity in select value from jsonb_array_elements(p_activities)
  loop
    v_code := v_activity->>'code';
    v_name := btrim(v_activity->>'name');
    if v_code = '' then
      v_code := public.livestock_catalog_code(v_name);
      if coalesce(v_code, '') = '' or length(v_name) > 80 then
        raise exception 'Ingresá un nombre válido para la actividad nueva.';
      end if;
      if v_code in ('otro', 'tacto', 'sanidad', 'sangrado', 'raspaje_toros', 'tacto_sanidad', 'tacto_y_sanidad') then
        raise exception 'Elegí las actividades disponibles con sus casillas.';
      end if;
      insert into public.livestock_session_type_catalog(code, name, created_by)
        values (v_code, v_name, auth.uid()) on conflict (code) do nothing;
    end if;

    case v_code
      when 'tacto' then v_name := 'Tacto';
      when 'sanidad' then v_name := 'Sanidad';
      when 'sangrado' then v_name := 'Sangrado';
      when 'raspaje_toros' then v_name := 'Raspaje de toros';
      else
        select name into v_name from public.livestock_session_type_catalog
        where code = v_code and active and code not in ('otro', 'tacto_sanidad', 'tacto_y_sanidad');
        if not found then raise exception 'La actividad seleccionada no está disponible.'; end if;
    end case;

    if not (v_code = any(v_codes)) then
      v_codes := array_append(v_codes, v_code);
      v_names := array_append(v_names, v_name);
    end if;
  end loop;

  if 'tacto' = any(v_codes) and jsonb_array_length(p_rows) > 0 and not exists (
    select 1 from jsonb_array_elements(p_rows) r
    where coalesce(nullif(r->>'expectedSex', ''), r->>'sex', '') <> 'macho'
  ) then
    raise exception 'Tacto no corresponde a un archivo de machos.';
  end if;

  v_legacy_type := case
    when 'tacto' = any(v_codes) then 'tacto'
    when 'raspaje_toros' = any(v_codes) then 'raspaje_toros'
    when 'sanidad' = any(v_codes) then 'sanidad'
    else 'otro'
  end;
  v_result := public.confirm_gallagher_csv_with_health_plan(
    p_filename, p_file_hash, p_headers, p_rows, v_legacy_type, p_health_links
  );
  if coalesce((v_result->>'already_imported')::boolean, false) then
    return v_result;
  end if;

  if 'sanidad' = any(v_codes) and jsonb_array_length(v_result->'sessions') = 0 then
    raise exception 'Para guardar Sanidad, vinculá un trabajo del plan.';
  end if;
  for v_session in select value from jsonb_array_elements(v_result->'sessions')
  loop
    if 'sanidad' = any(v_codes) then
      v_links := p_health_links->(v_session->>'farm_id');
      if jsonb_typeof(v_links) is distinct from 'array' then
        raise exception 'Para guardar Sanidad, vinculá un trabajo del plan por cada establecimiento.';
      end if;
      if jsonb_array_length(v_links) = 0 then
        raise exception 'Para guardar Sanidad, vinculá un trabajo del plan por cada establecimiento.';
      end if;
    end if;
    update public.livestock_work_sessions set gallagher_activity_names = v_names
    where id = (v_session->>'session_id')::uuid and created_by = auth.uid();
    if not found then raise exception 'No se pudieron guardar las actividades de la jornada.'; end if;
  end loop;
  return v_result;
end;
$$;

revoke all on function public.confirm_gallagher_csv_activities(text, text, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_gallagher_csv_activities(text, text, jsonb, jsonb, jsonb, jsonb) to authenticated;

commit;
