export interface Weighing { animalId: string; date: string; kg: number }

const millisecondsPerDay = 86_400_000

export function recordedWeight(raw: Record<string, unknown> | undefined) {
  const entry = Object.entries(raw ?? {}).find(([name]) =>
    ["peso vivo (kg)", "live weight (kg)"].includes(name.trim().toLowerCase()))
  const value = entry?.[1]
  if (typeof value !== "number" && typeof value !== "string") return null
  const text = String(value).trim()
  if (!/^\d+(?:[.,]\d+)?$/.test(text)) return null
  const kg = Number(text.replace(",", "."))
  return Number.isFinite(kg) && kg > 0 ? kg : null
}

export function weightGainForPeriod(weighings: Weighing[], from?: string, to?: string) {
  const byDay = new Map<string, Map<string, number>>()
  for (const { animalId, date, kg } of weighings) {
    if ((from && date < from) || (to && date > to)) continue
    const weights = byDay.get(date) ?? new Map<string, number>()
    if (!weights.has(animalId)) weights.set(animalId, kg)
    byDay.set(date, weights)
  }
  const previous = new Map<string, number>()
  const first = new Map<string, { date: string; day: number; kg: number }>()
  const individual = new Map<string, { animalId: string; start: string; end: string; firstKg: number; lastKg: number; days: number; difference: number; gdp: number }>()
  const comparedAnimals = new Set<string>()
  let total = 0
  const series = [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, weights]) => {
    const day = Date.parse(date) / millisecondsPerDay
    for (const [animalId, kg] of weights) {
      const prior = previous.get(animalId)
      if (prior !== undefined) {
        total += kg - prior
        comparedAnimals.add(animalId)
      }
      previous.set(animalId, kg)
      const initial = first.get(animalId)
      if (!initial) {
        first.set(animalId, { date, day, kg })
      } else if (day > initial.day) {
        const days = day - initial.day
        const difference = kg - initial.kg
        individual.set(animalId, { animalId, start: initial.date, end: date, firstKg: initial.kg, lastKg: kg, days, difference, gdp: difference / days })
      }
    }
    const individualWeights = [...weights.values()]
    const weightSum = individualWeights.reduce((sum, kg) => sum + kg, 0)
    return { date, total, compared: comparedAnimals.size, weighed: weights.size, averageWeight: weightSum / weights.size, individualWeights }
  })
  const compared = comparedAnimals.size
  const comparisons = [...individual.values()]
  return { total, compared, average: compared ? total / compared : null,
    dailyAverage: comparisons.length ? comparisons.reduce((sum, row) => sum + row.gdp, 0) / comparisons.length : null,
    comparisons, series }
}

export function summarizeWeighings(ids: ReadonlySet<string>, weighings: Weighing[]) {
  const byDay = new Map<string, Map<string, number>>()
  for (const { animalId, date, kg } of weighings) {
    if (!ids.has(animalId)) continue
    const weights = byDay.get(date) ?? new Map<string, number>()
    if (!weights.has(animalId)) weights.set(animalId, kg)
    byDay.set(date, weights)
  }
  const [latest, previous] = [...byDay].sort(([a], [b]) => b.localeCompare(a))
  if (!latest) return null
  const [date, weights] = latest
  const average = [...weights.values()].reduce((sum, kg) => sum + kg, 0) / weights.size
  let paired = 0
  let gain = 0
  if (previous) {
    const [previousDate, previousWeights] = previous
    const days = (Date.parse(date) - Date.parse(previousDate)) / millisecondsPerDay
    for (const [animalId, kg] of weights) {
      const initial = previousWeights.get(animalId)
      if (initial === undefined) continue
      paired++
      gain += (kg - initial) / days
    }
  }
  return { date, previousDate: previous?.[0] ?? null, average, weighed: weights.size, paired, gain: paired ? gain / paired : null }
}
