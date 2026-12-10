// Optional PostgreSQL integration test. Uses a temporary PGlite package supplied
// as argv[2]; it never connects to Supabase or writes to the project database.
import { readFile, readdir } from "node:fs/promises"
import { resolve, join } from "node:path"
import { pathToFileURL } from "node:url"
import assert from "node:assert/strict"
import { randomUUID, createHash } from "node:crypto"

if (!process.argv[2]) throw new Error("Indicá la ruta del paquete temporal @electric-sql/pglite.")
const { PGlite } = await import(pathToFileURL(join(resolve(process.argv[2]), "dist/index.js")).href)
const skipLegacyWork = process.argv.includes("--skip-legacy-work")
const db = new PGlite()
let checks = 0
const admin = randomUUID(), employee = randomUUID()
await db.exec(`
  create role authenticated; create role anon;
  create schema auth;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit integer, allowed_mime_types text[]);
  create table storage.objects(bucket_id text, name text);
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema public,auth to authenticated,anon;
  alter default privileges in schema public grant all on tables to authenticated;
  alter default privileges in schema public grant all on sequences to authenticated;
`)
try {
  const dir = resolve("supabase/migrations")
  const migrations = (await readdir(dir)).filter(name => name.endsWith(".sql") && !name.includes("demo") &&
    (!skipLegacyWork || !name.startsWith("054_"))).sort()
  for (const name of migrations) {
    // gen_random_uuid is built into this PostgreSQL; pgcrypto is not bundled.
    const sql = (await readFile(join(dir,name), "utf8")).replace("create extension if not exists pgcrypto;", "")
    try { await db.exec(sql) } catch (cause) { throw new Error(`Migración ${name}: ${cause.message}`, { cause }) }
    if (name.startsWith("001_")) {
      await db.query("insert into auth.users(id) values($1),($2)",[admin,employee])
      await db.query("insert into public.profiles(id,full_name,email,role) values($1,'Admin Test','admin@example.invalid','super_admin'),($2,'Empleado Test','employee@example.invalid','empleado_campo')",[admin,employee])
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin])
    }
  }
  checks++; console.log("PASS: migrations compile against real preceding schemas")
  const clientId = randomUUID(), farmId = randomUUID(), renspaId = randomUUID()
  const client2 = randomUUID(), farm2 = randomUUID(), renspa2 = randomUUID()
  await db.query("insert into clients(id,legal_name) values($1,'Cliente Test'),($2,'Otro Test')",[clientId,client2])
  await db.query("insert into farms(id,client_id,name,service_mode) values($1,$2,'San Ignacio Test','veterinaria'),($3,$4,'Segundo Test','veterinaria')",[farmId,clientId,farm2,client2])
  await db.query("insert into farm_renspas(id,farm_id,number) values($1,$2,'TEST-1'),($3,$4,'TEST-2')",[renspaId,farmId,renspa2,farm2])
  const eid = number => `03201000650${number}`
  const row = (number, overrides={}) => ({ row:number-1855, eid:eid(number), tag:String(number), date:"2025-05-10", time:"11:35:00", sex:"", notes:"",
    rawCsv:{"ID electrónico":eid(number),"Número de etiqueta":String(number),Fecha:"2025-05-10",Time:"11:35:00",TONO:"Yes"},
    expectedClientId:clientId,expectedFarmId:farmId,expectedRenspaId:renspaId,expectedSex:"macho",...overrides })
  async function receive(first,last,renspa=renspaId,sex="macho") {
    await db.query("select public.receive_ear_tag_bag($1,$2,'2026-11-16',$3,$4,$5,$6::jsonb)",[
      randomUUID(),renspa,eid(first),eid(last),last-first+1,JSON.stringify([{first:eid(first),last:eid(last),sex}])])
  }
  const hash = label => createHash("sha256").update(label).digest("hex")
  const confirm = async (label,rows) => (await db.query("select public.confirm_gallagher_csv_links($1,$2,$3::jsonb,$4::jsonb) as result",[
    `${label}.csv`,hash(label),JSON.stringify(["ID electrónico","Número de etiqueta","Fecha","Time","TONO"]),JSON.stringify(rows)])).rows[0].result
  const snapshot = async () => (await db.query(`select
    (select count(*) from animals) animals,(select count(*) from animal_events) events,
    (select count(*) from livestock_work_sessions) sessions,(select count(*) from livestock_imports) imports,
    (select count(*) from gallagher_csv_confirmations) confirmations,(select count(*) from ear_tag_session_links) links,
    (select count(*) from ear_tags where status='utilizada') used`)).rows[0]
  async function mustRollback(label,rows,pattern) {
    const before = await snapshot()
    await assert.rejects(()=>confirm(label,rows),pattern)
    assert.deepEqual(await snapshot(),before)
    checks++;console.log(`PASS: ${label} rejects atomically`)
  }
  await db.exec("set role authenticated")
  await receive(1857,1862)
  const six = Array.from({length:6},(_,i)=>row(1857+i))
  const first = await confirm("TOROS2",six)
  assert.equal(first.animals,6);assert.equal(first.created,6);assert.equal(first.tags_used,6);assert.equal(first.sessions.length,1)
  assert.equal((await db.query("select count(*) n from animals where sex='macho'")).rows[0].n,6)
  assert.equal((await db.query("select status from livestock_work_sessions where id=$1",[first.sessions[0].session_id])).rows[0].status,"confirmada")
  assert.equal((await db.query("select available,used from ear_tag_stock_by_range")).rows[0].used,6)
  checks++;console.log("PASS: six tags, sex, confirmed session and stock counts")
  const saved = await snapshot(), repeated = await confirm("TOROS2",six)
  assert.equal(repeated.already_imported,true);assert.equal(repeated.confirmation_id,first.confirmation_id);assert.deepEqual(await snapshot(),saved)
  checks++;console.log("PASS: identical file does not duplicate any record")
  const later = await confirm("later",six.map(item=>({...item,date:"2025-05-11"})))
  assert.equal(later.created,0);assert.equal(later.tags_used,0);assert.equal(later.animals,6)
  assert.equal((await snapshot()).animals,6)
  checks++;console.log("PASS: later session reuses animals and retains first usage")
  await mustRollback("CSV sex conflict",[{...six[0],sex:"hembra"}],/sexo/)
  await mustRollback("stale ownership",[{...six[0],expectedRenspaId:renspa2}],/cambió/)
  await mustRollback("unknown tag",[row(2000)],/sin alta/)
  await mustRollback("invalid date",[{...six[0],date:"2025-02-31"}],/date|fecha|range/i)
  await receive(1900,1902)
  await db.exec("reset role")
  await db.query("insert into animals(farm_id,tag_number,electronic_id,sex,status) values($1,'1902',$2,'hembra','activo')",[farmId,eid(1902)])
  await db.exec("set role authenticated")
  await mustRollback("existing animal sex conflict",[row(1900),row(1901),row(1902)],/sexo/)
  await mustRollback("visual identity conflict",[row(1900,{tag:"1857"})],/visual/)
  await mustRollback("duplicate reading",[row(1900),row(1900)],/repetida/)
  await receive(1950,1950,renspa2,"hembra")
  const multiple = await confirm("multi-owner",[row(1900),row(1950,{expectedClientId:client2,expectedFarmId:farm2,expectedRenspaId:renspa2,expectedSex:"hembra"})])
  assert.equal(multiple.sessions.length,2);assert.equal(multiple.tags_used,2);assert.equal(multiple.animals,2)
  checks++;console.log("PASS: mixed owners produce separate sessions for their own RENSPA")
  const register = (group, numbers, renspa = renspaId, sex = "macho") => db.query(
    "select public.register_gallagher_tags($1,$2,$3,$4::text[],$5,$6)",
    [group, renspa, sex, numbers.map(eid), hash("sparse"), "sparse.csv"],
  )
  const group = randomUUID()
  await register(group, [2000, 2002, 2003])
  await register(group, [2003, 2000, 2002])
  await register(randomUUID(), [2005], renspa2, "hembra")
  await assert.rejects(() => register(randomUUID(), [2002, 2004]), /registrada/)
  const stock = await db.query(`select t.electronic_id, r.target_sex, b.renspa_id, b.gallagher_origin
    from ear_tags t join ear_tag_ranges r on r.id=t.range_id join ear_tag_receipts b on b.id=r.receipt_id
    where t.electronic_id between $1 and $2 order by t.electronic_id`, [eid(2000), eid(2005)])
  assert.deepEqual(stock.rows.map(item => item.electronic_id), [2000, 2002, 2003, 2005].map(eid))
  assert.equal(stock.rows[0].gallagher_origin.group_id, group)
  assert.equal(stock.rows[0].gallagher_origin.file_hash, hash("sparse"))
  assert.equal(stock.rows[3].renspa_id, renspa2)
  assert.equal(stock.rows[3].target_sex, "hembra")
  const sparse = await confirm("sparse", [row(2000), row(2002), row(2003),
    row(2005, {expectedClientId:client2, expectedFarmId:farm2, expectedRenspaId:renspa2, expectedSex:"hembra"})])
  assert.equal(sparse.tags_used, 4)
  checks++;console.log("PASS: exact CSV registration preserves gaps, provenance and destinations; the same CSV imports")
  let manualId
  const editWork = id => db.query("select public.edit_pending_professional_work($1,'2026-11-19','Tacto corregido')", [id])
  if (!skipLegacyWork) {
    manualId = randomUUID()
    const linkedWorkId = randomUUID()
    await db.query("select public.create_professional_work($1,$2,'2026-11-18','Tacto','{}'::uuid[])", [manualId, farmId])
    await editWork(manualId)
    const edited = (await db.query("select work_date::text as date,description from professional_works where id=$1", [manualId])).rows[0]
    assert.deepEqual(edited, {date:"2026-11-19",description:"Tacto corregido"})
    await db.query("select public.record_professional_invoice($1,$2,'0001','2026-11-20',null,null,array[$3::uuid],'{}'::uuid[])",
      [randomUUID(), clientId, manualId])
    await assert.rejects(() => editWork(manualId), /pendientes/)
    await db.query("select public.create_professional_work($1,$2,'2026-11-18','Trabajo Gallagher',array[$3::uuid])",
      [linkedWorkId, farmId, multiple.sessions.find(session => session.farm_id === farmId).session_id])
    await assert.rejects(() => editWork(linkedWorkId), /manuales/)
    checks++;console.log("PASS: manual work can be corrected before invoicing; invoiced and Gallagher-linked work remain protected")
  }
  await assert.rejects(()=>db.query("update ear_tags set status='disponible'"),/permission/)
  checks++;console.log("PASS: direct stock writes are forbidden")
  await assert.rejects(()=>db.query("select public.revert_livestock_import($1,'test')",[first.sessions[0].import_id]),/caravanas utilizadas/)
  checks++;console.log("PASS: generic reversal cannot invalidate used tag links")
  await receive(2100,2101)
  const noVisual = number => row(number, { tag: "", rawCsv: { EID: eid(number), Fecha: "2025-05-10" } })
  const optionalVisual = await confirm("optional-visual", [noVisual(2100), noVisual(2101), noVisual(1857)])
  assert.equal(optionalVisual.created, 2)
  assert.equal(optionalVisual.existing, 1)
  assert.deepEqual((await db.query("select tag_number from animals where electronic_id in ($1,$2,$3) order by electronic_id",
    [eid(1857), eid(2100), eid(2101)])).rows, [{ tag_number: "1857" }, { tag_number: null }, { tag_number: null }])
  checks++;console.log("PASS: missing visual tags stay empty for new animals and preserve existing tags")
  await mustRollback("missing EID", [row(2100, { eid: "" })], /EID válido/)
  await mustRollback("explicit visual conflict", [row(1857, { tag: "otro" })], /conflicto de caravana visual/)
  const autoVisual = { ...row(1857), row: 3, eid: "", reviewPending: true, date: "2025-05-13",
    destination: { farmId }, rawCsv: { "Número de etiqueta": "1857", Fecha: "2025-05-13" } }
  const unknownVisual = { ...autoVisual, row: 4, tag: "0007", rawCsv: { "Número de etiqueta": "0007", Fecha: "2025-05-13" } }
  const mixedIdentity = await confirm("mixed-identity", [autoVisual, unknownVisual])
  assert.equal(mixedIdentity.existing, 1)
  assert.equal(mixedIdentity.pending, 1)
  assert.equal((await confirm("mixed-identity", [autoVisual, unknownVisual])).already_imported, true)
  const animalId = (await db.query("select id from animals where electronic_id=$1",[eid(1857)])).rows[0].id
  const updateIdentifiers = (visual,electronic,oldVisual,oldElectronic) =>
    db.query("select public.update_animal_identifiers($1,$2,$3,$4,$5)",[animalId,visual,electronic,oldVisual,oldElectronic])
  await assert.rejects(() => updateIdentifiers("0007",eid(1858),"1857",eid(1857)),/otro animal/)
  await receive(2102,2102)
  await updateIdentifiers("0007",eid(2102),"1857",eid(1857))
  assert.equal((await db.query("select count(*) n from ear_tags where animal_id=$1 and status='utilizada'",[animalId])).rows[0].n,2)
  const matches = (await db.query("select * from public.list_animal_pending_readings($1)",[animalId])).rows
  assert.equal(matches.length,1)
  assert.equal(matches[0].visual_tag,"0007")
  const link = () => db.query("select public.link_animal_pending_reading($1,$2,$3)",[animalId,mixedIdentity.confirmation_id,4])
  await link(); await link()
  const linked = (await db.query("select metadata from animal_events where animal_id=$1 and source_key=$2",
    [animalId,`pendiente:${mixedIdentity.confirmation_id}:4`])).rows
  assert.equal(linked.length,1)
  assert.deepEqual(linked[0].metadata.rawCsv,unknownVisual.rawCsv)
  assert.equal((await confirm("mixed-identity", [autoVisual, unknownVisual])).pending,0)
  checks++;console.log("PASS: visual-only rows match within the chosen farm or remain pending for manual linking")
  const priorLot = randomUUID(), currentLot = randomUUID(), otherFarmLot = randomUUID()
  await db.query("insert into lots(id,farm_id,name,hectares) values ($1,$4,'Lote 7B',1),($2,$4,'Lote 4',1),($3,$5,'Otro lote',1)",
    [priorLot, currentLot, otherFarmLot, farmId, farm2])
  await assert.rejects(() => db.query("select public.create_herd_with_lot($1,'Recría',$2)", [farmId, otherFarmLot]), /lote activo/)
  await db.query("select public.create_herd_with_lot($1,'Recría',$2)", [farmId, currentLot])
  const herdId = (await db.query("select id from herds where farm_id=$1 and name='Recría'", [farmId])).rows[0].id
  await db.query("update animals set herd_id=$1, lot_id=$2 where id=$3", [herdId, currentLot, animalId])
  const historicalImport = async (lotId) => (await db.query(
    "select public.confirm_gallagher_csv_with_session_location($1,$2,$3,$4,'[]','{}','{}',$5) as result",
    ["historical.csv", hash("historical"), JSON.stringify(["ID electrónico","Número de etiqueta","Fecha","Time","TONO"]),
      JSON.stringify([row(1858, { date: "2025-05-01" })]), JSON.stringify({ [farmId]: { herdId, lotId } })],
  )).rows[0].result
  const beforeHistorical = await snapshot()
  await assert.rejects(() => historicalImport(otherFarmLot), /lote no corresponde/)
  assert.deepEqual(await snapshot(), beforeHistorical)
  const historical = await historicalImport(priorLot)
  assert.equal((await historicalImport(currentLot)).already_imported, true)
  const herdLot = async () => (await db.query("select lot_id from herds where id=$1", [herdId])).rows[0].lot_id
  assert.equal(await herdLot(), currentLot)
  const move = (lotId, expected) => db.query("select public.move_herd_to_lot($1,$2,$3)", [herdId, lotId, expected])
  await assert.rejects(() => move(otherFarmLot, currentLot), /lote activo/)
  await assert.rejects(() => move(priorLot, null), /lote actual cambió/)
  await move(priorLot, currentLot)
  await move(priorLot, currentLot)
  assert.equal(await herdLot(), priorLot)
  assert.equal((await db.query("select lot_id from animals where id=$1", [animalId])).rows[0].lot_id, priorLot)
  assert.deepEqual((await db.query("select from_lot_id,to_lot_id,animal_count,status from livestock_movements where herd_id=$1", [herdId])).rows,
    [{ from_lot_id: currentLot, to_lot_id: priorLot, animal_count: 1, status: "confirmado" }])
  assert.deepEqual((await db.query("select herd_id,lot_id,lot_name from livestock_work_sessions where id=$1", [historical.sessions[0].session_id])).rows,
    [{ herd_id: herdId, lot_id: priorLot, lot_name: "Lote 7B" }])
  checks++;console.log("PASS: a historical import records its own location and only an explicit movement changes the current lot")
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[employee])
  await assert.rejects(() => move(currentLot, priorLot), /permiso/)
  assert.equal((await db.query("select count(*) n from ear_tag_session_links")).rows[0].n,0)
  assert.equal((await db.query("select count(*) n from gallagher_csv_confirmations")).rows[0].n,0)
  await assert.rejects(()=>confirm("forbidden",six),/permiso/)
  await assert.rejects(()=>register(randomUUID(),[2050]),/permiso/)
  if (manualId) await assert.rejects(()=>editWork(manualId),/permiso/)
  checks++;console.log("PASS: unassigned user cannot see links or confirm")
  console.log(`${checks} PostgreSQL integration checks passed`)
} finally { await db.close() }
