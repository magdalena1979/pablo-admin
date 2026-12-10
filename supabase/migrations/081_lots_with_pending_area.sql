begin;

alter table public.lots alter column hectares drop not null;

with candidates as (
  select f.id
  from public.farms f
  join public.clients c on c.id = f.client_id
  where f.active and c.active
    and lower(btrim(f.name)) = 'el deslinde'
    and regexp_replace(translate(lower(c.legal_name), 'áéíóúü', 'aeiouu'), '[^a-z0-9]', '', 'g') = 'laarmonialtdasa'
), target as (
  select id from candidates where (select count(*) from candidates) = 1
)
insert into public.lots (farm_id, name, hectares)
select target.id, 'Lote ' || source.number, null
from target cross join (values ('4'), ('7B'), ('3')) as source(number)
where not exists (
  select 1 from public.lots existing
  where existing.farm_id = target.id
    and regexp_replace(lower(btrim(existing.name)), '[[:space:]]+', '', 'g')
      in (lower(source.number), 'lote' || lower(source.number))
)
on conflict (farm_id, name) do nothing;

commit;
