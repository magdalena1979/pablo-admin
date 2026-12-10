import { useEffect, useRef, useState } from "react"
import { healthPlanAnimalGroup, healthPlanGroupMatchesSex } from "@/features/farms/health-plan-animal-groups"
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

export function CsvImportDialog({files,confirmed,errors,busy,progress,canConfirm,destinationLabel,batchReport,canChangeDestination,onConfirm,onCancel,onReview,onRegisterTags,onSessionTypeChange,onHealthLinkChange,onConfirmedGroupChange}:{files:CsvFileReview[];confirmed:Record<string,CsvConfirmationResult>;errors:Record<string,string>;busy:boolean;progress:string;canConfirm:boolean;destinationLabel?:string;batchReport:CsvBatchReport|null;canChangeDestination:boolean;onConfirm():void;onCancel():void;onReview():void;onRegisterTags?(file:CsvFileReview):void;onSessionTypeChange(file:CsvFileReview,activities:CsvActivity[]):void;onHealthLinkChange(file:CsvFileReview,farmId:string,links:CsvHealthLink[]):void;onConfirmedGroupChange(file:CsvFileReview,groups:Record<string,string>):void}){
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
  const knownAnimals = [...new Map(file.rows.flatMap(row => row.result === "coincidencia" && row.registration?.farmId && row.eid
    ? [[`${row.registration.farmId}:${row.eid}`, row] as const] : [])).values()]
  const classificationChoices = knownAnimals.flatMap(row => {
    const registration = row.registration!
    const key = `${registration.farmId}:${row.eid}`
    const groups = new Set((plans ?? []).filter(item => item.farm_id === registration.farmId && item.animal_group).map(item => item.animal_group))
    const known = file.knownGroups?.[key]
    if (known && healthPlanAnimalGroup(known, groups)) return []
    const options = [...groups].filter(group => healthPlanGroupMatchesSex(group, registration.sex || row.sex))
    return options.length ? [{ key, registration, row, options }] : []
  })
  const commonGroupOptions = (classificationChoices[0]?.options ?? []).filter(group =>
    classificationChoices.every(choice => choice.options.includes(group)))
  const groupSelections = file.confirmedGroups ?? {}
  const sharedGroup = commonGroupOptions.find(group => classificationChoices.every(choice => groupSelections[choice.key] === group))
  function changeGroups(keys: string[], group: string) {
    const next = { ...groupSelections }
    for (const key of keys) {
      if (group) next[key] = group
      else delete next[key]
    }
    onConfirmedGroupChange(file, next)
  }
  const weights = csvWeightPreview(file)
  const readyWeights = weights.filter(({row}) => row.result === "coincidencia")
  const pendingWeights = weights.filter(({row}) => row.result === "sin_alta").length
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
     {!done && pendingWeights > 0 && <p>{pendingWeights} {pendingWeights === 1 ? "pesaje pendiente de vincular" : "pesajes pendientes de vincular"}</p>}
     {!done && readyWeights.length > 0 && <details>
       <summary>Ver muestra de pesos</summary>
       <ul>{readyWeights.slice(0, 5).map(({ row, weight }) => <li key={row.row}>{row.tag || row.eid} · {weight.toLocaleString("es-AR")} kg</li>)}</ul>
     </details>}
   </div>}
   {done && <p>{done.readings} lecturas guardadas · {done.created} animales nuevos · {done.existing} ya registrados</p>}
   {!done && <p>{count()} animales · {count("macho")} machos · {count("hembra")} hembras</p>}
   {done ? (done.pending ?? 0) > 0 && <p>{done.pending} lecturas pendientes de vincular.</p> :
     unresolved.length > 0 && <details>
       <summary>{unresolved.length} lecturas por vincular</summary>
       <p>Las lecturas sin coincidencia se guardan como pendientes. Podés vincularlas desde Identificación en la ficha del animal.</p>
       <ul>{unresolved.map(row => <li key={row.row}>Fila {row.row} · {row.tag || "Sin visual"} · {row.eid || "Sin EID"}</li>)}</ul>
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
   {!done && !file.confirmation && !file.error && canConfirm && classificationChoices.length > 0 && <details>
     <summary>Confirmar grupos de animales{confirmedGroupCount ? ` · ${confirmedGroupCount} seleccionados` : ""}</summary>
     <p>Elegí el grupo para los animales sin categoría confirmada. Esto determina qué trabajos les corresponden en el plan sanitario.</p>
     {classificationChoices.length > 1 && commonGroupOptions.length > 0 && <label className="form-field">
       <span>Asignar un grupo a todos los animales sin clasificar de este CSV</span>
       <AppSelect value={sharedGroup ?? ""} disabled={busy}
         onChange={event => changeGroups(classificationChoices.map(choice => choice.key), event.target.value)}>
         <option value="">Elegir grupo</option>
         {commonGroupOptions.map(group => <option key={group}>{group}</option>)}
       </AppSelect>
     </label>}
     <details><summary>Editar el grupo por caravana</summary>
     {classificationChoices.map(({ key, registration, row, options }) => <label key={key} className="form-field">
         <span>{row.tag || row.eid} · {registration.farm}</span>
         <AppSelect value={file.confirmedGroups?.[key] ?? ""} disabled={busy}
           onChange={event => changeGroups([key], event.target.value)}>
           <option value="">Sin confirmar</option>
           {options.map(group => <option key={group}>{group}</option>)}
         </AppSelect>
       </label>)}
     </details>
   </details>}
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
   {!done&&!file.error&&missing.length>0&&onRegisterTags&&<button type="button" className="secondary-button csv-register-tags" disabled={busy}
     onClick={()=>onRegisterTags(file)}>Dar de alta caravanas</button>}
   {!done&&reason&&<details><summary>{missing.length ? "Ver caravanas faltantes" : "Ver qué falta resolver"}</summary>{missing.length>0?<ul>{missing.map(row=><li key={row.eid}>{row.tag||"Sin número"} · {row.eid}</li>)}</ul>:file.rows.filter(row=>row.result!=="coincidencia").map(row=><p key={row.row}>{row.tag||row.eid}: {row.detail}</p>)}</details>}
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
