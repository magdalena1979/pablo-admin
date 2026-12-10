import { useEffect, useState } from "react"
import { supabase } from "@/lib/supabase"
import { SectionHeading } from "@/components/ui/Presentation"
import { formatLivestockDate } from "./livestock-date"
import type { LivestockActivity } from "./livestock-profile"

const titles = {
  cria: "Servicio, parición y destete",
  recria: "Traslados y cambios de categoría del campo",
  terminacion: "Ventas registradas del campo",
}

const labels: Record<string, string> = {
  servicio: "Servicio", inseminacion: "Inseminación", parto: "Parición", destete: "Destete",
  traslado: "Traslado", cambio_categoria: "Cambio de categoría", venta: "Venta",
}

type FarmActivityRecord = { id: string; date: string; event: string; animals: number | null }

async function readRecords(farm: string, activity: LivestockActivity, signal: AbortSignal): Promise<FarmActivityRecord[]> {
  if (!supabase) throw new Error("Supabase no está configurado.")
  if (activity === "cria") {
    const { data, error } = await supabase.from("reproductive_events").select("id,event_date,event_type,animal_count")
      .eq("farm_id", farm).eq("status", "realizado").in("event_type", ["servicio", "inseminacion", "parto", "destete"])
      .order("event_date", { ascending: false }).order("id").limit(8).abortSignal(signal)
    if (error) throw error
    return data.map(row => ({ id: row.id, date: row.event_date, event: row.event_type, animals: row.animal_count }))
  }
  const operations = activity === "recria" ? ["traslado", "cambio_categoria"] : ["venta"]
  const { data, error } = await supabase.from("livestock_movements").select("id,occurred_on,operation,animal_count")
    .eq("farm_id", farm).eq("status", "confirmado").in("operation", operations)
    .order("occurred_on", { ascending: false }).order("id").limit(8).abortSignal(signal)
  if (error) throw error
  return data.map(row => ({ id: row.id, date: row.occurred_on, event: row.operation, animals: row.animal_count }))
}

export function FarmActivityHistory({ farmId, activity }: { farmId: string; activity: LivestockActivity }) {
  const [records, setRecords] = useState<FarmActivityRecord[]>()
  const [error, setError] = useState(false)
  const [attempt, retry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void readRecords(farmId, activity, controller.signal).then(rows => {
      if (!controller.signal.aborted) setRecords(rows)
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [farmId, activity, attempt])

  return <section className="panel data-panel livestock-recent-works" aria-label={titles[activity]}>
    <SectionHeading title={titles[activity]}/>
    {error ? <p role="alert">No pudimos cargar los registros.{" "}
      <button type="button" className="text-button" onClick={() => { setError(false); retry(value => value + 1) }}>Reintentar</button>
    </p> : !records ? <p role="status">Cargando registros…</p> : <div className="table-wrap">
      <table className="data-table" aria-label={titles[activity]}>
        <thead><tr><th scope="col">Fecha</th><th scope="col">Evento</th><th scope="col">Animales</th></tr></thead>
        <tbody>{records.map(row => <tr key={row.id}>
          <td>{formatLivestockDate(row.date)}</td><td>{labels[row.event] ?? row.event}</td><td>{row.animals ?? "—"}</td>
        </tr>)}
        {!records.length && <tr><td colSpan={3}>Todavía no hay registros para esta actividad.</td></tr>}</tbody>
      </table>
    </div>}
  </section>
}
