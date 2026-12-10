import { useEffect, useState, type FormEvent } from "react"
import { AppSelect } from "@/components/ui/AppSelect"
import { AddButton, PageHeader } from "@/components/ui/Presentation"
import { supabase } from "@/lib/supabase"
import { listHerdLocations, type HerdChoice } from "./farm-herds.service"

export function FarmHerds({ farmId, canManage }: { farmId: string; canManage: boolean }) {
  const [locations, setLocations] = useState<Awaited<ReturnType<typeof listHerdLocations>>>()
  const [attempt, reload] = useState(0)
  const [loadError, setLoadError] = useState("")
  const [form, setForm] = useState<{ herd?: HerdChoice; name: string; lotId: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    void listHerdLocations([farmId], controller.signal).then(data => {
      if (!controller.signal.aborted) setLocations(data)
    }).catch(cause => {
      if (!controller.signal.aborted) setLoadError(cause?.message ?? "No pudimos cargar los rodeos.")
    })
    return () => controller.abort()
  }, [farmId, attempt])

  function openForm(herd?: HerdChoice) {
    setError("")
    setNotice("")
    setForm({ herd, name: herd?.name ?? "", lotId: "" })
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !form || saving || !canManage || !form.lotId) return
    setSaving(true)
    setError("")
    try {
      const result = form.herd
        ? await supabase.rpc("move_herd_to_lot", {
          p_herd_id: form.herd.id, p_lot_id: form.lotId, p_expected_lot_id: form.herd.lot_id,
        })
        : await supabase.rpc("create_herd_with_lot", {
          p_farm_id: farmId, p_name: form.name.trim(), p_lot_id: form.lotId,
        })
      if (result.error) throw result.error
      setNotice(form.herd ? "Movimiento registrado." : "Rodeo creado.")
      setForm(null)
      setLoadError("")
      reload(value => value + 1)
    } catch (cause) {
      setError((cause as { message?: string }).message ?? "No pudimos guardar el cambio.")
    } finally {
      setSaving(false)
    }
  }

  const lots = locations?.lots.filter(lot => lot.active) ?? []
  return <section>
    <div className="compact-list-heading"><PageHeader title="Rodeos" addAction={canManage && lots.length > 0
      ? <AddButton label="Nuevo rodeo" disabled={saving} onClick={() => openForm()}/> : undefined}/></div>
    {notice && <p role="status">{notice}</p>}
    {loadError ? <p role="alert">{loadError} <button type="button" className="text-button" onClick={() => {
      setLoadError(""); reload(value => value + 1)
    }}>Reintentar</button></p> : !locations ? <p role="status">Cargando rodeos…</p> : <>
      {canManage && lots.length === 0 && <p>Agregá un lote en Datos del establecimiento para asignar un rodeo.</p>}
      {form && <form className="panel data-panel farm-herd-form" onSubmit={save}>
        <h3>{form.herd ? `Mover ${form.herd.name}` : "Nuevo rodeo"}</h3>
        {!form.herd && <label className="form-field">Nombre del rodeo
          <input required maxLength={100} value={form.name} disabled={saving}
            onChange={event => setForm({ ...form, name: event.target.value })}/>
        </label>}
        <label className="form-field">{form.herd ? "Lote de destino" : "Lote inicial"}
          <AppSelect required value={form.lotId} disabled={saving} onChange={event => setForm({ ...form, lotId: event.target.value })}>
            <option value="">Elegir lote</option>
            {lots.filter(lot => lot.id !== form.herd?.lot_id).map(lot => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
          </AppSelect>
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="toolbar">
          <button type="button" className="secondary-button" disabled={saving} onClick={() => setForm(null)}>Cancelar</button>
          <button type="submit" className="primary-button" disabled={saving || !form.lotId || (!form.herd && !form.name.trim())}>
            {saving ? "Guardando…" : form.herd ? "Registrar movimiento" : "Crear rodeo"}
          </button>
        </div>
      </form>}
      <div className="panel data-panel table-wrap">
        <table className="data-table">
          <thead><tr><th>Rodeo</th><th>Lote actual</th>{canManage && <th>Acción</th>}</tr></thead>
          <tbody>{locations.herds.length === 0 ? <tr><td colSpan={canManage ? 3 : 2}>Todavía no hay rodeos.</td></tr>
            : locations.herds.map(herd => <tr key={herd.id}>
              <th scope="row">{herd.name}</th>
              <td>{locations.lots.find(lot => lot.id === herd.lot_id)?.name ?? "Sin lote asignado"}</td>
              {canManage && <td><button type="button" className="table-action" disabled={saving || !lots.some(lot => lot.id !== herd.lot_id)}
                onClick={() => openForm(herd)}>Mover</button></td>}
            </tr>)}</tbody>
        </table>
      </div>
    </>}
  </section>
}
