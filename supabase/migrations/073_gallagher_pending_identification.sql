begin;

create table public.gallagher_pending_readings (
  confirmation_id uuid not null references public.gallagher_csv_confirmations(id),
  row_number integer not null,
  farm_id uuid references public.farms(id),
  client_id uuid references public.clients(id),
  renspa_id uuid references public.farm_renspas(id),
  electronic_id text,
  visual_tag text,
  reported_sex text,
  event_date timestamptz not null,
  source_date date not null,
  notes text,
  raw_csv jsonb not null,
  animal_id uuid references public.animals(id),
  linked_at timestamptz,
  linked_by uuid references public.profiles(id),
  primary key (confirmation_id, row_number),
  check (electronic_id is not null or visual_tag is not null)
);
alter table public.gallagher_pending_readings enable row level security;
revoke all on public.gallagher_pending_readings from public, anon, authenticated;
create index gallagher_pending_eid_idx on public.gallagher_pending_readings(electronic_id) where animal_id is null;
create index gallagher_pending_visual_idx on public.gallagher_pending_readings(visual_tag) where animal_id is null;

alter function public.confirm_gallagher_csv_links(text,text,jsonb,jsonb) rename to confirm_gallagher_csv_registered_links;
revoke all on function public.confirm_gallagher_csv_registered_links(text,text,jsonb,jsonb) from authenticated;

create function public.confirm_gallagher_csv_links(p_filename text, p_file_hash text, p_headers jsonb, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item jsonb; accepted jsonb := '[]'; deferred jsonb := '[]'; result jsonb;
  receipt uuid; eid text; visual text; farm uuid; client uuid; renspa uuid; candidate record; matches uuid[];
  reading_date date; reading_time text; reader uuid := auth.uid();
begin
  if reader is null or not coalesce(public.is_super_admin(),false) then
    raise exception 'No tenés permiso para confirmar la vinculación' using errcode='42501';
  end if;
  if nullif(trim(p_filename),'') is null or coalesce(p_file_hash,'') !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_typeof(p_headers) is distinct from 'array' then
    raise exception 'Archivo o encabezados inválidos';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 10000 then raise exception 'El archivo debe tener entre 1 y 10000 lecturas'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gallagher-csv:'||p_file_hash,0));
  select id,summary into receipt,result from public.gallagher_csv_confirmations where file_hash=p_file_hash;
  if found then return result||jsonb_build_object('already_imported',true,'confirmation_id',receipt); end if;

  for item in select value from jsonb_array_elements(p_rows) loop
    if item->'reviewPending' is distinct from 'true'::jsonb then
      accepted := accepted||jsonb_build_array(item);
      continue;
    end if;
    eid := nullif(regexp_replace(item->>'eid','\s','','g'),'');
    visual := nullif(trim(item->>'tag'),'');
    if (eid is null and visual is null) or (eid is not null and eid !~ '^[0-9]{15}$')
      or jsonb_typeof(item->'rawCsv') is distinct from 'object'
      or coalesce(item->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Fila %: identificación, fecha o datos originales inválidos',item->>'row';
    end if;
    reading_date := (item->>'date')::date;
    reading_time := nullif(trim(item->>'time'),'');
    if reading_time is not null and reading_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then
      raise exception 'Fila %: hora inválida',item->>'row';
    end if;
    farm := (item#>>'{destination,farmId}')::uuid;
    client := (item#>>'{destination,clientId}')::uuid;
    renspa := (item#>>'{destination,renspaId}')::uuid;

    -- A visual number is unique only within its farm.
    if eid is null and farm is not null then
      select a.electronic_id, f.client_id, stock_receipt.renspa_id, r.target_sex into candidate
      from public.animals a
      join public.farms f on f.id=a.farm_id
      join public.ear_tags t on t.electronic_id=a.electronic_id and t.animal_id=a.id
      join public.ear_tag_ranges r on r.id=t.range_id
      join public.ear_tag_receipts stock_receipt on stock_receipt.id=r.receipt_id
      where a.farm_id=farm and a.tag_number=visual and a.active and a.reverted_at is null
        and (client is null or f.client_id=client) and (renspa is null or stock_receipt.renspa_id=renspa);
      if found then
        accepted := accepted||jsonb_build_array(item||jsonb_build_object(
          'eid',candidate.electronic_id,'expectedFarmId',farm,'expectedClientId',candidate.client_id,
          'expectedRenspaId',candidate.renspa_id,'expectedSex',candidate.target_sex));
        continue;
      end if;
    end if;

    matches := null;
    if renspa is null and (eid is not null or farm is not null) then
      select array_agg(a.id) into matches from public.animals a
      join public.farms f on f.id=a.farm_id
      where a.active and f.active and a.reverted_at is null
        and (eid is null or a.electronic_id=eid)
        and (visual is null or a.tag_number=visual)
        and (farm is null or a.farm_id=farm)
        and (client is null or f.client_id=client)
        and (nullif(item->>'sex','') is null or a.sex=item->>'sex')
        and (eid is null or not exists(select 1 from public.ear_tags t where t.electronic_id=eid));
    end if;
    deferred := deferred||jsonb_build_array(item||jsonb_build_object(
      'eid',eid,'tag',visual,'farmId',farm,'clientId',client,'renspaId',renspa,
      'autoAnimal',case when cardinality(matches)=1 then matches[1] end,
      'eventDate',(reading_date::text||' '||coalesce(reading_time,'00:00:00'))::timestamp at time zone 'America/Argentina/Buenos_Aires'));
  end loop;

  if jsonb_array_length(accepted)>0 then
    result := public.confirm_gallagher_csv_registered_links(p_filename,p_file_hash,p_headers,accepted);
    receipt := (result->>'confirmation_id')::uuid;
  else
    insert into public.gallagher_csv_confirmations(file_hash,filename_original,source_headers,source_rows,imported_by)
    values(p_file_hash,trim(p_filename),p_headers,p_rows,reader) returning id into receipt;
    result := jsonb_build_object('confirmation_id',receipt,'already_imported',false,
      'animals',0,'created',0,'existing',0,'tags_used',0,'sessions','[]'::jsonb);
  end if;
  insert into public.gallagher_pending_readings(confirmation_id,row_number,farm_id,client_id,renspa_id,
    electronic_id,visual_tag,reported_sex,event_date,source_date,notes,raw_csv)
  select receipt,(x->>'row')::integer,(x->>'farmId')::uuid,(x->>'clientId')::uuid,(x->>'renspaId')::uuid,
    x->>'eid',x->>'tag',nullif(x->>'sex',''),(x->>'eventDate')::timestamptz,(x->>'date')::date,x->>'notes',x->'rawCsv'
  from jsonb_array_elements(deferred) x;
  result := result||jsonb_build_object('readings',jsonb_array_length(p_rows),'pending',jsonb_array_length(deferred));
  update public.gallagher_csv_confirmations set source_rows=p_rows,summary=result where id=receipt;
  for item in select value from jsonb_array_elements(deferred) where value->>'autoAnimal' is not null loop
    perform public.link_animal_pending_reading((item->>'autoAnimal')::uuid,receipt,(item->>'row')::integer);
  end loop;
  select summary into result from public.gallagher_csv_confirmations where id=receipt;
  return result;
end;
$$;
revoke all on function public.confirm_gallagher_csv_links(text,text,jsonb,jsonb) from public,anon;
grant execute on function public.confirm_gallagher_csv_links(text,text,jsonb,jsonb) to authenticated;

create function public.update_animal_identifiers(
  p_animal_id uuid, p_visual text, p_eid text, p_previous_visual text, p_previous_eid text
) returns void language plpgsql security definer set search_path='' as $$
declare
  animal public.animals%rowtype; stock record;
  visual text := nullif(trim(p_visual),'');
  eid text := nullif(regexp_replace(p_eid,'\s','','g'),'');
begin
  if auth.uid() is null or not coalesce(public.is_super_admin(),false) then
    raise exception 'No tenés permiso para editar la identificación' using errcode='42501';
  end if;
  if (eid is null and visual is null) or (eid is not null and eid !~ '^[0-9]{15}$') then
    raise exception 'Ingresá una caravana visual o un EID válido de 15 dígitos.';
  end if;
  -- Stock is locked before the animal, in the same order as CSV confirmation.
  if eid is not null then
    perform pg_advisory_xact_lock(hashtextextended('animal-eid:'||eid,0));
    select t.id,t.animal_id,t.status,registry.farm_id,r.target_sex into stock
    from public.ear_tags t
    join public.ear_tag_ranges r on r.id=t.range_id
    join public.ear_tag_receipts receipt on receipt.id=r.receipt_id
    join public.farm_renspas registry on registry.id=receipt.renspa_id
    where t.electronic_id=eid for update of t;
  end if;
  select * into animal from public.animals where id=p_animal_id and active and reverted_at is null for update;
  if not found then raise exception 'El animal no está disponible.'; end if;
  if animal.tag_number is distinct from nullif(p_previous_visual,'') or animal.electronic_id is distinct from p_previous_eid then
    raise exception 'La identificación cambió. Volvé a abrir la ficha para editarla.';
  end if;
  if animal.tag_number is not distinct from visual and animal.electronic_id is not distinct from eid then return; end if;
  if eid is not null and eid is distinct from animal.electronic_id then
    if exists(select 1 from public.animals a where a.electronic_id=eid and a.id<>animal.id) then
      raise exception 'El EID ya pertenece a otro animal.';
    end if;
    if stock.id is not null then
      if stock.farm_id<>animal.farm_id or (stock.animal_id is not null and stock.animal_id<>animal.id)
        or (animal.sex is not null and animal.sex<>stock.target_sex) then
        raise exception 'El EID no es compatible con el animal o su establecimiento.';
      end if;
      update public.ear_tags set status='utilizada',animal_id=animal.id,used_at=now(),used_by=auth.uid()
      where id=stock.id and status='disponible';
    end if;
  end if;
  update public.animals set tag_number=visual,electronic_id=eid,
    electronic_id_raw=case when electronic_id is distinct from eid then eid else electronic_id_raw end,
    updated_at=now() where id=animal.id;
  insert into public.audit_logs(actor_id,farm_id,entity_type,entity_id,action,old_data,new_data)
  values(auth.uid(),animal.farm_id,'animal',animal.id::text,'Editar identificación',
    jsonb_build_object('tag_number',animal.tag_number,'electronic_id',animal.electronic_id),
    jsonb_build_object('tag_number',visual,'electronic_id',eid));
exception when unique_violation then raise exception 'La caravana visual o el EID ya está asignado.';
end;
$$;
revoke all on function public.update_animal_identifiers(uuid,text,text,text,text) from public,anon;
grant execute on function public.update_animal_identifiers(uuid,text,text,text,text) to authenticated;

create function public.list_animal_pending_readings(p_animal_id uuid)
returns table(confirmation_id uuid,row_number integer,filename text,source_date date,electronic_id text,visual_tag text)
language sql stable security definer set search_path='' as $$
  select p.confirmation_id,p.row_number,c.filename_original,p.source_date,p.electronic_id,p.visual_tag
  from public.animals a
  join public.farms f on f.id=a.farm_id
  join public.gallagher_pending_readings p on
    (p.electronic_id is null or p.electronic_id=a.electronic_id)
    and (p.visual_tag is null or p.visual_tag=a.tag_number)
    and (p.reported_sex is null or a.sex is null or p.reported_sex=a.sex)
    and (p.farm_id is null or p.farm_id=a.farm_id)
    and (p.client_id is null or p.client_id=f.client_id)
  join public.gallagher_csv_confirmations c on c.id=p.confirmation_id
  where auth.uid() is not null and public.is_super_admin() and a.id=p_animal_id and a.active
    and a.reverted_at is null and p.animal_id is null
    and (p.renspa_id is null or exists(
      select 1 from public.ear_tags t
      join public.ear_tag_ranges r on r.id=t.range_id
      join public.ear_tag_receipts receipt on receipt.id=r.receipt_id
      where t.animal_id=a.id and t.electronic_id=a.electronic_id and receipt.renspa_id=p.renspa_id
    ))
  order by p.source_date desc,p.confirmation_id,p.row_number;
$$;
revoke all on function public.list_animal_pending_readings(uuid) from public,anon;
grant execute on function public.list_animal_pending_readings(uuid) to authenticated;

create function public.link_animal_pending_reading(p_animal_id uuid, p_confirmation_id uuid, p_row_number integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  animal public.animals%rowtype; reading public.gallagher_pending_readings%rowtype; filename text;
begin
  if auth.uid() is null or not coalesce(public.is_super_admin(),false) then
    raise exception 'No tenés permiso para vincular lecturas.' using errcode='42501';
  end if;
  select * into animal from public.animals where id=p_animal_id and active and reverted_at is null for update;
  if not found then raise exception 'El animal no está disponible.'; end if;
  select * into reading from public.gallagher_pending_readings
  where confirmation_id=p_confirmation_id and row_number=p_row_number for update;
  if not found then raise exception 'No se encontró la lectura.'; end if;
  if reading.animal_id=p_animal_id then return; end if;
  select p.filename into filename from public.list_animal_pending_readings(p_animal_id) p
  where p.confirmation_id=p_confirmation_id and p.row_number=p_row_number;
  if not found then raise exception 'La lectura ya fue vinculada o no coincide con el animal.'; end if;
  insert into public.animal_events(animal_id,farm_id,event_type,event_date,source,notes,metadata,source_key,created_by)
  values(animal.id,animal.farm_id,'lectura',reading.event_date,'gallagher',reading.notes,
    jsonb_build_object('filename',filename,'rawCsv',reading.raw_csv,'sourceDate',reading.source_date,
      'confirmationId',reading.confirmation_id,'rowNumber',reading.row_number),
    'pendiente:'||reading.confirmation_id::text||':'||reading.row_number::text,auth.uid());
  update public.gallagher_pending_readings set animal_id=animal.id,linked_at=now(),linked_by=auth.uid()
  where confirmation_id=p_confirmation_id and row_number=p_row_number;
  update public.gallagher_csv_confirmations
  set summary=jsonb_set(summary,'{pending}',to_jsonb(greatest(coalesce((summary->>'pending')::integer,0)-1,0)))
  where id=p_confirmation_id;
end;
$$;
revoke all on function public.link_animal_pending_reading(uuid,uuid,integer) from public,anon;
grant execute on function public.link_animal_pending_reading(uuid,uuid,integer) to authenticated;

notify pgrst,'reload schema';
commit;
