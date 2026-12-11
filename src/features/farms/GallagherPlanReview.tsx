import { useEffect, useRef, useState } from "react"
import { AppSelect } from "@/components/ui/AppSelect"
import { supabase } from "@/lib/supabase"
import { withRequestTimeout } from "@/lib/request-timeout"
import type { CsvHealthLink } from "@/features/livestock/csv-confirmation"
import { loadTactoResults } from "./cria-tacto.service"
import { listHealthPlanItems, type AssignedHealthPlanItem } from "./health-plan.service"
import { HealthPlanLinkPicker } from "./HealthPlanLinkPicker"
import { livestockActivityLabels, type LivestockActivity } from "./livestock-profile"

type Evidence = Awaited<ReturnType<typeof loadTactoResults>>
type Link = { health_plan_item_id: string; metadata: { plan_item_name?: string } | null }

export function GallagherPlanReview({ farmId, sessionId, title, activities, onClose, onLinked }: {
  farmId: string; sessionId: string; title: string; activities: LivestockActivity[]; onClose(): void; onLinked(): void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const savingNow = useRef(false)
  const [review, setReview] = useState<{ evidence: Evidence; items: AssignedHealthPlanItem[]; links: Link[] } | null>(null)
  const [choices, setChoices] = useState<CsvHealthLink[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [loadError, setLoadError] = useState("")
  const [attempt, retry] = useState(0)
  const [herdReview, setHerdReview] = useState<{ currentId: string | null; herds: { id: string; name: string }[] }>()
  const [herdId, setHerdId] = useState("")
  const [herdLoadError, setHerdLoadError] = useState("")
  const [herdError, setHerdError] = useState("")
  const [herdSaved, setHerdSaved] = useState(false)
  const [herdAttempt, retryHerd] = useState(0)
  const [savedActivity, setSavedActivity] = useState<LivestockActivity | null>(null)
  const [activity, setActivity] = useState<LivestockActivity | "">("")
  const [activityFeedback, setActivityFeedback] = useState<{ text: string; error?: boolean }>()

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

  useEffect(() => {
    const controller = new AbortController()
    setHerdLoadError("")
    async function load(signal: AbortSignal) {
      if (!supabase) throw new Error("Supabase no está configurado.")
      const [session, herds] = await Promise.all([
        supabase.from("livestock_work_sessions").select("herd_id,productive_activity")
          .eq("id", sessionId).eq("farm_id", farmId).eq("source", "gallagher").eq("status", "confirmada")
          .abortSignal(signal).single(),
        supabase.from("herds").select("id,name").eq("farm_id", farmId).eq("active", true).order("name").abortSignal(signal),
      ])
      if (session.error || herds.error) throw new Error("No pudimos cargar el rodeo de la jornada.")
      if (!signal.aborted) {
        setHerdReview({ currentId: session.data.herd_id, herds: herds.data })
        setHerdId(session.data.herd_id ?? "")
        setSavedActivity(session.data.productive_activity)
        setActivity(session.data.productive_activity ?? "")
      }
    }
    void withRequestTimeout(controller.signal, 15_000, load).catch(cause => {
      if (!controller.signal.aborted) setHerdLoadError(cause instanceof Error ? cause.message : "No pudimos cargar los rodeos.")
    })
    return () => controller.abort()
  }, [farmId, sessionId, herdAttempt])

  async function saveActivity() {
    if (!activity || activity === savedActivity || savingNow.current || !supabase) return
    savingNow.current = true
    setSaving(true)
    setActivityFeedback(undefined)
    try {
      const { error: rpcError } = await supabase.rpc("assign_gallagher_session_productive_activity", {
        p_farm_id: farmId, p_session_id: sessionId, p_activity: activity, p_expected_activity: savedActivity,
      })
      if (rpcError) throw new Error(rpcError.message)
      setSavedActivity(activity)
      setActivityFeedback({ text: "Actividad productiva guardada." })
      onLinked()
    } catch (cause) {
      setActivityFeedback({ text: cause instanceof Error ? cause.message : "No pudimos guardar la actividad.", error: true })
    } finally {
      savingNow.current = false
      setSaving(false)
    }
  }

  async function saveHerd() {
    const nextHerdId = herdId || null
    if (!herdReview || nextHerdId === herdReview.currentId || savingNow.current || !supabase) return
    savingNow.current = true
    setSaving(true)
    setHerdError("")
    setHerdSaved(false)
    try {
      const { error: rpcError } = await supabase.rpc("assign_herd_to_gallagher_session", {
        p_farm_id: farmId, p_session_id: sessionId, p_herd_id: nextHerdId, p_expected_herd_id: herdReview.currentId,
      })
      if (rpcError) throw new Error(rpcError.code === "PGRST202"
        ? "Falta aplicar la migración 084 para asignar el rodeo de la jornada." : rpcError.message)
      setHerdReview({ ...herdReview, currentId: nextHerdId })
      setHerdSaved(true)
      onLinked()
    } catch (cause) {
      setHerdError(cause instanceof Error ? cause.message : "No pudimos guardar el rodeo de la jornada.")
    } finally {
      savingNow.current = false
      setSaving(false)
    }
  }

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
    {herdReview && activities.length > 1 && <form onSubmit={event => { event.preventDefault(); void saveActivity() }}>
      <label className="form-field">Actividad productiva
        <AppSelect value={activity} disabled={saving} onChange={event => {
          const selected = activities.find(item => item === event.target.value)
          setActivity(selected ?? "")
          setActivityFeedback(undefined)
        }}>
          <option value="">Elegí una actividad</option>
          {activities.map(item => <option key={item} value={item}>{livestockActivityLabels[item]}</option>)}
        </AppSelect>
      </label>
      <button type="submit" className="secondary-button" disabled={saving || !activity || activity === savedActivity}>Guardar actividad</button>
      {activityFeedback && <p role={activityFeedback.error ? "alert" : "status"}>{activityFeedback.text}</p>}
    </form>}
    <form onSubmit={event => { event.preventDefault(); void saveHerd() }}>
      <fieldset className="registration-inputs" disabled={saving}>
        <legend>Asignar rodeo</legend>
        {herdLoadError ? <p role="alert">{herdLoadError}{" "}
          <button type="button" className="text-button" onClick={() => retryHerd(value => value + 1)}>Reintentar</button>
        </p> : !herdReview ? <p role="status">Cargando rodeos…</p> : <>
          <label className="form-field">Rodeo de toda la jornada
            <AppSelect value={herdId} onChange={event => { setHerdId(event.target.value); setHerdSaved(false); setHerdError("") }}>
              <option value="">Sin rodeo</option>
              {herdReview.currentId && !herdReview.herds.some(herd => herd.id === herdReview.currentId) &&
                <option value={herdReview.currentId}>Rodeo actual inactivo</option>}
              {herdReview.herds.map(herd => <option key={herd.id} value={herd.id}>{herd.name}</option>)}
            </AppSelect>
          </label>
          {!herdReview.herds.length && <p>Creá un rodeo activo en Hacienda → Rodeos para poder asignarlo.</p>}
          <button type="submit" className="secondary-button" disabled={(herdId || null) === herdReview.currentId}>Guardar rodeo</button>
          {herdSaved && <p role="status">Rodeo de la jornada guardado.</p>}
          {herdError && <p role="alert" className="form-error">{herdError}</p>}
        </>}
      </fieldset>
    </form>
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
    {!review && <div className="dialog-actions"><button type="button" className="secondary-button" disabled={saving} onClick={onClose}>Cerrar</button></div>}
  </dialog>
}
