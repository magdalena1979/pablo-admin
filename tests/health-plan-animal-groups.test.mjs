import test from "node:test"
import assert from "node:assert/strict"
import { healthPlanAnimalGroup, healthPlanGroupMatchesSex } from "../src/features/farms/health-plan-animal-groups.ts"

const groups = new Set(["Toros", "Vacas", "Vacas paridas de otoño", "Invernada"])
const unclassified = { category: null, herd: null, confirmedGroup: null }

test("activates Toros and Vacas from confirmed categories without assuming a production stage", () => {
  assert.equal(healthPlanAnimalGroup({ ...unclassified, category: "Toro" }, groups), "Toros")
  assert.equal(healthPlanAnimalGroup({ ...unclassified, category: "Vaca" }, groups), "Vacas")
  assert.equal(healthPlanAnimalGroup({ ...unclassified, category: "Ternero" }, groups), null)
  assert.equal(healthPlanAnimalGroup({ ...unclassified, category: "Macho" }, groups), null)
})

test("uses a recorded plan group or an exact matching herd", () => {
  assert.equal(healthPlanAnimalGroup({ ...unclassified, confirmedGroup: "Invernada" }, groups), "Invernada")
  assert.equal(healthPlanAnimalGroup({ ...unclassified, category: "Vaca", herd: "Vacas paridas de otoño" }, groups), "Vacas paridas de otoño")
  assert.equal(healthPlanAnimalGroup({ ...unclassified, herd: "Lote oeste" }, groups), null)
})

test("sex excludes incompatible options while leaving several compatible groups", () => {
  assert.equal(healthPlanGroupMatchesSex("Toros", "hembra"), false)
  assert.equal(healthPlanGroupMatchesSex("Vacas", "macho"), false)
  assert.equal(healthPlanGroupMatchesSex("Toros", "macho"), true)
  assert.equal(healthPlanGroupMatchesSex("Invernada", "macho"), true)
})
