begin;

alter table public.ear_tag_ranges
  add column herd_id uuid references public.herds(id) on delete set null;

create index ear_tag_ranges_herd_idx on public.ear_tag_ranges(herd_id);

create function public.assign_ear_tag_range_to_herd(p_range_id uuid, p_herd_id uuid, p_expected_herd_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_farm_id uuid;
  v_current_herd_id uuid;
begin
  select registration.farm_id, tag_range.herd_id into v_farm_id, v_current_herd_id
  from public.ear_tag_ranges tag_range
  join public.ear_tag_receipts receipt on receipt.id = tag_range.receipt_id
  join public.farm_renspas registration on registration.id = receipt.renspa_id
  where tag_range.id = p_range_id
  for update of tag_range;

  if v_farm_id is null or auth.uid() is null or not coalesce(public.can_manage_farm(v_farm_id), false) then
    raise exception 'No tenés permiso para asignar este rango de caravanas.' using errcode = '42501';
  end if;

  if v_current_herd_id is not distinct from p_herd_id then return; end if;
  if v_current_herd_id is distinct from p_expected_herd_id then
    raise exception 'El rodeo del rango cambió. Volvé a cargar Caravanas antes de editarlo.';
  end if;

  if p_herd_id is not null and not exists (
    select 1 from public.herds where id = p_herd_id and farm_id = v_farm_id and active
  ) then
    raise exception 'Elegí un rodeo activo del mismo establecimiento.';
  end if;

  update public.ear_tag_ranges set herd_id = p_herd_id where id = p_range_id;
end;
$$;

revoke all on function public.assign_ear_tag_range_to_herd(uuid, uuid, uuid) from public, anon;
grant execute on function public.assign_ear_tag_range_to_herd(uuid, uuid, uuid) to authenticated;

commit;
