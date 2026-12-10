-- Potreros numerados del plano de La Armonía, Olavarría (enero de 2014).
-- Se usa la columna Total del plano. lots.hectares conserva dos decimales.
-- El casco figura por separado. El uso actual se completa con información vigente.
with target as (
  select id
  from public.farms
  where id = 'f463fd18-ab5b-4bee-8838-f097409d07a8'::uuid
    and translate(lower(btrim(name)), 'áéíóú', 'aeiou') = 'la armonia'
), source_lots(name, hectares) as (
  values
    ('El Condimento Norte', 92.3593),
    ('El Condimento Sur', 92.2487),
    ('Condimento del Arroyo', 101.2728),
    ('Puesto Solo Norte', 95.3398),
    ('El Bañado Norte', 88.1682),
    ('El Triángulo', 105.3378),
    ('Puesto Solo Sur', 92.3219),
    ('Puesto Norte', 148.3815),
    ('El Bañado Sur', 94.3249),
    ('La Avenita', 79.1069),
    ('La Invernada', 133.7055),
    ('El Seis', 132.3418),
    ('El Siete', 168.6580),
    ('El Cinco B', 62.9738),
    ('El Cinco', 60.7977),
    ('El Consumo', 15.7541),
    ('El Potrerito', 76.0023),
    ('El Mo', 25.5386),
    ('La Armonía', 176.9330),
    ('La Estancia', 187.7627),
    ('El Cuatro', 75.1251),
    ('El Tres', 39.7832),
    ('El Dos', 67.5295),
    ('La Tapera', 49.5687),
    ('Los Cardos', 48.2014),
    ('Eucaliptus', 49.3700),
    ('El Uno', 102.9323),
    ('El Cero', 114.9173),
    ('El Perdido', 62.4881)
)
insert into public.lots (farm_id, name, hectares)
select target.id, source_lots.name, round(source_lots.hectares, 2)
from target cross join source_lots
where not exists (
  select 1 from public.lots existing
  where existing.farm_id = target.id
    and translate(lower(regexp_replace(btrim(existing.name), '[[:space:]]+', ' ', 'g')), 'áéíóúü', 'aeiouu') =
        translate(lower(source_lots.name), 'áéíóúü', 'aeiouu')
)
on conflict (farm_id, name) do nothing;
