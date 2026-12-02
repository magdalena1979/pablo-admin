import { useEffect, useRef, useState } from "react"
import { AppSelect } from "@/components/ui/AppSelect"
import { supabase } from "@/lib/supabase"
import { withRequestTimeout } from "@/lib/request-timeout"
import { loadTactoResults } from "./cria-tacto.service"
import { listHealthPlanItems, type AssignedHealthPlanItem } from "./health-plan.service"

type Evidence = Awaited<ReturnType<typeof loadTactoResults>>
type WorkType = "tacto" | "sangrado"
type Link = { action_type: string; health_plan_item_id: string; metadata: { plan_item_name?: string } | null }

export function GallagherPlanReview({ farmId, sessionId, title, onClose, onLinked }: {
  farmId: string; sessionId: string; title: string; onClose(): void; onLinked(): void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [review, setReview] = useState<{ evidence: Evidence; items: AssignedHealthPlanItem[]; links: Link[] } | null>(null)
  const [choices, setChoices] = useState<Partial<Record<WorkType, string>>>({})
  const [saving, setSaving] = useState<WorkType | null>(null)
  const [error, setError] = useState("")
  const [loadError, setLoadError] = useState("")

  useEffect(() => {
    const element = dialog.current
    const previous = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    async function load(signal: AbortSignal) {
      if (!supabase) throw new Error("Supabase no está configurado.")
      const [evidence, items, result] = await Promise.all([
        loadTactoResults(farmId, sessionId, "", signal),
        listHealthPlanItems([farmId], signal),
        supabase.from("livestock_work_session_actions").select("action_type,health_plan_item_id,metadata")
          .eq("session_id", sessionId).not("health_plan_item_id", "is", null).abortSignal(signal).returns<Link[]>(),
      ])
      if (result.error) throw new Error(result.error.message)
      if (!signal.aborted) setReview({ evidence, items, links: result.data ?? [] })
    }
    void withRequestTimeout(controller.signal, 20_000, load).catch(cause => {
      if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : "No pudimos revisar esta jornada.")
    })
    return () => controller.abort()
  }, [farmId, sessionId])

  async function save(type: WorkType) {
    const item = review?.items.find(row => row.id === choices[type] && row.action_type === type)
    if (!item || saving || !supabase) return
    setSaving(type)
    setError("")
    try {
      const { error: rpcError } = await supabase.rpc("link_existing_gallagher_work_to_plan", {
        p_farm_id: farmId, p_session_id: sessionId, p_item_id: item.id,
      })
      if (rpcError) throw new Error(rpcError.code === "PGRST202" ? "Falta aplicar la migración 070 para vincular jornadas ya cargadas." : rpcError.message)
      setReview(current => current && { ...current, links: [...current.links, {
        action_type: type, health_plan_item_id: item.id, metadata: { plan_item_name: item.name },
      }] })
      onLinked()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos guardar el vínculo.")
    } finally {
      setSaving(null)
    }
  }

  function renderWork(type: WorkType, label: string, summary: string) {
    if (!review) return null
    const link = review.links.find(row => row.action_type === type)
    const items = review.items.filter(row => row.action_type === type)
    return <section className="panel">
      <h3>{label}</h3>
      <p>{summary}</p>
      <p>{type === "tacto" ? "Resultados guardados en el CSV de la jornada." : "Muestras registradas en Sanidad."} {!link && "Sin vínculo al plan."}</p>
      {link ? <p role="status">Vinculado a <strong>{link.metadata?.plan_item_name ?? items.find(item => item.id === link.health_plan_item_id)?.name ?? "un trabajo del plan"}</strong>.</p>
        : items.length ? <form onSubmit={event => { event.preventDefault(); void save(type) }}>
          <label className="form-field">Vínculo al plan (opcional)
            <AppSelect value={choices[type] ?? ""} disabled={Boolean(saving)}
              onChange={event => setChoices({ ...choices, [type]: event.target.value })}>
              <option value="">Dejar sin vínculo</option>
              {items.map(item => <option key={item.id} value={item.id}>
                {[item.animal_group, item.name].filter(Boolean).join(" · ")}
              </option>)}
            </AppSelect>
          </label>
          <button className="secondary-button" type="submit" disabled={!choices[type] || Boolean(saving)}>
            {saving === type ? "Vinculando…" : "Vincular al plan"}
          </button>
        </form> : null}
    </section>
  }

  const evidence = review?.evidence
  const tactoCount = (evidence?.prenada.length ?? 0) + (evidence?.vacia.length ?? 0)
  const sangradoCount = evidence?.sangrado.length ?? 0

  return <dialog ref={dialog} className="dialog-card compact-dialog" aria-labelledby="gallagher-plan-review-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose() }}
    onClick={event => {
      if (event.target === event.currentTarget && !saving) onClose()
    }}>
    <h2 id="gallagher-plan-review-title">Revisar jornada</h2>
    <p>{title}</p>
    <p>Esta jornada ya está registrada. Podés cerrar la revisión sin vincularla al plan.</p>
    {loadError ? <p className="data-error" role="alert">{loadError}</p> : !evidence ? <p role="status">Leyendo el CSV original…</p> :
      <div className="gallagher-plan-review-actions">
        {!!tactoCount && renderWork("tacto", "Tacto", `${evidence.prenada.length} preñadas · ${evidence.vacia.length} vacías`)}
        {!!sangradoCount && renderWork("sangrado", "Sangrado para brucelosis", `${sangradoCount} animales marcados con muestra tomada`)}
        {!tactoCount && !sangradoCount && <p>El CSV no trae resultados de tacto ni marcas afirmativas de sangrado.</p>}
      </div>}
    {error && <p className="data-error" role="alert">{error}</p>}
    <div className="dialog-actions">
      <button className="secondary-button" type="button" disabled={Boolean(saving)} onClick={onClose}>Cerrar</button>
    </div>
  </dialog>
}
