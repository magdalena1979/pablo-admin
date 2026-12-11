import { listHerdLocations, type HerdLocation } from "@/features/farms/farm-herds.service"
import { livestockActivityLabels, type LivestockActivity } from "@/features/farms/livestock-profile"
import { useEffect, useRef, useState } from "react"
import { healthPlanAnimalGroup, healthPlanGroupMatchesSex, suggestsOctoberInvernada } from "@/features/farms/health-plan-animal-groups"
import { AppSelect } from "@/components/ui/AppSelect"
import { HealthPlanLinkPicker } from "@/features/farms/HealthPlanLinkPicker"
import { supabase } from "@/lib/supabase"
import { FileUp, FileWarning, X } from "lucide-react"
import { csvWeightPreview, type CsvFileReview } from "@/services/gallagher-csv-preview.service"
import type { CsvConfirmationResult } from "@/services/gallagher-csv-confirm.service"
import { csvConfirmationBlocker, eligibleCsvBatch, csvSessionTypes, csvOnlyMales, suggestedCsvSessionType, type CsvHealthLink, type CsvActivity } from "./csv-confirmation"
import { listHealthPlanItems, type AssignedHealthPlanItem } from "@/features/farms/health-plan.service"
import { summarizeCsvObservations } from "@/features/farms/cria-tacto"
import { formatLivestockDate } from "@/features/farms/livestock-date"
import type { CsvBatchReport } from "./csv-batch"
import { missingGallagherTags } from "./GallagherTagRegistrationDialog"
import "./csv-import-dialog.css"

export function CsvImportDialog({files,confirmed,errors,busy,progress,canConfirm,destinationLabel,batchReport,canChangeDestination,onConfirm,onCancel,onReview,onRegisterTags,onSessionTypeChange,onHealthLinkChange,onConfirmedGroupChange,onSessionLocationsChange}:{files:CsvFileReview[];confirmed:Record<string,CsvConfirmationResult>;errors:Record<string,string>;busy:boolean;progress:string;canConfirm:boolean;destinationLabel?:string;batchReport:CsvBatchReport|null;canChangeDestination:boolean;onConfirm():void;onCancel():void;onReview():void;onRegisterTags?(file:CsvFileReview):void;onSessionTypeChange(file:CsvFileReview,activities:CsvActivity[]):void;onHealthLinkChange(file:CsvFileReview,farmId:string,links:CsvHealthLink[]):void;onConfirmedGroupChange(file:CsvFileReview,groups:Record<string,string>):void;onSessionLocationsChange(file:CsvFileReview,locations:Record<string,HerdLocation>):void}){
 const ref=useRef<HTMLDialogElement>(null)
 const [finalCheck,setFinalCheck]=useState(false)
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;const dialog=ref.current;dialog?.showModal();return()=>{dialog?.close();previous?.focus()}},[])
 const [catalog, setCatalog] = useState<CsvActivity[]>([])
 const [catalogError, setCatalogError] = useState(false)
 useEffect(() => {
   if (!canConfirm || !supabase) return
   const controller = new AbortController()
   void supabase.from("livestock_session_type_catalog").select("code,name").eq("active", true)
     .order("name").abortSignal(controller.signal).then(({data, error}) => {
       if (controller.signal.aborted) return
       if (error) setCatalogError(true)
       else setCatalog(data ?? [])
     })
   return () => controller.abort()
 }, [canConfirm])
 const [plans, setPlans] = useState<AssignedHealthPlanItem[] | null>(null)
 const [planGroups, setPlanGroups] = useState<Record<string, string[]>>({})
 const [planError, setPlanError] = useState("")
 const [planRetry, retryPlans] = useState(0)
 const farmKey = [...new Set(files.filter(file => !file.error && !file.confirmation && !confirmed[file.hash])
   .flatMap(file => file.rows.flatMap(row => row.registration?.farmId ? [row.registration.farmId] : [])))].sort().join(",")
 useEffect(() => {
   if (!farmKey) return
   const controller = new AbortController()
   setPlans(null)
   setPlanError("")
   void listHealthPlanItems(farmKey.split(","), controller.signal).then(items => {
     if (!controller.signal.aborted) setPlans(items)
   }).catch(cause => {
     if (!controller.signal.aborted) setPlanError(cause instanceof Error ? cause.message : "No pudimos cargar el plan sanitario.")
   })
   return () => controller.abort()
 }, [farmKey, planRetry])
 const [locations, setLocations] = useState<Awaited<ReturnType<typeof listHerdLocations>>>()
 const [locationsError, setLocationsError] = useState("")
 const [locationsAttempt, retryLocations] = useState(0)
 useEffect(() => {
   if (!farmKey || !canConfirm) return
   const controller = new AbortController()
   setLocations(undefined)
   setLocationsError("")
   void listHerdLocations(farmKey.split(","), controller.signal).then(data => {
     if (!controller.signal.aborted) setLocations(data)
   }).catch(cause => {
     if (!controller.signal.aborted) setLocationsError(cause?.message ?? "No pudimos cargar los rodeos y lotes.")
   })
   return () => controller.abort()
 }, [farmKey, canConfirm, locationsAttempt])
 const ready=eligibleCsvBatch(files,confirmed,errors)
 const saved=files.filter(file=>confirmed[file.hash]).length
 const omitted=files.length-ready.length-saved
 function requestConfirmation(){if(omitted>0)setFinalCheck(true);else onConfirm()}
 return <dialog ref={ref} className="csv-import-dialog" aria-labelledby="csv-import-title" onCancel={event=>{event.preventDefault();if(!busy)onCancel()}}>
 <header><div className="csv-import-dialog-icon" aria-hidden="true"><FileUp size={22}/></div><div><h2 id="csv-import-title">Revisar importación</h2>{files.length>1&&<p>{files.length} archivos seleccionados</p>}</div><button className="csv-dialog-close" disabled={busy} aria-label="Cerrar revisión" onClick={onCancel}><X size={20}/></button></header>
 <div className="csv-import-dialog-content">
 {destinationLabel && <p><strong>Destino elegido</strong><br/>{destinationLabel}</p>}
 {files.map(file=>{
  const done=!file.error&&confirmed[file.hash],reason=errors[file.file.id]||csvConfirmationBlocker(file)
  const owners=[...new Map(file.rows.flatMap(row=>row.registration?[[`${row.registration.farmId}:${row.registration.renspaId}`,row.registration] as const]:[])).values()]
  const weights = csvWeightPreview(file)
  const weightsByAnimal = new Map<string, { date: string; weight: number }[]>()
  for (const { row, weight } of weights) {
    if (row.result !== "coincidencia" || !row.registration?.farmId) continue
    const key = `${row.registration.farmId}:${row.eid}`
    const readings = weightsByAnimal.get(key) ?? []
    readings.push({ date: row.date, weight })
    weightsByAnimal.set(key, readings)
  }
  const knownAnimals = [...new Map(file.rows.flatMap(row => row.result === "coincidencia" && row.registration?.farmId && row.eid
    ? [[`${row.registration.farmId}:${row.eid}`, row] as const] : [])).values()]
  const classificationChoices = knownAnimals.flatMap(row => {
    const registration = row.registration!
    const key = `${registration.farmId}:${row.eid}`
    const groups = new Set((plans ?? []).filter(item => item.farm_id === registration.farmId && item.animal_group).map(item => item.animal_group))
    const known = file.knownGroups?.[key]
    if (known && healthPlanAnimalGroup(known, groups)) return []
    const options = [...groups].filter(group => healthPlanGroupMatchesSex(group, registration.sex || row.sex))
    const suggestsInvernada = options.includes("Invernada") &&
      suggestsOctoberInvernada(registration.hasRearing === true, weightsByAnimal.get(key) ?? [])
    return options.length ? [{ key, options, suggestsInvernada }] : []
  })
  const commonGroupOptions = (classificationChoices[0]?.options ?? []).filter(group =>
    classificationChoices.every(choice => choice.options.includes(group)))
  const groupSelections = file.confirmedGroups ?? {}
  const suggestedKeys = classificationChoices.filter(choice => choice.suggestsInvernada && !groupSelections[choice.key])
    .map(choice => choice.key)
  const sharedGroup = commonGroupOptions.find(group => classificationChoices.every(choice => groupSelections[choice.key] === group))
  function changeGroups(keys: string[], group: string) {
    const next = { ...groupSelections }
    for (const key of keys) {
      if (group) next[key] = group
      else delete next[key]
    }
    onConfirmedGroupChange(file, next)
  }
  const readyWeights = weights.filter(({row}) => row.result === "coincidencia")
  const weightDates = [...new Set(weights.map(({row}) => row.date).filter(Boolean))].sort()
  const weightPeriod = weightDates.length <= 1 ? formatLivestockDate(weightDates[0])
    : `${formatLivestockDate(weightDates[0])} al ${formatLivestockDate(weightDates[weightDates.length - 1])}`
  const count=(sex?:string)=>new Set(file.rows.filter(row=>row.result==="coincidencia"&&(!sex||row.registration?.sex===sex)).map(row=>row.eid)).size
  const unresolved = file.rows.filter(row => row.result === "sin_alta")
  const missing=missingGallagherTags(file)
  const observations = summarizeCsvObservations(file.rows.flatMap(row => {
    const raw = file.rawRows[row.row - 2]
    return raw ? [raw] : []
  }))
  const selected = file.activities ?? []
  const onlyMales = csvOnlyMales(file)
  const requiredPlan = selected.some(activity => activity.code === "sanidad")
  const custom = selected.find(activity => activity.code === "")
  const standard = [
    {code: "pesaje", name: "Pesaje"}, {code: "tacto", name: "Tacto"}, {code: "raspaje_toros", name: "Raspaje de toros"},
    {code: "sanidad", name: "Sanidad"}, {code: "sangrado", name: "Sangrado"},
  ]
  const options = [...standard, ...catalog.filter(activity => !["otro", "tacto_sanidad", "tacto_y_sanidad"].includes(activity.code) &&
    !standard.some(item => item.code === activity.code))]
    .filter(activity => !(onlyMales && activity.code === "tacto"))
  function toggle(activity: CsvActivity) {
    onSessionTypeChange(file, selected.some(item => item.code === activity.code)
      ? selected.filter(item => item.code !== activity.code) : [...selected, activity.code ? activity : {...activity, name: ""}])
  }
  const suggestion = suggestedCsvSessionType(file.file.name)
  const confirmedGroupCount = Object.values(groupSelections).filter(Boolean).length
  const pickedPlanCount = Object.values(file.healthLinks ?? {}).reduce((count, links) => count + links.length, 0)
  return <article key={file.file.id} className="csv-dialog-file"><div className="csv-dialog-file-heading"><strong>{file.file.name}</strong><span className={done?"saved":reason?"blocked":"ready"}>{done ? done.already_imported ? "Ya importado" : "Guardado" : reason ? "Requiere atención" : "Listo"}</span></div>
   {weights.length > 0 && <div className="csv-weighing-preview">
     <strong>Pesaje · {weightPeriod}</strong>
     <p>{readyWeights.length} {readyWeights.length === 1 ? "pesaje vinculado" : "pesajes vinculados"}{done ? "" : " para guardar"}</p>
   </div>}
   {done && <p>{done.readings} lecturas guardadas · {done.created} animales nuevos · {done.existing} ya registrados</p>}
   {!done && <p>{count()} animales · {count("macho")} machos · {count("hembra")} hembras</p>}
   {done ? (done.pending ?? 0) > 0 && <p>
     {done.pending === 1 ? "1 registro guardado sin vincular a un animal." : `${done.pending} registros guardados sin vincular a un animal.`}
   </p> :
     unresolved.length > 0 && <details>
       <summary>{unresolved.length === 1 ? "1 registro sin vincular a un animal" : `${unresolved.length} registros sin vincular a un animal`}</summary>
       <p>Al guardar, estos registros quedan pendientes. El peso se suma al historial cuando vincules la caravana con el animal.</p>
       <ul>{unresolved.map(row => <li key={row.row}>
         Fila {row.row} · {row.tag ? `Caravana ${row.tag}` : "Sin caravana visual"} · {row.eid || "Sin EID"}
       </li>)}</ul>
       {!file.error && missing.length > 0 && onRegisterTags &&
         <button type="button" className="secondary-button csv-register-tags" disabled={busy}
           onClick={() => onRegisterTags(file)}>{missing.length === 1 ? "Dar de alta la caravana" : "Dar de alta caravanas"}</button>}
     </details>}
   {!done && !file.confirmation && !file.error && canConfirm && <details open={requiredPlan || undefined}>
     <summary>Actividades de la jornada{selected.length > 0 ? ` · ${selected.map(item => item.name || "Otro").join(", ")}` : ""}</summary>
     <fieldset className="csv-session-type" aria-label="Actividades de la jornada" disabled={busy}>
     {catalogError && <p role="alert">No se pudo cargar el catálogo de actividades.</p>}
     {[...options, {code: "", name: "Otro"}].map(activity => <label key={activity.code}>
       <input type="checkbox" checked={selected.some(item => item.code === activity.code)} onChange={() => toggle(activity)}/>
       {activity.name}
     </label>)}
     {custom && <label>Nueva actividad
       <input type="text" maxLength={80} value={custom.name} onChange={event =>
         onSessionTypeChange(file, selected.map(item => item === custom ? {...item, name: event.target.value} : item))}/>
     </label>}
     {suggestion !== "otro" && options.some(item => item.code === suggestion) &&
       <small>Por el nombre del archivo, se sugiere {csvSessionTypes[suggestion].toLowerCase()}.</small>}
   </fieldset></details>}
   {!file.error && !done && !file.confirmation && canConfirm && owners.length > 0 &&
     <details className="csv-health-links" open>
       <summary>Actividad productiva, rodeo y lote de la jornada</summary>
       <p>Elegí el rodeo de esta jornada. La pertenencia de los animales se gestiona aparte.</p>
       {locationsError ? <p role="alert">{locationsError} <button type="button" className="text-button"
         onClick={() => retryLocations(value => value + 1)}>Reintentar</button></p>
         : !locations ? <p role="status">Cargando rodeos y lotes…</p>
         : [...new Map(owners.map(owner => [owner.farmId, owner])).values()].map(owner => {
           const location = file.sessionLocations?.[owner.farmId] ?? { herdId: null, lotId: null }
           const farmHerds = locations.herds.filter(herd => herd.farm_id === owner.farmId)
           const matches = file.herdMatches?.[owner.farmId] ?? []
           const suggestedHerd = matches.length === 1 ? farmHerds.find(herd => herd.id === matches[0]) : undefined
           const updateLocation = (next: HerdLocation) => onSessionLocationsChange(file, {
             ...file.sessionLocations, [owner.farmId]: next,
           })
           return <div key={owner.farmId}>
             {owners.some(item => item.farmId !== owner.farmId) && <strong>{owner.farm}</strong>}
             {owner.activities?.length === 1 && <p>Actividad productiva · {livestockActivityLabels[owner.activities[0]]}</p>}
             {(owner.activities?.length ?? 0) > 1 && <label className="form-field">Actividad productiva
               <AppSelect value={location.activity ?? ""} disabled={busy}
                 onChange={event => updateLocation({ ...location, activity: (event.target.value || undefined) as LivestockActivity | undefined })}>
                 <option value="">Elegí una actividad</option>
                 {owner.activities?.map(activity => <option key={activity} value={activity}>{livestockActivityLabels[activity]}</option>)}
               </AppSelect>
             </label>}
             {!location.herdId && suggestedHerd && <p>
               Rodeo sugerido por los EID del CSV: <strong>{suggestedHerd.name}</strong>{" "}
               <button className="secondary-button" type="button" disabled={busy}
                 onClick={() => updateLocation({ ...location, herdId: suggestedHerd.id })}>Usar este rodeo</button>
             </p>}
             {matches.length > 1 && <p>Los EID coinciden con más de un rodeo. Elegí el rodeo de la jornada.</p>}
             <label className="form-field">Rodeo
               <AppSelect value={location.herdId ?? ""} disabled={busy}
                 onChange={event => updateLocation({ ...location, herdId: event.target.value || null })}>
                 <option value="">Sin rodeo</option>
                 {farmHerds.map(herd => <option key={herd.id} value={herd.id}>{herd.name}</option>)}
               </AppSelect>
             </label>
             <label className="form-field">Lote de la jornada
               <AppSelect value={location.lotId ?? ""} disabled={busy}
                 onChange={event => updateLocation({ ...location, lotId: event.target.value || null })}>
                 <option value="">Sin lote</option>
                 {locations.lots.filter(lot => lot.farm_id === owner.farmId)
                   .map(lot => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
               </AppSelect>
             </label>
           </div>
         })}
     </details>}
   {!done && !file.confirmation && !file.error && canConfirm && suggestedKeys.length > 0 &&
     <div className="csv-weighing-preview">
       <strong>Invernada sugerida</strong>
       <p>{suggestedKeys.length} {suggestedKeys.length === 1 ? "animal pesado" : "animales pesados"} en octubre con menos de 320 kg.</p>
       <button className="secondary-button" type="button" disabled={busy} onClick={() => changeGroups(suggestedKeys, "Invernada")}>
         Aceptar sugerencia
       </button>
     </div>}
   {!done && !file.confirmation && !file.error && canConfirm && commonGroupOptions.length > 0 && <label className="form-field">
       <span>Grupo sanitario del rodeo</span>
       <AppSelect value={sharedGroup ?? ""} disabled={busy}
         onChange={event => changeGroups(classificationChoices.map(choice => choice.key), event.target.value)}>
         <option value="">Elegir grupo</option>
         {commonGroupOptions.map(group => <option key={group}>{group}</option>)}
       </AppSelect>
       <small>{confirmedGroupCount > 0
         ? `${confirmedGroupCount} de ${classificationChoices.length} animales sin grupo seleccionados.`
         : "Se aplica a los animales del CSV que todavía no tienen grupo confirmado."}</small>
   </label>}
   {!done && !file.confirmation && !file.error && canConfirm && owners.length > 0 && <details className="csv-health-links" open={requiredPlan || undefined}>
     <summary>Vincular trabajos al plan sanitario{pickedPlanCount ? ` (${pickedPlanCount})` : requiredPlan ? " (obligatorio)" : " (opcional)"}</summary>
     <p>Elegí los grupos del archivo y marcá los trabajos realizados en cada establecimiento.</p>
     {planError ? <p role="alert">{planError} <button type="button" className="text-button" onClick={() => retryPlans(value => value + 1)}>Reintentar</button></p>
       : !plans ? <p role="status">Cargando el plan sanitario…</p>
       : [...new Map(owners.map(owner => [owner.farmId, owner])).values()].map(owner => {
         const items = plans.filter(item => item.farm_id === owner.farmId)
         const links = file.healthLinks?.[owner.farmId] ?? []
         const groupKey = `${file.hash}:${owner.farmId}`
         const groups = [...new Set(items.map(item => item.animal_group))]
         const selectedGroups = planGroups[groupKey] ??
           groups.filter(group => items.some(item => item.animal_group === group && links.some(link => link.itemId === item.id)))
         const visibleItems = items.filter(item => selectedGroups.includes(item.animal_group))
         function toggleGroup(group: string, checked: boolean) {
           const next = checked ? [...selectedGroups, group] : selectedGroups.filter(value => value !== group)
           setPlanGroups(previous => ({ ...previous, [groupKey]: next }))
           if (!checked) {
             const visibleIds = new Set(items.filter(item => next.includes(item.animal_group)).map(item => item.id))
             onHealthLinkChange(file, owner.farmId, links.filter(link => visibleIds.has(link.itemId)))
           }
         }
         return <fieldset key={owner.farmId} disabled={busy}>
           <legend>{owner.farm}</legend>
           {requiredPlan && !links.length && <p>Falta vincular un trabajo del plan.</p>}
           {items.length ? <>
             <fieldset className="csv-session-type csv-plan-groups">
               <legend>Grupos de animales</legend>
               {groups.map(group => <label key={group}>
                 <input type="checkbox" checked={selectedGroups.includes(group)}
                   onChange={event => toggleGroup(group, event.target.checked)}/>
                 {group || "Sin grupo asignado"}
               </label>)}
             </fieldset>
             {visibleItems.length > 0 && <HealthPlanLinkPicker items={visibleItems} selected={links} showAllAnimals={false}
               onChange={next => onHealthLinkChange(file, owner.farmId, next)}/>}
           </>
             : <p>Este establecimiento no tiene trabajos activos del plan.</p>}
         </fieldset>
       })}
   </details>}
   {(observations.prenada || observations.vacia || observations.pendiente) > 0 && <p>
     Lecturas de gestación · {observations.prenada} preñadas · {observations.vacia} vacías
     {observations.pendiente > 0 && ` · ${observations.pendiente} por revisar`}
   </p>}
   {observations.sangrado > 0 && <p>Sangrado para brucelosis · {observations.sangrado} lecturas marcadas</p>}
   {owners.map(owner=><p key={`${owner.farmId}:${owner.renspaId}`}><b>{owner.farm}</b> · {owner.client}<small>RENSPA {owner.renspa}</small></p>)}
   {!done&&reason&&<div className="csv-dialog-warning">{reason}</div>}
   {!done && reason && file.rows.some(row => row.result === "conflicto" || row.result === "error") &&
     <details><summary>Ver conflictos del archivo</summary>
       {file.rows.filter(row => row.result === "conflicto" || row.result === "error").map(row =>
         <p key={row.row}>{row.tag || row.eid}: {row.detail}</p>)}
     </details>}
  </article>
 })}
 {batchReport && !busy && <p className="csv-dialog-status" role="status">
   {batchReport.saved} guardados · {batchReport.alreadyImported} ya importados · {batchReport.failed} con error
   {batchReport.pending > 0 && ` · ${batchReport.pending} sin procesar`}
 </p>}
 {!busy && Boolean(batchReport?.failed) && ready.length > 0 &&
   <button className="text-button" type="button" onClick={onReview}>Volver a revisar los archivos con error</button>}
 {busy?<p className="csv-dialog-status" role="status">{progress||"Guardando sesiones…"}</p>:ready.length>0?<p className="csv-dialog-status">Se {ready.length===1?"guardará 1 archivo":"guardarán "+ready.length+" archivos"}{omitted>0?` · ${omitted} sin guardar`:""}.</p>:saved===files.length?<p role="status">Todos los archivos están guardados.</p>:<p>No hay archivos listos para guardar.</p>}
 </div>
 <footer><button className="secondary-button" disabled={busy} onClick={onCancel}>{saved?"Cerrar":canChangeDestination?"Cambiar destino":"Cancelar"}</button>{!busy&&ready.length===0&&saved<files.length&&<button className="secondary-button" onClick={onReview}>Revisar nuevamente</button>}{canConfirm&&ready.length>0&&<button className="primary-button" disabled={busy} onClick={requestConfirmation}>{busy?"Guardando…":"Confirmar y guardar"}</button>}</footer>
 {finalCheck&&<PartialImportConfirmation count={ready.length} omitted={omitted} onBack={()=>setFinalCheck(false)} onConfirm={()=>{setFinalCheck(false);onConfirm()}}/>}
 </dialog>
}

function PartialImportConfirmation({count,omitted,onBack,onConfirm}:{count:number;omitted:number;onBack():void;onConfirm():void}){
 const ref=useRef<HTMLDialogElement>(null)
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;const dialog=ref.current;dialog?.showModal();return()=>{dialog?.close();previous?.focus()}},[])
 return <dialog ref={ref} className="csv-partial-confirm" aria-labelledby="partial-import-title" aria-describedby="partial-import-description" onCancel={event=>{event.preventDefault();event.stopPropagation();onBack()}}>
 <div className="csv-partial-icon"><FileWarning size={26}/></div>
 <h2 id="partial-import-title">{count===1?"Se guardará 1 archivo":`Se guardarán ${count} archivos`}</h2>
 <p id="partial-import-description"><strong>Los demás no se importarán.</strong></p>
 <p>{omitted===1?"1 archivo requiere atención y quedará sin guardar.":`${omitted} archivos requieren atención y quedarán sin guardar.`}</p>
 <div className="csv-partial-actions"><button className="secondary-button" autoFocus onClick={onBack}>Volver a revisar</button><button className="primary-button" onClick={onConfirm}>{count===1?"Sí, guardar 1 archivo":`Sí, guardar ${count} archivos`}</button></div>
 </dialog>
}
