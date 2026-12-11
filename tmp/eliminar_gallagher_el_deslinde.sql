do $reinicio$
declare
  aplicar constant boolean := true;
  resumen jsonb;
begin
set local lock_timeout = '5s';

create temporary table reset_farm on commit drop as
select f.id, f.name, c.legal_name as client
from public.farms f
join public.clients c on c.id = f.client_id
where lower(btrim(f.name)) = 'el deslinde';

if (select count(*) from reset_farm) <> 1 then
  raise exception 'Se esperaba un único establecimiento llamado El Deslinde.';
end if;

-- Evita que una importación o recepción cambie el conjunto durante el reinicio.
lock table public.livestock_imports, public.livestock_work_sessions,
  public.gallagher_csv_confirmations, public.gallagher_pending_readings,
  public.ear_tag_receipts, public.ear_tag_ranges, public.ear_tags, public.ear_tag_session_links
in share row exclusive mode;

create temporary table reset_imports on commit drop as
select i.id, i.filename, i.status
from public.livestock_imports i join reset_farm f on f.id = i.farm_id
where i.provider = 'gallagher';

create temporary table reset_sessions on commit drop as
select s.id, s.title, s.session_date
from public.livestock_work_sessions s join reset_farm f on f.id = s.farm_id
where s.source = 'gallagher';

create temporary table reset_receipts on commit drop as
select r.id
from public.ear_tag_receipts r
join public.farm_renspas fr on fr.id = r.renspa_id
join reset_farm f on f.id = fr.farm_id;

create temporary table reset_ranges on commit drop as
select r.id from public.ear_tag_ranges r join reset_receipts s on s.id = r.receipt_id;

create temporary table reset_tags on commit drop as
select t.id, t.animal_id, t.electronic_id
from public.ear_tags t join reset_ranges r on r.id = t.range_id;

create temporary table reset_confirmations on commit drop as
select c.id, c.filename_original
from public.gallagher_csv_confirmations c
where exists (
  select 1 from public.ear_tag_session_links l
  where l.confirmation_id = c.id and l.import_id in (select id from reset_imports)
) or exists (
  select 1 from public.gallagher_pending_readings p
  where p.confirmation_id = c.id and p.farm_id in (select id from reset_farm)
) or exists (
  select 1
  from jsonb_array_elements(coalesce(c.summary->'sessions', '[]'::jsonb)) s
  where s->>'farm_id' in (select id::text from reset_farm)
     or s->>'import_id' in (select id::text from reset_imports)
);

  if exists (
    select 1 from public.gallagher_csv_confirmations c
    join reset_confirmations x on x.id = c.id
    cross join lateral jsonb_array_elements(coalesce(c.summary->'sessions', '[]'::jsonb)) s
    where not exists (select 1 from reset_farm f where f.id::text = s->>'farm_id')
  ) or exists (
    select 1 from public.gallagher_pending_readings p join reset_confirmations c on c.id = p.confirmation_id
    where not exists (select 1 from reset_farm f where f.id = p.farm_id)
      or exists (
        select 1 from public.animals a where a.id = p.animal_id and a.farm_id not in (select id from reset_farm)
      )
  ) or exists (
    select 1 from public.ear_tag_session_links l
    where (l.tag_id in (select id from reset_tags)
        or l.import_id in (select id from reset_imports)
        or l.session_id in (select id from reset_sessions)
        or l.confirmation_id in (select id from reset_confirmations))
      and (l.tag_id not in (select id from reset_tags)
        or l.import_id not in (select id from reset_imports)
        or l.session_id not in (select id from reset_sessions)
        or l.confirmation_id not in (select id from reset_confirmations)
        or not exists (select 1 from public.animals a join reset_farm f on f.id = a.farm_id where a.id = l.animal_id))
  ) or exists (
    select 1 from reset_tags t join public.animals a on a.id = t.animal_id
    where a.farm_id not in (select id from reset_farm)
  ) or exists (
    select 1 from public.animals a
    where a.health_plan_group_confirmation_id in (select id from reset_confirmations)
      and a.farm_id not in (select id from reset_farm)
  ) then
    raise exception 'Hay archivos o caravanas compartidos, o lecturas con destino sin resolver. No se aplicó el reinicio.';
  end if;

  if exists (
    select 1 from public.professional_work_sessions p where p.session_id in (select id from reset_sessions)
  ) or exists (
    select 1 from public.livestock_imports i
    where i.work_session_id in (select id from reset_sessions) and i.id not in (select id from reset_imports)
  ) or exists (
    select 1 from public.animal_events e
    where (e.import_id in (select id from reset_imports) and e.farm_id not in (select id from reset_farm))
       or (e.work_session_id in (select id from reset_sessions)
           and not exists (select 1 from reset_imports i where i.id = e.import_id)
           and (e.source is distinct from 'gallagher' or e.farm_id not in (select id from reset_farm)))
  ) then
    raise exception 'Hay facturación, trabajos o eventos ajenos a Gallagher vinculados. No se aplicó el reinicio.';
  end if;

-- Verifica el alcance aprobado en la simulación antes de borrar.
if (select client from reset_farm) is distinct from 'La Armonia Ltda SA'
   or (select count(*) from reset_sessions) <> 4
   or (select count(*) from reset_confirmations) <> 4
   or (select count(*) from reset_tags) <> 360
   or (select count(*) from reset_ranges) <> 75
   or (select count(*) from reset_receipts) <> 75
   or (select array_agg(filename order by filename collate "C") from reset_imports) is distinct from array[
     '2026-10-13 PESADA LOTE 4 ED.csv',
     '2026-10-13 PESADA LOTE 7B ED.csv',
     '2026-10-14 PESADA LOTE 3 ED.csv',
     '2026-11-25 Pesa nvts 2026.csv'
   ] then
  raise exception 'Los datos ya no coinciden con la simulación aprobada. No se aplicó el reinicio.';
end if;

delete from public.ear_tag_session_links where confirmation_id in (select id from reset_confirmations);
delete from public.gallagher_pending_readings where confirmation_id in (select id from reset_confirmations);
delete from public.animal_events e
where e.farm_id in (select id from reset_farm)
  and (e.import_id in (select id from reset_imports)
       or (e.source = 'gallagher' and e.work_session_id in (select id from reset_sessions)));
delete from public.livestock_work_sessions where id in (select id from reset_sessions);
delete from public.livestock_imports where id in (select id from reset_imports);
delete from public.gallagher_csv_confirmations where id in (select id from reset_confirmations);
delete from public.ear_tags where id in (select id from reset_tags);
delete from public.ear_tag_ranges where id in (select id from reset_ranges);
delete from public.ear_tag_receipts where id in (select id from reset_receipts);

select jsonb_build_object(
  'establecimiento', f.name, 'cliente', f.client,
  'importaciones', (select count(*) from reset_imports),
  'jornadas', (select count(*) from reset_sessions),
  'archivos_confirmados', (select count(*) from reset_confirmations),
  'recepciones', (select count(*) from reset_receipts),
  'rangos', (select count(*) from reset_ranges),
  'caravanas', (select count(*) from reset_tags),
  'archivos', (select coalesce(jsonb_agg(filename order by filename), '[]'::jsonb) from reset_imports)
) into resumen
from reset_farm f;

if not aplicar then
  raise exception 'SIMULACIÓN COMPLETADA. Cambios revertidos. Resumen: %', resumen;
end if;

raise notice 'Reinicio aplicado. Resumen: %', resumen;
end;
$reinicio$;
