begin;

alter table public.animals
  add column health_plan_group text,
  add column health_plan_group_confirmation_id uuid
    references public.gallagher_csv_confirmations(id) on delete set null;

create function public.confirm_gallagher_csv_plan_groups(
  p_filename text, p_file_hash text, p_headers jsonb, p_rows jsonb,
  p_activities jsonb, p_health_links jsonb, p_confirmed_groups jsonb
)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  v_result jsonb;
  v_choice record;
  v_animal record;
  v_receipt uuid;
begin
  if auth.uid() is null or not coalesce(public.is_super_admin(), false) then
    raise exception 'No tenés permiso para confirmar la importación.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_confirmed_groups) is distinct from 'object' then
    raise exception 'Revisá los grupos confirmados.';
  end if;
  v_result := public.confirm_gallagher_csv_activities(
    p_filename, p_file_hash, p_headers, p_rows, p_activities, p_health_links
  );
  if coalesce((v_result->>'already_imported')::boolean, false) then return v_result; end if;
  v_receipt := (v_result->>'confirmation_id')::uuid;

  for v_choice in select key, value from jsonb_each_text(p_confirmed_groups) order by key
  loop
    select a.id, a.farm_id, a.sex, a.health_plan_group, c.name as category, h.name as herd
    into v_animal
    from public.animals a
    left join public.livestock_categories c on c.id = a.category_id
    left join public.herds h on h.id = a.herd_id
    where a.active and a.reverted_at is null
      and a.farm_id::text = split_part(v_choice.key, ':', 1)
      and a.electronic_id = split_part(v_choice.key, ':', 2)
      and exists (
        select 1 from public.ear_tag_session_links l
        where l.animal_id = a.id and l.confirmation_id = v_receipt
      )
    for update of a;
    if not found then
      raise exception 'Uno de los animales seleccionados quedó pendiente de vincular.';
    end if;
    if not exists (
      select 1 from public.health_plan_item_farms f
      join public.farm_health_plan_items p on p.id = f.item_id
      where f.farm_id = v_animal.farm_id and f.active and p.archived_at is null
        and p.animal_group = v_choice.value and btrim(p.animal_group) <> ''
    ) then
      raise exception 'El grupo elegido ya no está disponible para el establecimiento.';
    end if;
    if (v_choice.value = 'Toros' and v_animal.sex = 'hembra')
      or (v_choice.value in ('Vacas', 'Vacas paridas de otoño', 'Vaquillonas de primer servicio de otoño')
        and v_animal.sex = 'macho') then
      raise exception 'El grupo elegido no corresponde al sexo registrado del animal.';
    end if;
    if v_animal.health_plan_group is not null
      or lower(btrim(v_animal.category)) in ('toro', 'vaca')
      or exists (
        select 1 from public.health_plan_item_farms f
        join public.farm_health_plan_items p on p.id = f.item_id
        where f.farm_id = v_animal.farm_id and f.active and p.archived_at is null
          and p.animal_group = v_animal.herd
      ) then
      raise exception 'La clasificación de un animal cambió. Revisá nuevamente el archivo.';
    end if;
    update public.animals
    set health_plan_group = v_choice.value, health_plan_group_confirmation_id = v_receipt, updated_at = now()
    where id = v_animal.id;
    if not found then raise exception 'No se pudo confirmar el grupo del animal.'; end if;
  end loop;
  return v_result;
end;
$$;

revoke all on function public.confirm_gallagher_csv_plan_groups(text, text, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_gallagher_csv_plan_groups(text, text, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

commit;
