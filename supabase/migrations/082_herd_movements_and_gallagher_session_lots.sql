begin;

alter table public.livestock_work_sessions
  add column lot_id uuid references public.lots(id) on delete set null,
  add column lot_name text;

alter table public.livestock_movements
  add column herd_id uuid references public.herds(id) on delete restrict,
  add column from_lot_id uuid references public.lots(id) on delete restrict,
  add column to_lot_id uuid references public.lots(id) on delete restrict,
  drop constraint livestock_movements_animal_count_check,
  add constraint livestock_movements_animal_count_check check (
    animal_count > 0 or (animal_count = 0 and herd_id is not null and operation = 'traslado')
  );

create function public.create_herd_with_lot(p_farm_id uuid, p_name text, p_lot_id uuid)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  if not coalesce(public.can_manage_farm(p_farm_id), false) then
    raise exception 'No tenés permiso para crear rodeos en este establecimiento.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.lots where id = p_lot_id and farm_id = p_farm_id and active) then
    raise exception 'Elegí un lote activo del establecimiento.';
  end if;
  if nullif(btrim(p_name), '') is null then raise exception 'Ingresá el nombre del rodeo.'; end if;
  insert into public.herds (farm_id, name, lot_id) values (p_farm_id, btrim(p_name), p_lot_id);
end;
$$;

create function public.move_herd_to_lot(p_herd_id uuid, p_lot_id uuid, p_expected_lot_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_herd public.herds%rowtype;
  v_count integer;
begin
  if auth.uid() is null then
    raise exception 'Iniciá sesión para registrar el movimiento.' using errcode = '42501';
  end if;
  select * into v_herd from public.herds where id = p_herd_id and active for update;
  if not found or not coalesce(public.can_manage_farm(v_herd.farm_id), false) then
    raise exception 'No tenés permiso para mover este rodeo.' using errcode = '42501';
  end if;
  if v_herd.lot_id = p_lot_id then return; end if;
  if v_herd.lot_id is distinct from p_expected_lot_id then
    raise exception 'El lote actual cambió. Volvé a cargar los rodeos antes de moverlo.';
  end if;
  if not exists (select 1 from public.lots where id = p_lot_id and farm_id = v_herd.farm_id and active) then
    raise exception 'Elegí un lote activo del establecimiento.';
  end if;

  update public.animals set lot_id = p_lot_id
    where farm_id = v_herd.farm_id and herd_id = v_herd.id and active and reverted_at is null;
  get diagnostics v_count = row_count;
  insert into public.livestock_movements
    (farm_id, herd_id, from_lot_id, to_lot_id, operation, status, occurred_on, animal_count, created_by, confirmed_by, confirmed_at)
  values
    (v_herd.farm_id, v_herd.id, v_herd.lot_id, p_lot_id, 'traslado', 'confirmado',
      (now() at time zone 'America/Argentina/Buenos_Aires')::date, v_count, auth.uid(), auth.uid(), now());
  update public.herds set lot_id = p_lot_id where id = v_herd.id;
end;
$$;

create function public.confirm_gallagher_csv_with_session_location(
  p_filename text, p_file_hash text, p_headers jsonb, p_rows jsonb,
  p_activities jsonb, p_health_links jsonb, p_confirmed_groups jsonb, p_locations jsonb
)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  v_result jsonb;
  v_session jsonb;
  v_location jsonb;
  v_farm uuid;
  v_lot uuid;
  v_lot_name text;
  v_herd uuid;
begin
  v_result := public.confirm_gallagher_csv_plan_groups(
    p_filename, p_file_hash, p_headers, p_rows, p_activities, p_health_links, p_confirmed_groups
  );
  if coalesce((v_result->>'already_imported')::boolean, false) then return v_result; end if;
  for v_session in select value from jsonb_array_elements(v_result->'sessions')
  loop
    v_farm := (v_session->>'farm_id')::uuid;
    v_location := p_locations->(v_farm::text);
    if v_location is null then continue; end if;
    v_lot := (v_location->>'lotId')::uuid;
    v_herd := (v_location->>'herdId')::uuid;
    select name into v_lot_name from public.lots where id = v_lot and farm_id = v_farm;
    if v_lot is not null and not found then raise exception 'El lote no corresponde al establecimiento.'; end if;
    if v_herd is not null and not exists (select 1 from public.herds where id = v_herd and farm_id = v_farm) then
      raise exception 'El rodeo no corresponde al establecimiento.';
    end if;
    update public.livestock_work_sessions
      set lot_id = v_lot, lot_name = v_lot_name, herd_id = coalesce(v_herd, herd_id)
      where id = (v_session->>'session_id')::uuid and farm_id = v_farm;
    if not found then raise exception 'No se pudo guardar la ubicación de la jornada.'; end if;
  end loop;
  return v_result;
end;
$$;

revoke all on function public.create_herd_with_lot(uuid, text, uuid) from public, anon;
grant execute on function public.create_herd_with_lot(uuid, text, uuid) to authenticated;
revoke all on function public.move_herd_to_lot(uuid, uuid, uuid) from public, anon;
grant execute on function public.move_herd_to_lot(uuid, uuid, uuid) to authenticated;
revoke all on function public.confirm_gallagher_csv_with_session_location(text, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.confirm_gallagher_csv_with_session_location(text, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

commit;
