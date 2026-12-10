export interface HealthPlanAnimal {
  category: string | null
  herd: string | null
  confirmedGroup: string | null
}

export function healthPlanAnimalGroup(animal: HealthPlanAnimal, availableGroups: ReadonlySet<string>) {
  const category = animal.category?.trim().toLowerCase()
  if (animal.herd && availableGroups.has(animal.herd)) return animal.herd
  if (category === "toro") return "Toros"
  if (category === "vaca") return "Vacas"
  return animal.confirmedGroup
}

export function healthPlanGroupMatchesSex(group: string, sex?: string) {
  if (sex === "hembra") return group !== "Toros"
  if (sex === "macho") return !["Vacas", "Vacas paridas de otoño", "Vaquillonas de primer servicio de otoño"].includes(group)
  return true
}
