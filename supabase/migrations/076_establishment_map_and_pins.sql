create table public.farm_maps (
  farm_id uuid primary key references public.farms(id) on delete cascade,
  base_map text not null check (base_map = 'la-armonia'),
  features jsonb not null
);

create table public.farm_map_pins (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farm_maps(farm_id) on delete cascade,
  x numeric(6,2) not null check (x between 0 and 980),
  y numeric(6,2) not null check (y between 0 and 930),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  note text not null default '' check (char_length(note) <= 1000),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);

create index farm_map_pins_farm_id_idx on public.farm_map_pins(farm_id);
alter table public.farm_maps enable row level security;
alter table public.farm_map_pins enable row level security;

revoke all on public.farm_maps, public.farm_map_pins from anon, authenticated;
grant select on public.farm_maps, public.farm_map_pins to authenticated;
grant insert(id, farm_id, x, y, name, note), update(name, note) on public.farm_map_pins to authenticated;

create policy farm_maps_read on public.farm_maps for select to authenticated
  using (public.can_access_farm(farm_id));
create policy farm_map_pins_read on public.farm_map_pins for select to authenticated
  using (public.can_access_farm(farm_id));
create policy farm_map_pins_create on public.farm_map_pins for insert to authenticated
  with check (public.can_manage_farm(farm_id) and created_by = auth.uid());
create policy farm_map_pins_edit on public.farm_map_pins for update to authenticated
  using (public.can_manage_farm(farm_id))
  with check (public.can_manage_farm(farm_id));

-- Link the pilot only if the existing establishment can be identified uniquely.
with candidates as (
  select id from public.farms
  where active and translate(lower(btrim(name)), 'áéíóú', 'aeiou')
    in ('la armonia', 'estancia la armonia')
    and (nullif(btrim(locality), '') is null or lower(locality) like '%olavarr%')
)
insert into public.farm_maps (farm_id, base_map, features)
select id, 'la-armonia', $features$
{"lots":[{"number":1,"name":"El Condimento Norte","hectares":"92,2593","points":[[359.6,813.5],[416.9,772.5],[502.8,848.5],[445.4,889.5]]},{"number":2,"name":"El Condimento Sur","hectares":"92,2487","points":[[416.9,772.5],[473.3,732.2],[559.1,808.3],[502.8,848.5]]},{"number":3,"name":"Condimento del Arroyo","hectares":"101,2728","points":[[326.5,702.6],[389.3,657.8],[473.3,732.2],[410.6,777.0]]},{"number":4,"name":"Puesto Solo Norte","hectares":"95,3398","points":[[246.5,631.6],[309.2,586.8],[389.3,657.8],[326.5,702.6]]},{"number":5,"name":"El Bañado Norte","hectares":"88,1682","points":[[473.3,732.2],[533.6,689.2],[619.4,765.2],[559.1,808.3]]},{"number":6,"name":"El Triángulo","hectares":"105,3378","points":[[389.3,657.8],[449.5,614.7],[533.6,689.2],[473.3,732.2]]},{"number":7,"name":"Puesto Solo Sur","hectares":"92,3219","points":[[309.2,586.8],[369.4,543.7],[449.5,614.7],[389.3,657.8]]},{"number":8,"name":"Puesto Norte","hectares":"148,3815","points":[[223.3,512.2],[345.8,424.7],[388.5,462.5],[327.2,506.3],[369.4,543.7],[308.2,587.5]]},{"number":9,"name":"El Bañado Sur","hectares":"94,3249","points":[[541.0,695.8],[602.3,652.1],[680.6,721.5],[619.4,765.2]]},{"number":10,"name":"La Avenita","hectares":"79,1069","points":[[506.7,665.4],[630.2,577.2],[660.6,604.1],[602.3,652.1],[541.0,695.8]]},{"number":11,"name":"La Invernada","hectares":"133,7055","points":[[449.5,614.7],[573.0,526.5],[630.2,577.2],[506.7,665.4]]},{"number":12,"name":"El Seis","hectares":"132,3417","points":[[369.4,543.7],[429.7,500.7],[474.6,540.5],[537.8,495.3],[573.0,526.5],[449.5,614.7]]},{"number":13,"name":"El Siete","hectares":"168,6580","points":[[328.2,409.1],[393.8,362.2],[411.9,378.2],[407.0,381.7],[491.5,456.6],[369.4,543.7],[327.2,506.3],[388.5,462.5]]},{"number":14,"name":"El Cinco B","hectares":"62,9738","points":[[647.7,745.7],[690.9,714.9],[807.0,741.8],[716.4,806.5]]},{"number":15,"name":"El Cinco","hectares":"60,7977","points":[[690.9,714.9],[741.8,678.5],[810.5,739.3],[807.0,741.8]]},{"number":16,"name":"El Consumo","hectares":"15,7541","points":[[666.9,710.9],[728.1,667.1],[740.9,678.4],[679.6,722.2]]},{"number":17,"name":"El Potrerito","hectares":"76,0023","points":[[602.3,652.1],[660.1,603.7],[730.1,665.7],[667.9,710.2]]},{"number":18,"name":"El Mo","hectares":"25,5386","points":[[741.8,678.5],[763.9,662.7],[833.0,724.0],[810.9,739.7]]},{"number":19,"name":"La Armonía","hectares":"176,9330","points":[[660.1,603.7],[780.2,518.0],[863.3,591.7],[809.4,630.2],[752.5,638.5],[742.6,645.5],[730.5,666.1]]},{"number":20,"name":"La Estancia","hectares":"187,7627","points":[[578.7,531.6],[698.8,445.8],[780.2,518.0],[660.1,603.7]]},{"number":21,"name":"El Cuatro","hectares":"75,1251","points":[[492.9,455.5],[553.2,412.5],[596.3,450.7],[565.5,472.8],[607.7,510.2],[578.3,531.2]]},{"number":22,"name":"El Tres","hectares":"39,7832","points":[[457.6,426.5],[519.3,382.5],[553.2,412.5],[491.5,456.6]]},{"number":23,"name":"El Dos","hectares":"67,5295","points":[[407.0,381.7],[478.5,330.6],[519.4,366.9],[511.8,375.8],[519.3,382.5],[457.6,426.5]]},{"number":24,"name":"La Tapera","hectares":"49,5687","points":[[553.2,412.5],[614.0,369.1],[657.1,407.3],[596.3,450.7]]},{"number":25,"name":"Los Cardos","hectares":"48,2014","points":[[657.1,407.3],[717.4,364.2],[760.0,402.1],[699.8,445.1]]},{"number":26,"name":"Eucaliptus","hectares":"49,3700","points":[[717.4,364.2],[778.6,320.5],[821.3,358.3],[760.0,402.1]]},{"number":27,"name":"El Uno","hectares":"102,9323","points":[[287.0,369.5],[517.3,205.0],[541.1,226.0],[310.8,390.5]]},{"number":28,"name":"El Cero","hectares":"114,9173","points":[[81.6,296.5],[142.4,253.1],[219.4,321.3],[206.6,407.2]]},{"number":29,"name":"El Perdido","hectares":"62,4881","points":[[142.4,253.1],[237.0,185.5],[219.4,321.3]]}],"mills":[{"number":1,"name":"Casco","point":[812.0,626.2]},{"number":2,"name":"El Bañado","point":[663.6,724.5]},{"number":3,"name":"El Condimento","point":[460.6,802.6]},{"number":4,"name":"El Condimento","point":[473.3,731.5]},{"number":5,"name":"","point":[658.8,602.6]},{"number":6,"name":"La Invernada","point":[448.1,615.0]},{"number":7,"name":"El Cuatro – Puesto","point":[563.8,469.7]},{"number":8,"name":"La Tapera","point":[597.2,402.9]},{"number":9,"name":"Los Eucaliptus","point":[753.0,388.0]},{"number":10,"name":"El Tres","point":[490.7,405.7]},{"number":11,"name":"","point":[326.3,506.2]},{"number":12,"name":"El Uno","point":[368.2,341.1]},{"number":13,"name":"El Perdido","point":[178.3,273.9]},{"number":14,"name":"Puesto","point":[761.1,620.3]}]}
$features$::jsonb from candidates
where (select count(*) from candidates) = 1
on conflict (farm_id) do nothing;
