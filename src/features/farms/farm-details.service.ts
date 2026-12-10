import { supabase } from "@/lib/supabase"

const maxPdfBytes = 20 * 1024 * 1024
const pdfName = "plano.pdf"

function client() {
  if (!supabase) throw new Error("Supabase no está configurado.")
  return supabase
}

export async function canEditFarmDetails(farmId: string) {
  const { data, error } = await client().rpc("can_manage_farm", { target_farm_id: farmId })
  if (error) throw error
  return data === true
}

export async function saveFarmLot(farmId: string, draft: { id?: string; name: string; hectares: string }) {
  const name = draft.name.trim()
  const area = draft.hectares.trim()
  const hectares = area ? Number(area.replace(",", ".")) : null
  if (!name) throw new Error("Ingresá el nombre del lote.")
  if (hectares !== null && (!/^\d+(?:[.,]\d{1,2})?$/.test(area) || hectares <= 0 || hectares >= 10_000_000_000)) {
    throw new Error("Ingresá una superficie positiva con hasta dos decimales o dejala pendiente.")
  }
  const lots = client().from("lots")
  const query = draft.id ? lots.update({ name, hectares, updated_at: new Date().toISOString() })
    .eq("id", draft.id).eq("farm_id", farmId).eq("active", true) : lots.insert({ farm_id: farmId, name, hectares })
  const { data, error } = await query.select("id,name,hectares").single()
  if (error?.code === "23505") throw new Error("Ya existe un lote con ese nombre en el establecimiento.")
  if (error) throw error
  return { id: data.id, name: data.name, hectares: data.hectares === null ? null : Number(data.hectares) }
}

export async function findFarmPlan(farmId: string) {
  const { data, error } = await client().storage.from("farm-plans").list(farmId, { search: pdfName })
  if (error) throw error
  if (!data.some(item => item.name === pdfName)) return null
  const signed = await client().storage.from("farm-plans").createSignedUrl(`${farmId}/${pdfName}`, 3600)
  if (signed.error) throw signed.error
  return signed.data.signedUrl
}

export async function uploadFarmPlan(farmId: string, file: File) {
  if (!file.name.toLowerCase().endsWith(".pdf") || await file.slice(0, 5).text() !== "%PDF-") {
    throw new Error("Elegí un archivo PDF válido.")
  }
  if (file.size > maxPdfBytes) throw new Error("El plano puede pesar hasta 20 MB.")
  const { error } = await client().storage.from("farm-plans").upload(`${farmId}/${pdfName}`, file,
    { contentType: "application/pdf", cacheControl: "0", upsert: true })
  if (error) throw error
}
