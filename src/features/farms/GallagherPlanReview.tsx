import { useEffect, useRef, useState } from "react"
import { supabase } from "@/lib/supabase"
import { withRequestTimeout } from "@/lib/request-timeout"
import type { CsvHealthLink } from "@/features/livestock/csv-confirmation"
import { loadTactoResults } from "./cria-tacto.service"
import { listHealthPlanItems, type AssignedHealthPlanItem } from "./health-plan.service"
import { HealthPlanLinkPicker } from "./HealthPlanLinkPicker"

type Evidence = Awaited<ReturnType<typeof loadTactoResults>>
type Link = { health_plan_item_id: string; metadata: { plan_item_name?: string } | null }

export function GallagherPlanReview({ farmId, sessionId, title, onClose, onLinked }: {
  farmId: string; sessionId: string; title: string; onClose(): void; onLinked(): void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const savingNow = useRef(false)
  const [review, setReview] = useState<{ evidence: Evidence; items: AssignedHealthPlanItem[]; links: Link[] } | null>(null)
  const [choices, setChoices] = useState<CsvHealthLink[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [loadError, setLoadError] = useState("")
  const [attempt, retry] = useState(0)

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
    setLoadError("")
    async function load(signal: AbortSignal) {
      if (!supabase) throw new Error("Supabase no está configurado.")
      const [evidence, items, result] = await Promise.all([
        loadTactoResults(farmId, sessionId, "", signal),
        listHealthPlanItems([farmId], signal),
        supabase.from("livestock_work_session_actions").select("health_plan_item_id,metadata")
          .eq("session_id", sessionId).not("health_plan_item_id", "is", null).abortSignal(signal).returns<Link[]>(),
      ])
      if (result.error) throw new Error(result.error.message)
      if (!signal.aborted) setReview({ evidence, items, links: result.data ?? [] })
    }
    void withRequestTimeout(controller.signal, 20_000, load).catch(cause => {
      if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : "No pudimos revisar esta jornada.")
    })
    return () => controller.abort()
  }, [farmId, sessionId, attempt])

  async function save() {
    if (!review || !choices.length || savingNow.current || !supabase) return
    savingNow.current = true
    setSaving(true)
    setError("")
    try {
      const { error: rpcError } = await supabase.rpc("link_gallagher_session_plan_items", {
        p_farm_id: farmId, p_session_id: sessionId, p_links: choices,
      })
      if (rpcError) throw new Error(rpcError.code === "PGRST202" ? "Falta aplicar la migración 074 para vincular varios trabajos." : rpcError.message)
      setReview(current => current && { ...current, links: [...current.links, ...choices.map(choice => ({
        health_plan_item_id: choice.itemId,
        metadata: { plan_item_name: current.items.find(item => item.id === choice.itemId)?.name },
      }))] })
      setChoices([])
      onLinked()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos guardar los vínculos.")
    } finally {
      savingNow.current = false
      setSaving(false)
    }
  }

  const evidence = review?.evidence
  const tactoCount = (evidence?.prenada.length ?? 0) + (evidence?.vacia.length ?? 0)
  const sangradoCount = evidence?.sangrado.length ?? 0

  return <dialog ref={dialog} className="dialog-card compact-dialog" aria-labelledby="gallagher-plan-review-title"
    onCancel={event => { event.preventDefault(); if (!savingNow.current) onClose() }}>
    <h2 id="gallagher-plan-review-title">Revisar jornada</h2>
    <p>{title}</p>
    {!!tactoCount && <p>Tacto · {evidence?.prenada.length} preñadas · {evidence?.vacia.length} vacías</p>}
    {!!sangradoCount && <p>Sangrado para brucelosis · {sangradoCount} animales con muestra</p>}
    {loadError ? <p role="alert">{loadError} <button type="button" className="text-button" onClick={() => retry(value => value + 1)}>Reintentar</button></p>
      : !review ? <p role="status">Cargando los trabajos del plan…</p> : <>
        {review.links.length > 0 && <p role="status"><strong>Ya vinculados</strong> · {review.links.map(link =>
          link.metadata?.plan_item_name ?? review.items.find(item => item.id === link.health_plan_item_id)?.name ?? "Trabajo del plan").join(", ")}</p>}
        <form onSubmit={event => { event.preventDefault(); void save() }}>
          <fieldset className="registration-inputs" disabled={saving}>
            <legend>Elegí los trabajos que se hicieron</legend>
            {review.items.length ? <HealthPlanLinkPicker items={review.items} selected={choices}
              linked={review.links.map(link => link.health_plan_item_id)} onChange={setChoices}/>
              : <p>Este establecimiento no tiene trabajos activos del plan.</p>}
          </fieldset>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={onClose}>Cerrar</button>
            <button type="submit" className="primary-button" disabled={saving || !choices.length}>{saving ? "Guardando…" : "Vincular trabajos"}</button>
          </div>
        </form>
      </>}
    {!review && <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>Cerrar</button></div>}
  </dialog>
}
