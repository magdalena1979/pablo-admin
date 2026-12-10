import { useEffect, useRef, useState } from "react"
import { FileText, Upload } from "lucide-react"
import { AddButton } from "@/components/ui/Presentation"
import { operationsService, type FarmLot } from "@/services/operations.service"
import { canEditFarmDetails, findFarmPlan, saveFarmLot, uploadFarmPlan } from "./farm-details.service"

const area = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 })
const emptyLot = { name: "", hectares: "" }
type LotDraft = typeof emptyLot & { id?: string }

function message(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback
}

export function EstablishmentLandDetails({ farmId }: { farmId: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [lots, setLots] = useState<FarmLot[]>()
  const [plan, setPlan] = useState<string | null>()
  const [canEdit, setCanEdit] = useState(false)
  const [draft, setDraft] = useState<LotDraft | null>(null)
  const [lotError, setLotError] = useState("")
  const [planError, setPlanError] = useState("")
  const [permissionError, setPermissionError] = useState(false)
  const [notice, setNotice] = useState("")
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setLotError("")
    setPlanError("")
    setPermissionError(false)
    void operationsService.lots(farmId).then(value => {
      if (active) setLots(value)
    }).catch(() => { if (active) setLotError("No pudimos cargar los lotes.") })
    void findFarmPlan(farmId).then(value => {
      if (active) setPlan(value)
    }).catch(() => { if (active) setPlanError("No pudimos consultar el plano.") })
    void canEditFarmDetails(farmId).then(value => {
      if (active) setCanEdit(value)
    }).catch(() => { if (active) setPermissionError(true) })
    return () => { active = false }
  }, [farmId, attempt])

  async function save() {
    if (!draft || saving) return
    setSaving(true)
    setLotError("")
    try {
      const saved = await saveFarmLot(farmId, draft)
      setLots(previous => [...(previous ?? []).filter(lot => lot.id !== saved.id), saved]
        .sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true })))
      setDraft(null)
    } catch (cause) {
      setLotError(message(cause, "No pudimos guardar el lote."))
    } finally {
      setSaving(false)
    }
  }

  async function upload(file: File) {
    setUploading(true)
    setPlanError("")
    setNotice("")
    try {
      await uploadFarmPlan(farmId, file)
      setNotice("Plano guardado.")
      setPlan(await findFarmPlan(farmId))
    } catch (cause) {
      setPlanError(message(cause, "No pudimos cargar o consultar el plano."))
    } finally {
      setUploading(false)
    }
  }

  return <section aria-label="Plano y lotes del establecimiento">
    {permissionError && <p role="alert">No pudimos comprobar los permisos de edición.</p>}
    <div className="establishment-details-header">
      <h2>Lotes</h2>
      {canEdit && lots && !draft && <AddButton label="Agregar lote" onClick={() => { setLotError(""); setDraft(emptyLot) }}/>}
    </div>
    {draft && <form className="establishment-lot-editor" onSubmit={event => { event.preventDefault(); void save() }}>
      <fieldset className="form-grid" disabled={saving}>
        <legend>{draft.id ? "Editar lote" : "Agregar lote"}</legend>
        <label className="form-field">Nombre<input required autoFocus value={draft.name} onChange={event =>
          setDraft({ ...draft, name: event.target.value })}/></label>
        <label className="form-field">Superficie (ha)<input placeholder="Pendiente" inputMode="decimal" value={draft.hectares} onChange={event =>
          setDraft({ ...draft, hectares: event.target.value })}/></label>
      </fieldset>
      <div className="establishment-land-actions">
        <button type="button" className="secondary-button" disabled={saving} onClick={() => { setDraft(null); setLotError("") }}>Cancelar</button>
        <button type="submit" className="primary-button" disabled={saving}>{saving ? "Guardando…" : "Guardar lote"}</button>
      </div>
    </form>}
    {lots ? <div className="table-wrap"><table className="data-table" aria-label="Lotes del establecimiento">
      <thead><tr><th scope="col">Lote</th><th scope="col">Superficie (ha)</th>{canEdit && <th scope="col">Acción</th>}</tr></thead>
      <tbody>
        {lots.map(lot => <tr key={lot.id}><th scope="row">{lot.name}</th><td>{lot.hectares === null ? "Pendiente" : area.format(lot.hectares)}</td>
          {canEdit && <td><button type="button" className="table-action" disabled={saving} aria-label={`Editar ${lot.name}`}
            onClick={() => { setLotError(""); setDraft({ ...lot, hectares: lot.hectares === null ? "" : String(lot.hectares) }) }}>Editar</button></td>}
        </tr>)}
        {!lots.length && <tr><td colSpan={canEdit ? 3 : 2}>Todavía no hay lotes cargados.</td></tr>}
      </tbody>
    </table></div> : !lotError && <p role="status">Cargando lotes…</p>}
    {lotError && <p role="alert">{lotError}</p>}
    <div className="establishment-plan-details">
      <div className="establishment-details-header"><h2>Plano del campo</h2></div>
      {plan === null && <p>Todavía no hay un plano cargado.</p>}
      {plan === undefined && !planError && <p role="status">Consultando plano…</p>}
      <div className="establishment-land-actions">
        {plan && <a className="secondary-button" href={plan} target="_blank" rel="noopener noreferrer">
          <FileText size={17} aria-hidden="true"/>Ver PDF
        </a>}
        {canEdit && <button type="button" className="secondary-button" disabled={uploading}
          onClick={() => input.current?.click()}>
          <Upload size={17} aria-hidden="true"/>{uploading ? "Subiendo…" : plan ? "Reemplazar PDF" : "Subir PDF"}
        </button>}
      </div>
      <input ref={input} hidden type="file" accept=".pdf,application/pdf" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ""
        if (file) void upload(file)
      }}/>
      {notice && <p role="status">{notice}</p>}
      {planError && <p role="alert">{planError}</p>}
    </div>
    {(permissionError || planError || (!lots && lotError)) &&
      <button type="button" className="text-button" disabled={uploading || saving} onClick={() => setAttempt(value => value + 1)}>Actualizar datos</button>}
  </section>
}
