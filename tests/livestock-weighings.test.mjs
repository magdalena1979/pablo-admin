import test from "node:test"
import assert from "node:assert/strict"
import { recordedWeight, summarizeWeighings, weightGainForPeriod } from "../src/features/farms/livestock-weighings.ts"

test("compares the same animals on the two latest days and reports sample coverage", () => {
  const summary = summarizeWeighings(new Set(["a", "b", "c"]), [
    { animalId: "a", date: "2026-06-11", kg: 210 },
    { animalId: "a", date: "2026-06-11", kg: 205 },
    { animalId: "b", date: "2026-06-11", kg: 250 },
    { animalId: "a", date: "2026-06-01", kg: 200 },
    { animalId: "c", date: "2026-06-01", kg: 180 },
    { animalId: "b", date: "2026-05-01", kg: 160 },
    { animalId: "another-herd", date: "2026-07-01", kg: 300 },
  ])
  assert.deepEqual(summary, {
    date: "2026-06-11", previousDate: "2026-06-01", average: 230, weighed: 2, paired: 1, gain: 1,
  })
})

test("does not infer daily gain when there is no comparable previous weight", () => {
  const summary = summarizeWeighings(new Set(["a", "b"]), [
    { animalId: "a", date: "2026-06-11", kg: 210 },
    { animalId: "b", date: "2026-06-01", kg: 180 },
  ])
  assert.equal(summary?.gain, null)
  assert.equal(summary?.paired, 0)
  assert.equal(summarizeWeighings(new Set(), []), null)
})

test("counts gains and losses across staggered weighings and excludes unmatched animals", () => {
  const rows = [
    { animalId: "a", date: "2026-10-13", kg: 200 },
    { animalId: "a", date: "2026-10-13", kg: 100 },
    { animalId: "a", date: "2026-11-26", kg: 216 },
    { animalId: "b", date: "2026-10-14", kg: 300 },
    { animalId: "b", date: "2026-11-26", kg: 296 },
    { animalId: "c", date: "2026-11-26", kg: 290 },
    { animalId: "a", date: "2026-12-01", kg: 500 },
  ]
  const { series, comparisons, ...total } = weightGainForPeriod(rows, "2026-10-13", "2026-11-26")
  assert.deepEqual(total, { total: 12, compared: 2, average: 6, dailyAverage: (16 / 44 - 4 / 43) / 2 })
  assert.deepEqual(comparisons.map(({ animalId, difference, days }) => [animalId, difference, days]), [
    ["a", 16, 44], ["b", -4, 43],
  ])
  assert.deepEqual(series, [
    { date: "2026-10-13", total: 0, compared: 0, weighed: 1, averageWeight: 200, individualWeights: [200] },
    { date: "2026-10-14", total: 0, compared: 0, weighed: 1, averageWeight: 300, individualWeights: [300] },
    { date: "2026-11-26", total: 12, compared: 2, weighed: 3, averageWeight: 802 / 3, individualWeights: [216, 296, 290] },
  ])
  const later = weightGainForPeriod(rows, "2026-10-14", "2026-11-26")
  assert.equal(later.total, -4)
  assert.equal(later.compared, 1)
  assert.equal(later.average, -4)
  assert.equal(later.dailyAverage, -4 / 43)
  const sameDay = weightGainForPeriod(rows, "2026-10-13", "2026-10-13")
  assert.equal(sameDay.dailyAverage, null)
  assert.equal(sameDay.series[0].weighed, 1)
  assert.equal(weightGainForPeriod(rows, "2026-11-01", "2026-11-24").dailyAverage, null)
})

test("reads Gallagher live weights without substituting the daily gain column", () => {
  assert.equal(recordedWeight({ "Peso vivo (kg)": "284,5" }), 284.5)
  assert.equal(recordedWeight({ "Live Weight (kg)": "284.5" }), 284.5)
  assert.equal(recordedWeight({ "Ganancia diaria promedio (kg/d)": "0,55" }), null)
  assert.equal(recordedWeight({ "Peso vivo (kg)": "-2" }), null)
})
