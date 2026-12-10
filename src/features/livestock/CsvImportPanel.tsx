import { useEffect, useEffectEvent, useRef, useState } from "react"
import { ArrowLeft, FileUp, Plus } from "lucide-react"
import { Link, useLocation, useOutletContext } from "react-router-dom"
import type { MobileCsvImport } from "@/components/layout/AppShell"
import { PageHeader } from "@/components/ui/Presentation"
import { defaultCsvActivities, reviewGallagherCsv, type CsvFileReview } from "@/services/gallagher-csv-preview.service"
import { confirmGallagherCsv, type CsvConfirmationResult } from "@/services/gallagher-csv-confirm.service"
import { csvConfirmationBlocker, eligibleCsvBatch, knownCsvDestination, type CsvDestination, type CsvActivity, type CsvHealthLink } from "./csv-confirmation"
import { runCsvBatch, type CsvBatchReport } from "./csv-batch"
import { CsvImportDialog } from "./CsvImportDialog"
import { CsvReviewProgressDialog } from "./CsvReviewProgressDialog"
import { EmptyCsvDialog } from "./EmptyCsvDialog"
import { GallagherTagRegistrationDialog } from "./GallagherTagRegistrationDialog"
import { SharedCsvDestination, type SharedCsvCatalog } from "./SharedCsvDestination"
import { useAuth } from "@/app/providers/AuthProvider"
import "./drive-review.css"


const shareErrors: Record<string, string> = {
  "archivo-invalido": "Compartí un archivo con extensión .csv.",
  "archivo-grande": "El límite es de 2 MB por CSV y 20 MB en total.",
  "recepcion-fallida": "No pudimos recibir el archivo. Volvé a compartirlo o usá Importar CSV.",
}

export function CsvImportPanel({ onConfirmed, pageTitle, sharedCsvId, sharedCatalog, destination, destinationLabel, backTo }: {
  onConfirmed?(): void
  pageTitle?: string
  sharedCsvId?: string
  sharedCatalog?: SharedCsvCatalog
  destination?: CsvDestination
  destinationLabel?: string
  backTo?: string
}) {
  const { profile } = useAuth()
  const location = useLocation()
  const mobileCsv = useOutletContext<{
    mobileCsvImport: MobileCsvImport | null
    clearMobileCsvImport(): void
  } | null>()
  const mobileRequest = mobileCsv?.mobileCsvImport
  const [confirming, setConfirming] = useState(false)
  const [confirmed, setConfirmed] = useState<Record<string,CsvConfirmationResult>>({})
  const [fileErrors, setFileErrors] = useState<Record<string,string>>({})
  const [processingId, setProcessingId] = useState("")
  const [batchProgress, setBatchProgress] = useState("")
  const [batchReport, setBatchReport] = useState<CsvBatchReport|null>(null)
  const [stopping, setStopping] = useState(false)
  const stopRequested = useRef(false)
  const sourceFiles = useRef<File[]>([])
  const healthLinks = useRef(new Map<string, Record<string, CsvHealthLink[]>>())
  const sessionLocations = useRef(new Map<string, NonNullable<CsvFileReview["sessionLocations"]>>())
  const confirmedGroups = useRef(new Map<string, Record<string, string>>())
  const sessionTypes = useRef(new Map<string, CsvActivity[]>())
  const saving = useRef(false)
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState("")
  const [cancellingReview, setCancellingReview] = useState(false)
  const [error, setError] = useState(""), [reviews, setReviews] = useState<CsvFileReview[] | null>(null)
  const [fileId, setFileId] = useState("")
  const [registeringTags, setRegisteringTags] = useState<CsvFileReview | null>(null)
  const [readingShare, setReadingShare] = useState(false)
  const [sharedSelection, setSharedSelection] = useState<CsvDestination>({})
  const [reviewedDestination, setReviewedDestination] = useState<CsvDestination>()
  const [reviewedLabel, setReviewedLabel] = useState("")
  const [sharedComplete, setSharedComplete] = useState(false)
  const [choosingSharedDestination, setChoosingSharedDestination] = useState(false)
  const [sharedFilesCount, setSharedFilesCount] = useState(0)
  const sharedFiles = useRef<File[]>([])
  const shareRequest = useRef<AbortController | null>(null)
  const [emptyNotice, setEmptyNotice] = useState<{names:string[];hasOtherFiles:boolean}|null>(null)
  const input = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort(); shareRequest.current?.abort(); stopRequested.current=true }, [])
  const hasSharedCsv = Boolean(sharedCsvId && /^[\da-f-]{36}$/i.test(sharedCsvId))
  const shareError = sharedCsvId && !hasSharedCsv
    ? (Object.hasOwn(shareErrors, sharedCsvId) ? shareErrors[sharedCsvId] : shareErrors["recepcion-fallida"])
    : ""

  async function reviewSharedCsv(target?: CsvDestination, label = "") {
    if (!sharedCsvId || shareRequest.current || request.current || saving.current) return
    const controller = new AbortController()
    shareRequest.current = controller
    setReadingShare(true)
    setError("")
    try {
      if (!sharedFiles.current.length) {
        const response = await fetch(`/gallagher-share/${encodeURIComponent(sharedCsvId)}`, {
          cache: "no-store", signal: controller.signal,
        })
        if (response.status === 404) throw new Error("El archivo compartido ya no está disponible. Volvé a compartirlo desde WhatsApp.")
        if (!response.ok || !response.headers.get("content-type")?.startsWith("multipart/form-data")) {
          throw new Error("No pudimos abrir el archivo compartido. Volvé a compartirlo o usá Importar CSV.")
        }
        const files = (await response.formData()).getAll("csv").filter((value): value is File => value instanceof File)
        if (!files.length) throw new Error("No encontramos archivos CSV en el contenido compartido.")
        if (controller.signal.aborted) return
        sharedFiles.current = files
        setSharedFilesCount(files.length)
      }
      if (!controller.signal.aborted) {
        setReviewedDestination(target)
        setReviewedLabel(label)
        await review(sharedFiles.current, target, !target)
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : shareErrors["recepcion-fallida"])
    } finally {
      shareRequest.current = null
      setReadingShare(false)
      setCancellingReview(false)
    }
  }
  async function review(files: File[], target = reviewedDestination ?? destination, detectDestination = false) {
    if (request.current || saving.current || !files.length) return
    const controller = new AbortController(); request.current = controller
    sourceFiles.current=files
    setBusy(true); setProgress("Preparando la revisión…"); setError(""); setReviews(null); setFileId(""); setFileErrors({}); setBatchReport(null)
    try {
      const checked = await reviewGallagherCsv(files, controller.signal, setProgress, target)
      if (controller.signal.aborted) return
      if (detectDestination) {
        const detected = knownCsvDestination(checked)
        if (!detected) {
          setChoosingSharedDestination(true)
          return
        }
        setReviewedDestination(detected.target)
        setReviewedLabel(detected.label)
      }
      const empty = checked.filter(file => file.empty && !file.error)
      const next = checked.filter(file => !file.empty || Boolean(file.error)).map(file => ({
        ...file, sessionLocations: sessionLocations.current.get(file.hash), confirmedGroups: confirmedGroups.current.get(file.hash), activities: sessionTypes.current.get(file.hash) ?? defaultCsvActivities(file), healthLinks: healthLinks.current.get(file.hash),
      }))
      if (empty.length) {
        setEmptyNotice({names:empty.map(file=>file.file.name),hasOtherFiles:next.length>0})
      }
      sourceFiles.current = files.filter((_, index) => !checked[index]?.empty || Boolean(checked[index]?.error))
      if (!next.length) { setReviews(null); return }
      const existing=Object.fromEntries(next.filter(file=>file.confirmation).map(file=>[file.hash,file.confirmation!]))
      setConfirmed(current=>({...current,...existing}))
      setReviews(next); setFileId(next.find(file => !file.confirmation&&!csvConfirmationBlocker(file))?.file.id ?? next.find(file => file.rows.length)?.file.id ?? next[0]?.file.id ?? "")
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause && typeof cause === "object" && "message" in cause ? String(cause.message) : "No pudimos revisar los CSV.")
    } finally { if (request.current === controller) { request.current = null; setBusy(false); setProgress(""); setCancellingReview(false) } }
  }
  const startSharedReview = useEffectEvent(() => { void reviewSharedCsv() })
  useEffect(() => {
    if (!hasSharedCsv) return
    const timer = window.setTimeout(() => startSharedReview(), 0)
    return () => window.clearTimeout(timer)
  }, [hasSharedCsv, sharedCsvId])

  const reviewMobileFiles = useEffectEvent((files: File[]) => {
    mobileCsv?.clearMobileCsvImport()
    void review(files)
  })
  useEffect(() => {
    if (!mobileRequest || mobileRequest.path !== location.pathname + location.search || hasSharedCsv) return
    const timer = window.setTimeout(() => reviewMobileFiles(mobileRequest.files), 0)
    return () => window.clearTimeout(timer)
  }, [mobileRequest, location.pathname, location.search, hasSharedCsv])
  function cancelReview() {
    setCancellingReview(true)
    request.current?.abort()
    shareRequest.current?.abort()
  }
  const selected = reviews?.find(file => file.file.id === fileId)
  const completed = selected ? confirmed[selected.hash] : undefined
  const blocker = selected ? fileErrors[selected.file.id]||csvConfirmationBlocker(selected) : ""
  const eligible = eligibleCsvBatch(reviews??[],confirmed,fileErrors)
  function rememberSuccess(file:CsvFileReview,result:CsvConfirmationResult){
    setConfirmed(current=>({...current,[file.hash]:result}))
    const usedEids=new Set(file.rows.map(row=>row.eid))
    setReviews(current=>current?.map(item=>({...item,rows:item.rows.map(row=>row.registration&&usedEids.has(row.eid)?{...row,registration:{...row.registration,status:"utilizada"}}:row)}))??null)
  }
  function rememberFailure(file:CsvFileReview,message:string){setFileErrors(current=>({...current,[file.file.id]:message}))}
  async function confirm() {
    if (!selected || saving.current || blocker || completed) return
    saving.current = true; setConfirming(true); setError(""); setProcessingId(selected.file.id); setBatchReport(null)
    try {
      const result = await confirmGallagherCsv(selected)
      rememberSuccess(selected,result)
      onConfirmed?.()
    } catch (cause) {
      const message=cause && typeof cause === "object" && "message" in cause ? String(cause.message) : "No pudimos confirmar el archivo."
      setError(message);rememberFailure(selected,message)
    } finally { saving.current = false; setConfirming(false); setProcessingId("") }
  }
  async function confirmBatch(){
    if(saving.current||!eligible.length)return
    saving.current=true;stopRequested.current=false
    setConfirming(true);setError("");setBatchReport(null);setStopping(false)
    try{
      const savedGroups = new Map<string, string>()
      const report=await runCsvBatch(eligible,{
        confirm:file => confirmGallagherCsv({
          ...file, confirmedGroups: Object.fromEntries(Object.entries(file.confirmedGroups ?? {})
            .filter(([key, group]) => savedGroups.get(key) !== group)),
        }),
        progress:(file,index,total)=>{setProcessingId(file.file.id);setFileId(file.file.id);setBatchProgress(`Guardando ${index} de ${total}: ${file.file.name}`)},
        success:(file,result) => {
          rememberSuccess(file,result)
          if (!result.already_imported) {
            for (const [key, group] of Object.entries(file.confirmedGroups ?? {})) savedGroups.set(key, group)
            for (const [hash, groups] of confirmedGroups.current) {
              confirmedGroups.current.set(hash, Object.fromEntries(Object.entries(groups)
                .filter(([key, group]) => savedGroups.get(key) !== group)))
            }
            setReviews(current => current?.map(item => {
              const knownGroups = { ...item.knownGroups }
              for (const [key, group] of savedGroups) {
                const known = knownGroups[key]
                knownGroups[key] = { category: known?.category ?? null, herd: known?.herd ?? null, confirmedGroup: group }
              }
              return { ...item, knownGroups, confirmedGroups: confirmedGroups.current.get(item.hash) }
            }) ?? null)
          }
        },failure:rememberFailure,shouldStop:()=>stopRequested.current,
      })
      setBatchReport(report)
      if(report.saved||report.alreadyImported)onConfirmed?.()
    }finally{saving.current=false;setConfirming(false);setProcessingId("");setBatchProgress("");setStopping(false)}
  }


  function changeSessionType(file: CsvFileReview, activities: CsvActivity[]) {
    sessionTypes.current.set(file.hash, activities)
    setReviews(current => current?.map(item => item.hash === file.hash ? { ...item, activities } : item) ?? null)
    setFileErrors(current => {
      const next = { ...current }
      delete next[file.file.id]
      return next
    })
  }

  function changeSessionLocations(file: CsvFileReview, next: NonNullable<CsvFileReview["sessionLocations"]>) {
    sessionLocations.current.set(file.hash, next)
    setReviews(current => current?.map(item => item.hash === file.hash ? { ...item, sessionLocations: next } : item) ?? null)
    setFileErrors(current => {
      const errors = { ...current }
      delete errors[file.file.id]
      return errors
    })
  }

  function changeConfirmedGroup(file: CsvFileReview, next: Record<string, string>) {
    confirmedGroups.current.set(file.hash, next)
    setReviews(current => current?.map(item => item.hash === file.hash ? { ...item, confirmedGroups: next } : item) ?? null)
    setFileErrors(current => {
      const errors = { ...current }
      delete errors[file.file.id]
      return errors
    })
  }

  function changeHealthLink(file: CsvFileReview, farmId: string, links: CsvHealthLink[]) {
    const next = { ...healthLinks.current.get(file.hash), [farmId]: links }
    healthLinks.current.set(file.hash, next)
    setReviews(current => current?.map(item => item.hash === file.hash ? { ...item, healthLinks: next } : item) ?? null)
    setFileErrors(current => {
      const errors = { ...current }
      delete errors[file.file.id]
      return errors
    })
  }

  const importButtons = <div className="csv-import-buttons">
    {sourceFiles.current.length > 0 && reviews && reviews.length > 1 &&
      <button type="button" className="secondary-button" disabled={busy || confirming || readingShare} onClick={() => void review(sourceFiles.current)}>Revisar nuevamente</button>}
    <button type="button" className="primary-button csv-desktop-import" disabled={busy || confirming || readingShare}
      aria-label="Importar CSV" title={pageTitle ? "Importar CSV" : undefined} onClick={() => input.current?.click()}>
      {pageTitle ? <Plus size={20} aria-hidden="true"/> : <><FileUp size={17} aria-hidden="true"/>{busy ? "Revisando…" : "Importar CSV"}</>}
    </button>
  </div>

  return <section className={`drive-review-panel${pageTitle ? " csv-page-import" : ""}`} aria-label="Importación de CSV de Gallagher">
    {emptyNotice&&<EmptyCsvDialog names={emptyNotice.names} hasOtherFiles={emptyNotice.hasOtherFiles} onClose={()=>setEmptyNotice(null)} onChoose={()=>{setEmptyNotice(null);input.current?.click()}}/>}
    <input ref={input} type="file" multiple hidden onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; void review(files) }}/>
    {pageTitle ? <div className="compact-list-heading">
      <Link to={backTo ?? "/inicio"} className="text-button compact-back" aria-label={backTo ? "Volver" : "Volver a Inicio"}><ArrowLeft size={20} aria-hidden="true"/></Link>
      <PageHeader title={pageTitle} actions={hasSharedCsv ? undefined : importButtons}/>
    </div> : <div className="drive-review-heading">
      <div><strong>Importar CSV de Gallagher</strong><p>Seleccioná los archivos de tu computadora. Se identifican cliente, establecimiento y RENSPA por las caravanas ya cargadas.</p></div>
      {importButtons}
    </div>}
    {destinationLabel && <p className="tag-receipt-context"><strong>Destino:</strong> {destinationLabel}</p>}
    {hasSharedCsv && (sharedComplete ? <div className="panel csv-shared-intake">
      <h2 role="status">Importación completada</h2>
      <Link className="primary-button" to="/hacienda" replace>Ver sesiones de Gallagher</Link>
    </div> : <div className="panel csv-shared-intake">
      <h2>{sharedFilesCount ? `${sharedFilesCount} ${sharedFilesCount === 1 ? "archivo recibido" : "archivos recibidos"}` : "Archivos compartidos"}</h2>
      {choosingSharedDestination && <>
      <p>Elegí el destino. Después podrás revisar los datos antes de confirmar la importación.</p>
      <SharedCsvDestination catalog={sharedCatalog} value={sharedSelection} onChange={setSharedSelection}
        onContinue={(target, label) => void reviewSharedCsv(target, label)} busy={busy || confirming || readingShare}/>
      </>}
      {!choosingSharedDestination && !reviews && error &&
        <button className="secondary-button" type="button" disabled={busy || readingShare} onClick={() => void reviewSharedCsv()}>Reintentar recepción</button>}
    </div>)}
    {shareError && <div className="form-error" role="alert">{shareError}</div>}
    {(busy || readingShare) && <CsvReviewProgressDialog
      progress={busy ? progress : "Abriendo los archivos compartidos…"}
      cancelling={cancellingReview}
      onCancel={cancelReview}
    />}
    {error && <div className="form-error" role="alert">{error}</div>}
    {registeringTags ? <GallagherTagRegistrationDialog file={registeringTags} destination={registeringTags.destination} onBack={() => setRegisteringTags(null)}
      onRegistered={() => {
        setRegisteringTags(null)
        void review(sourceFiles.current)
      }}/> : reviews&&!emptyNotice&&<CsvImportDialog destinationLabel={reviewedLabel || destinationLabel} batchReport={batchReport} canChangeDestination={hasSharedCsv} onConfirmedGroupChange={changeConfirmedGroup} onSessionLocationsChange={changeSessionLocations} onHealthLinkChange={changeHealthLink} onSessionTypeChange={changeSessionType} files={reviews} confirmed={confirmed} errors={fileErrors} busy={confirming} progress={batchProgress} canConfirm={profile?.role==="super_admin"} onConfirm={()=>void confirmBatch()} onReview={()=>void review(sourceFiles.current)} onRegisterTags={profile?.role==="super_admin" ? setRegisteringTags : undefined} onCancel={()=>{if(saving.current)return;
        if (hasSharedCsv) {
          const allSaved = reviews.every(file => Boolean(confirmed[file.hash] || file.confirmation))
          setSharedComplete(allSaved)
          setChoosingSharedDestination(!allSaved)
        }
        setReviews(null);setFileId("");setError("");setBatchReport(null);sourceFiles.current=[];sessionTypes.current.clear();healthLinks.current.clear();confirmedGroups.current.clear();sessionLocations.current.clear()}}/>}
  </section>
}
