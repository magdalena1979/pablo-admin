import { supabase } from "@/lib/supabase"
import type { AnimalRow } from "./livestock-registry.service"

export interface PendingAnimalReading {
  confirmation_id: string
  row_number: number
  filename: string
  source_date: string
  electronic_id: string | null
  visual_tag: string | null
}

export async function saveAnimalIdentifiers(animal: AnimalRow, visual: string, eid: string) {
  if (!supabase) throw new Error("Supabase no está configurado.")
  const { error } = await supabase.rpc("update_animal_identifiers", {
    p_animal_id: animal.id, p_visual: visual, p_eid: eid,
    p_previous_visual: animal.tagNumber, p_previous_eid: animal.electronicId,
  })
  if (error) throw new Error(error.message)
}

export async function listAnimalPendingReadings(animalId: string): Promise<PendingAnimalReading[]> {
  if (!supabase) throw new Error("Supabase no está configurado.")
  const { data, error } = await supabase.rpc("list_animal_pending_readings", { p_animal_id: animalId })
  if (error) throw new Error(error.message)
  return data ?? []
}

export async function linkAnimalPendingReading(animalId: string, reading: PendingAnimalReading) {
  if (!supabase) throw new Error("Supabase no está configurado.")
  const { error } = await supabase.rpc("link_animal_pending_reading", {
    p_animal_id: animalId, p_confirmation_id: reading.confirmation_id, p_row_number: reading.row_number,
  })
  if (error) throw new Error(error.message)
}
