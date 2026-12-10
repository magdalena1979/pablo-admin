export interface HealthPlanAnimal {
  category: string | null
  herd: string | null
  confirmedGroup: string | null
}

export function suggestsOctoberInvernada(hasRearing: boolean, readings: readonly { date: string; weight: number }[]) {
  return hasRearing && readings.length > 0 && readings.every(({ date, weight }) =>
    /^\d{4}-10-(?:0[1-9]|[12]\d|3[01])$/.test(date) && weight > 0 && weight < 320)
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
