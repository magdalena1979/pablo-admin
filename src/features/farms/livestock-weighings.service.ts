import { supabase } from "@/lib/supabase"
import { recordedWeight, type Weighing } from "./livestock-weighings"

const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" })
const pageSize = 1000

function dateOf(value: string | null) {
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? localDate.format(date) : null
}

export async function loadWeighings(farmId: string, signal: AbortSignal) {
  if (!supabase) throw new Error("Supabase no está configurado.")
  const db = supabase

  async function events() {
    const result: Weighing[] = []
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db.from("animal_events").select("animal_id,event_date,event_type,metadata")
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
          result.push({ animalId: row.animal_id, date, kg })
        }
      }
      if (data.length < pageSize) return result
    }
  }

  async function csvReadings() {
    const result: Weighing[] = []
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db.from("livestock_import_rows")
        .select("animal_id,event_date,raw_data,livestock_imports!livestock_import_rows_import_id_fkey!inner(status)")
        .eq("livestock_imports.farm_id", farmId)
        .not("livestock_imports.status", "in", '("anulada","revertida","revertido")')
        .not("animal_id", "is", null).in("result", ["NUEVO", "EXISTENTE"])
        .order("event_date", { ascending: false }).order("id").range(offset, offset + pageSize - 1).abortSignal(signal)
      if (error) throw error
      for (const row of data) {
        const raw = row.raw_data as { rawCsv?: Record<string, unknown>; sourceDate?: string } | null
        const kg = recordedWeight(raw?.rawCsv)
        const date = raw?.sourceDate || dateOf(row.event_date)
        if (row.animal_id && date && kg !== null) result.push({ animalId: row.animal_id, date, kg })
      }
      if (data.length < pageSize) return result
    }
  }

  const [registered, imported] = await Promise.all([events(), csvReadings()])
  // Prefer saved events when an animal has both an event and an original CSV reading that day.
  return [...registered, ...imported]
}
