const establishmentTabs = ["inicio", "hacienda", "sanidad", "trabajos", "caravanas", "datos", "importar"] as const

export function establishmentTab(params: URLSearchParams) {
  const tab = params.get("tab")
  if (tab === "animales" || (tab === "hacienda" && params.get("vista") === "animales")) return "inicio"
  return establishmentTabs.find(value => value === tab) ?? "inicio"
}

type FarmLocation = { name: string; locality?: string | null }

/** The pilot is linked by UUID in Supabase. This controls visibility of the pilot lot list. */
export function isLaArmonia(farm?: FarmLocation) {
  if (!farm) return false
  const name = farm.name.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
  return ["la armonia", "estancia la armonia"].includes(name) &&
    (!farm.locality?.trim() || farm.locality.toLowerCase().includes("olavarr"))
}
