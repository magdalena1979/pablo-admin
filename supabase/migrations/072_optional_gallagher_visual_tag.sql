begin;

-- Una lectura por EID puede quedar sin caravana visual.
alter table public.animals alter column tag_number drop not null;

create or replace function public.import_livestock_provider_csv(
  p_farm_id uuid, p_provider text, p_filename text, p_file_hash text, p_rows jsonb,
  p_category_name text default null, p_herd_name text default null,
  p_reproductive_status text default null, p_calving_season text default null,
  p_detected_code text default null
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_import uuid; v_row jsonb; v_animal uuid; v_category uuid; v_herd uuid; v_created int:=0; v_existing int:=0; v_errors int:=0; v_result text; v_tag text; v_eid text; v_raw text; v_date timestamptz; v_group text; v_first_date timestamptz;
begin
  if not public.can_manage_farm(p_farm_id) then raise exception 'Sin permisos para este establecimiento'; end if;
  if exists(select 1 from public.livestock_imports where farm_id=p_farm_id and provider=p_provider and file_hash=p_file_hash) then raise exception 'Este archivo ya fue importado'; end if;
  insert into public.livestock_imports(farm_id,provider,filename,file_hash,imported_by,total_rows,status)
  values(p_farm_id,p_provider,p_filename,p_file_hash,auth.uid(),jsonb_array_length(p_rows),'procesando') returning id into v_import;
  if nullif(trim(p_category_name),'') is not null then
    select id into v_category from public.livestock_categories where lower(name)=lower(trim(p_category_name)) limit 1;
    if v_category is null then insert into public.livestock_categories(name) values(trim(p_category_name)) returning id into v_category; end if;
  end if;
  if nullif(trim(p_herd_name),'') is not null then
    insert into public.herds(farm_id,category_id,name) values(p_farm_id,v_category,trim(p_herd_name))
    on conflict(farm_id,name) do update set category_id=coalesce(public.herds.category_id,excluded.category_id),active=true
    returning id into v_herd;
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_tag:=nullif(trim(v_row->>'tagNumber'),''); v_raw:=nullif(trim(v_row->>'electronicIdRaw'),'');
    v_eid:=nullif(regexp_replace(coalesce(v_raw,''),'[^0-9A-Za-z]','','g'),''); v_group:=nullif(trim(v_row->>'draftGroup'),'');
    begin v_date:=(v_row->>'eventDate')::timestamptz; exception when others then v_date:=null; end;
    v_animal:=null; v_result:='ERROR';
    if v_eid is null or v_date is null then v_errors:=v_errors+1;
    else
      select id into v_animal from public.animals where farm_id=p_farm_id and electronic_id=v_eid;
      if v_animal is null then
        begin
          insert into public.animals(farm_id,herd_id,category_id,tag_number,electronic_id,electronic_id_raw,status)
          values(p_farm_id,v_herd,v_category,v_tag,v_eid,v_raw,'activo') returning id into v_animal;
          v_created:=v_created+1; v_result:='NUEVO';
        exception when unique_violation then v_errors:=v_errors+1; v_result:='CONFLICTO'; end;
      elsif v_tag is not null and exists(select 1 from public.animals where id=v_animal and tag_number is distinct from v_tag) then
        v_errors:=v_errors+1; v_result:='CONFLICTO';
      else v_existing:=v_existing+1; v_result:='EXISTENTE';
        update public.animals set herd_id=coalesce(herd_id,v_herd),category_id=coalesce(category_id,v_category),updated_at=now() where id=v_animal;
      end if;
      if v_animal is not null and v_result<>'CONFLICTO' then
        insert into public.animal_events(animal_id,farm_id,event_type,event_date,source,notes,metadata,import_id,source_key,created_by)
        values(v_animal,p_farm_id,'lectura',v_date,p_provider,v_row->>'notes',jsonb_build_object('draft_group',v_group,'filename',p_filename,'category_suggested',p_category_name,'herd_suggested',p_herd_name,'reproductive_status',p_reproductive_status,'calving_season',p_calving_season,'detected_code',p_detected_code),v_import,v_eid||'|'||v_date::text,auth.uid())
        on conflict(farm_id,source,source_key) where voided_at is null do nothing;
      end if;
    end if;
    insert into public.livestock_import_rows(import_id,row_number,animal_id,tag_number,electronic_id_raw,electronic_id,event_date,draft_group,notes,result,error_message,raw_data)
    values(v_import,(v_row->>'rowNumber')::int,v_animal,v_tag,v_raw,v_eid,v_date,v_group,v_row->>'notes',v_result,case when v_result in('ERROR','CONFLICTO') then 'Revisar EID, fecha o caravana' end,v_row);
  end loop;
  select min(event_date) into v_first_date from public.livestock_import_rows where import_id=v_import;
  if v_herd is not null and p_reproductive_status is not null then
    insert into public.reproductive_events(farm_id,herd_id,event_type,event_date,status,animal_count,result,notes,created_by)
    values(p_farm_id,v_herd,'parto',coalesce(v_first_date,now())::date,'realizado',v_created+v_existing,p_reproductive_status,
      concat_ws(' · ',case when p_calving_season is not null then 'Parición de '||lower(p_calving_season) end,'Detectado desde '||p_filename),auth.uid());
  end if;
  update public.livestock_imports set created_animals=v_created,existing_animals=v_existing,error_rows=v_errors,status='completado',detected_at=(select min(event_date) from public.livestock_import_rows where import_id=v_import) where id=v_import;
  return jsonb_build_object('id',v_import,'created',v_created,'existing',v_existing,'errors',v_errors);
end $$;

create or replace function public.confirm_gallagher_csv_links(
  p_filename text, p_file_hash text, p_headers jsonb, p_rows jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_confirmation uuid; v_existing jsonb; v_item jsonb; v_group record; v_tag record;
  v_animal public.animals%rowtype; v_visual public.animals%rowtype;
  v_eid text; v_visual_tag text; v_time text; v_date date; v_event timestamptz;
  v_normalized jsonb := '[]'::jsonb; v_row jsonb; v_result jsonb;
  v_import uuid; v_session uuid; v_sessions jsonb := '[]'::jsonb;
  v_participants jsonb := '[]'::jsonb; v_created integer := 0; v_known integer := 0;
  v_used integer := 0; v_total integer; v_now timestamptz := now();
begin
  if auth.uid() is null or not coalesce(public.is_super_admin(),false) then
    raise exception 'No tenés permiso para confirmar la vinculación' using errcode='42501';
  end if;
  if nullif(trim(p_filename),'') is null or p_file_hash is null or p_file_hash !~ '^[a-f0-9]{64}$' then raise exception 'Archivo o hash inválido'; end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'El archivo no contiene filas'; end if;
  v_total := jsonb_array_length(p_rows);
  if v_total=0 or v_total>10000 then raise exception 'El archivo debe tener entre 1 y 10000 lecturas'; end if;
  if p_headers is null or jsonb_typeof(p_headers)<>'array' then raise exception 'Faltan los encabezados originales'; end if;

  perform pg_advisory_xact_lock(hashtextextended('gallagher-csv:'||p_file_hash,0));
  select id,summary into v_confirmation,v_existing from public.gallagher_csv_confirmations where file_hash=p_file_hash;
  if found then return v_existing||jsonb_build_object('already_imported',true,'confirmation_id',v_confirmation); end if;

  -- Lock stock and existing animals in stable order before validating or writing.
  perform t.id from public.ear_tags t
  where t.electronic_id in(select regexp_replace(value->>'eid','\s','','g') from jsonb_array_elements(p_rows))
  order by t.electronic_id for update;
  perform a.id from public.animals a
  where a.electronic_id in(select regexp_replace(value->>'eid','\s','','g') from jsonb_array_elements(p_rows))
     or a.tag_number in(select value->>'tag' from jsonb_array_elements(p_rows))
  order by a.id for update;

  for v_item in select value from jsonb_array_elements(p_rows) order by value->>'eid',value->>'date',value->>'time' loop
    v_eid := regexp_replace(v_item->>'eid','\s','','g');
    v_visual_tag := nullif(trim(v_item->>'tag'),'');
    if v_eid is null or v_eid !~ '^[0-9]{15}$' then raise exception 'Fila %: falta EID válido',v_item->>'row'; end if;
    if coalesce(v_item->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Fila %: fecha no reconocida; se espera AAAA-MM-DD',v_item->>'row'; end if;
    v_date := (v_item->>'date')::date;
    v_time := nullif(trim(v_item->>'time'),'');
    if v_time is not null and v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then raise exception 'Fila %: hora inválida',v_item->>'row'; end if;
    v_event := (v_date::text||' '||coalesce(v_time,'00:00:00'))::timestamp at time zone 'America/Argentina/Buenos_Aires';
    if jsonb_typeof(v_item->'rawCsv') is distinct from 'object' then raise exception 'Fila %: faltan los datos originales',v_item->>'row'; end if;

    select t.id,t.status,t.animal_id,r.target_sex,receipt.renspa_id,f.id as farm_id,c.id as client_id
    into v_tag from public.ear_tags t
    join public.ear_tag_ranges r on r.id=t.range_id
    join public.ear_tag_receipts receipt on receipt.id=r.receipt_id
    join public.farm_renspas registry on registry.id=receipt.renspa_id
    join public.farms f on f.id=registry.farm_id
    join public.clients c on c.id=f.client_id
    where t.electronic_id=v_eid and f.active and c.active;
    if not found then raise exception 'EID %: caravana sin alta previa vigente. No se guardó el archivo',v_eid; end if;
    if (v_item->>'expectedRenspaId') is distinct from v_tag.renspa_id::text
      or (v_item->>'expectedFarmId') is distinct from v_tag.farm_id::text
      or (v_item->>'expectedClientId') is distinct from v_tag.client_id::text
      or (v_item->>'expectedSex') is distinct from v_tag.target_sex then
      raise exception 'EID %: cambió la pertenencia o el sexo desde la revisión. Volvé a revisar el CSV',v_eid;
    end if;
    if nullif(v_item->>'sex','') is not null and v_item->>'sex'<>v_tag.target_sex then raise exception 'EID %: el sexo del CSV contradice el rango',v_eid; end if;
    select * into v_animal from public.animals where farm_id=v_tag.farm_id and electronic_id=v_eid;
    if found then
      if not v_animal.active or v_animal.reverted_at is not null or v_animal.status='revertido' then raise exception 'EID %: el animal está inactivo o revertido',v_eid; end if;
      if v_visual_tag is not null and v_animal.tag_number is distinct from v_visual_tag then raise exception 'EID %: conflicto de caravana visual',v_eid; end if;
      if v_animal.sex is not null and v_animal.sex<>v_tag.target_sex then raise exception 'EID %: conflicto de sexo del animal',v_eid; end if;
    end if;
    if exists(select 1 from public.animals where electronic_id=v_eid and farm_id<>v_tag.farm_id) then raise exception 'EID %: pertenece a otro establecimiento. Requiere revisión',v_eid; end if;
    select * into v_visual from public.animals where farm_id=v_tag.farm_id and tag_number=v_visual_tag;
    if found and v_visual.electronic_id is distinct from v_eid then raise exception 'Caravana visual %: ya pertenece a otro animal',v_visual_tag; end if;
    if v_tag.status='utilizada' and (v_animal.id is null or v_tag.animal_id is distinct from v_animal.id) then raise exception 'EID %: caravana utilizada por otro animal o vínculo incompleto',v_eid; end if;
    if v_tag.status not in('disponible','utilizada') then raise exception 'EID %: estado de caravana inválido',v_eid; end if;

    v_row := jsonb_build_object(
      'rowNumber',(v_item->>'row')::integer,'tagNumber',v_visual_tag,'electronicId',v_eid,
      'electronicIdRaw',v_eid,'eventDate',v_event,'draftGroup','','notes',coalesce(v_item->>'notes',''),
      'sex',v_tag.target_sex,'externalEvents','[]'::jsonb,'detectedEventTypes','[]'::jsonb,
      'rawCsv',v_item->'rawCsv','sourceDate',v_date,'sourceTime',v_time,
      'datePrecision',case when v_time is null then 'date' else 'datetime' end,
      'renspaId',v_tag.renspa_id,'farmId',v_tag.farm_id,'earTagId',v_tag.id);
    if exists(select 1 from jsonb_array_elements(v_normalized) x where x->>'electronicId'=v_eid and x->>'eventDate'=v_row->>'eventDate') then raise exception 'EID %: lectura repetida en la misma fecha y hora',v_eid; end if;
    if exists(select 1 from jsonb_array_elements(v_normalized) x where x->>'farmId'=v_tag.farm_id::text and x->>'tagNumber'=v_visual_tag and x->>'electronicId'<>v_eid) then raise exception 'La caravana visual % se repite con distintos EID',v_visual_tag; end if;
    v_normalized := v_normalized||jsonb_build_array(v_row);
  end loop;

  insert into public.gallagher_csv_confirmations(file_hash,filename_original,source_headers,source_rows,imported_by)
  values(p_file_hash,trim(p_filename),p_headers,p_rows,auth.uid()) returning id into v_confirmation;
  -- One session per RENSPA and explicit date; a shared CSV may span farms.
  for v_group in select x->>'farmId' as farm_id,x->>'renspaId' as renspa_id,x->>'sourceDate' as session_date,
      jsonb_agg(x order by (x->>'rowNumber')::integer) as rows
    from jsonb_array_elements(v_normalized) x group by x->>'farmId',x->>'renspaId',x->>'sourceDate'
    order by x->>'farmId',x->>'renspaId',x->>'sourceDate'
  loop
    v_result := public.import_livestock_provider_v3(
      p_farm_id:=v_group.farm_id::uuid,p_provider:='gallagher',p_filename:=p_filename,
      p_file_hash:=p_file_hash||':'||v_group.renspa_id||':'||v_group.session_date,
      p_rows:=v_group.rows,p_session_mode:='new',p_session_type:='Otro',p_session_date:=v_group.session_date::date,
      p_headers:=p_headers,p_filename_inferences:='{}'::jsonb,p_filename_confirmed:='{}'::jsonb);
    v_import := (v_result->>'id')::uuid; v_session := (v_result->>'work_session_id')::uuid;
    if v_import is null or v_session is null or coalesce((v_result->>'errors')::integer,0)<>0 then raise exception 'Se detectó un conflicto al importar. No se guardó ninguna parte del archivo'; end if;
    if (select count(*) from public.livestock_import_rows where import_id=v_import and animal_id is not null and result in('NUEVO','EXISTENTE'))<>jsonb_array_length(v_group.rows) then raise exception 'No se pudieron vincular todas las filas. No se guardó el archivo'; end if;
    update public.livestock_imports set content_hash=p_file_hash where id=v_import;
    for v_row in select value from jsonb_array_elements(v_group.rows) loop
      select * into v_animal from public.animals where farm_id=v_group.farm_id::uuid and electronic_id=v_row->>'electronicId' for update;
      if v_animal.id is null or ((v_row->>'tagNumber') is not null and v_animal.tag_number is distinct from (v_row->>'tagNumber')) or v_animal.sex is distinct from v_row->>'sex' then raise exception 'EID %: conflicto durante la vinculación',v_row->>'electronicId'; end if;
      update public.ear_tags set status='utilizada',animal_id=v_animal.id,used_at=v_now,used_by=auth.uid()
      where id=(v_row->>'earTagId')::uuid and status='disponible';
      if found then v_used:=v_used+1; end if;
      insert into public.ear_tag_session_links(tag_id,animal_id,session_id,import_id,confirmation_id,created_by)
      values((v_row->>'earTagId')::uuid,v_animal.id,v_session,v_import,v_confirmation,auth.uid()) on conflict do nothing;
      v_participants := v_participants||jsonb_build_array(v_animal.id);
    end loop;
    perform public.confirm_livestock_work_session(v_session);
    insert into public.audit_logs(actor_id,farm_id,entity_type,entity_id,action,new_data)
    values(auth.uid(),v_group.farm_id::uuid,'gallagher_csv_confirmation',v_confirmation::text,'Vinculación de caravanas con Gallagher',
      jsonb_build_object('filename',p_filename,'file_hash',p_file_hash,'session_id',v_session,'import_id',v_import,'renspa_id',v_group.renspa_id));
    v_sessions:=v_sessions||jsonb_build_array(jsonb_build_object('session_id',v_session,'import_id',v_import,'farm_id',v_group.farm_id,'renspa_id',v_group.renspa_id,'date',v_group.session_date));
    v_created:=v_created+coalesce((v_result->>'created')::integer,0);
    v_known:=v_known+coalesce((v_result->>'existing')::integer,0);
  end loop;
  v_result:=jsonb_build_object('confirmation_id',v_confirmation,'already_imported',false,'readings',v_total,
    'animals',(select count(distinct value) from jsonb_array_elements_text(v_participants)),
    'created',v_created,'existing',v_known,'tags_used',v_used,'sessions',v_sessions);
  update public.gallagher_csv_confirmations set summary=v_result where id=v_confirmation;
  return v_result;
end;
$$;

notify pgrst,'reload schema';
commit;
