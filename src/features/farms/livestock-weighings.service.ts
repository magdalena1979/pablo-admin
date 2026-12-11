import { supabase } from "@/lib/supabase"
import { recordedWeight, type Weighing } from "./livestock-weighings"
import type { LivestockActivity } from "./livestock-profile"

const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" })
const pageSize = 1000
const sessionHerd = "productive_activity,lot_id,lot_name,session_type,gallagher_activity_names,herds!livestock_work_sessions_herd_id_fkey(id,name)"
const importSession = `livestock_work_sessions!livestock_imports_work_session_id_fkey(${sessionHerd})`
type WeighingHerd = { id: string; name: string }
export type FarmWeighing = Weighing & {
  herd: WeighingHerd | null
  activity: LivestockActivity | null
  lot: { id: string; name: string } | null
  weaning: boolean
  tagLabel: string | null
}
const related = <T,>(value: T | T[] | null): T | null => Array.isArray(value) ? value[0] ?? null : value
const animalTag = "animals(tag_number,electronic_id)"

function dateOf(value: string | null) {
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? localDate.format(date) : null
}

export async function loadWeighings(farmId: string, signal: AbortSignal) {
  if (!supabase) throw new Error("Supabase no está configurado.")
  const db = supabase

  async function events() {
    const result: FarmWeighing[] = []
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db.from("animal_events")
        .select(`animal_id,event_date,event_type,metadata,${animalTag},livestock_work_sessions!animal_events_work_session_id_fkey(${sessionHerd}),livestock_imports!animal_events_import_id_fkey(${importSession})`)
        .eq("farm_id", farmId)
        .or("event_type.eq.pesaje,and(event_type.eq.lectura,source.eq.gallagher,source_key.like.pendiente:*)")
        .is("voided_at", null)
        .order("event_type", { ascending: false })
        .order("event_date", { ascending: false }).order("id").range(offset, offset + pageSize - 1).abortSignal(signal)
      if (error) throw error
      for (const row of data) {
        const kg = row.event_type === "pesaje" ? Number(row.metadata?.weight_kg) : recordedWeight(row.metadata?.rawCsv)
        const date = row.metadata?.sourceDate || dateOf(row.event_date)
        if (row.animal_id && date && kg !== null && Number.isFinite(kg) && kg > 0) {
          const session = related(row.livestock_work_sessions) ?? related(related(row.livestock_imports)?.livestock_work_sessions ?? null)
          const animal = related(row.animals)
          result.push({ animalId: row.animal_id, date, kg, herd: related(session?.herds ?? null),
            activity: session?.productive_activity ?? null,
            lot: session?.lot_id ? { id: session.lot_id, name: session.lot_name ?? "Lote sin nombre" } : null,
            weaning: session?.session_type === "destete" || Boolean(session?.gallagher_activity_names?.includes("Destete")),
            tagLabel: animal?.tag_number || animal?.electronic_id || null,
          })
        }
      }
      if (data.length < pageSize) return result
    }
  }

  async function csvReadings() {
    const result: FarmWeighing[] = []
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db.from("livestock_import_rows")
        .select(`animal_id,event_date,raw_data,${animalTag},livestock_imports!livestock_import_rows_import_id_fkey!inner(status,${importSession})`)
        .eq("livestock_imports.farm_id", farmId)
        .not("livestock_imports.status", "in", '("anulada","revertida","revertido")')
        .not("animal_id", "is", null).in("result", ["NUEVO", "EXISTENTE"])
        .order("event_date", { ascending: false }).order("id").range(offset, offset + pageSize - 1).abortSignal(signal)
      if (error) throw error
      for (const row of data) {
        const raw = row.raw_data as { rawCsv?: Record<string, unknown>; sourceDate?: string } | null
        const kg = recordedWeight(raw?.rawCsv)
        const date = raw?.sourceDate || dateOf(row.event_date)
        if (row.animal_id && date && kg !== null) {
          const session = related(related(row.livestock_imports)?.livestock_work_sessions ?? null)
          const animal = related(row.animals)
          result.push({ animalId: row.animal_id, date, kg, herd: related(session?.herds ?? null),
            activity: session?.productive_activity ?? null,
            lot: session?.lot_id ? { id: session.lot_id, name: session.lot_name ?? "Lote sin nombre" } : null,
            weaning: session?.session_type === "destete" || Boolean(session?.gallagher_activity_names?.includes("Destete")),
            tagLabel: animal?.tag_number || animal?.electronic_id || null,
          })
        }
      }
      if (data.length < pageSize) return result
    }
  }

  const [registered, imported] = await Promise.all([events(), csvReadings()])
  // Prefer saved events when an animal has both an event and an original CSV reading that day.
  return [...registered, ...imported]
}
