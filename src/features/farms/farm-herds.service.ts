import { supabase } from "@/lib/supabase"
import type { LivestockActivity } from "./livestock-profile"

export type HerdLocation = { herdId: string | null; lotId: string | null; activity?: LivestockActivity }
export type HerdChoice = { id: string; farm_id: string; name: string; lot_id: string | null }
export type LotChoice = { id: string; farm_id: string; name: string; active: boolean }

export async function listHerdLocations(farmIds: string[], signal: AbortSignal) {
  if (!supabase) throw new Error("Supabase no está configurado.")
  const [herds, lots] = await Promise.all([
    supabase.from("herds").select("id,farm_id,name,lot_id").in("farm_id", farmIds)
      .eq("active", true).order("name").abortSignal(signal),
    supabase.from("lots").select("id,farm_id,name,active").in("farm_id", farmIds)
      .order("name").abortSignal(signal),
  ])
  if (herds.error) throw herds.error
  if (lots.error) throw lots.error
  return { herds: herds.data as HerdChoice[], lots: lots.data as LotChoice[] }
}
