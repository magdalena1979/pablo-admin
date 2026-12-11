import { recordedWeight } from "@/features/farms/livestock-weighings"
import type { HealthPlanAnimal } from "@/features/farms/health-plan-animal-groups"
import { supabase } from "@/lib/supabase"
import { clientsService } from "@/services/clients.service"
import { parseCsvFile } from "@/features/livestock/import-engine/parser"
import { csvReadings, matchReadings, type CsvReading, type KnownAnimal, type RegisteredTag, type MatchedReading } from "@/features/livestock/drive-matching"
import { findConfirmedCsvs, type CsvConfirmationResult } from "./gallagher-csv-confirm.service"

import { csvDestinationBlocker, type CsvDestination, type CsvSessionType, type CsvHealthLink, type CsvActivity } from "@/features/livestock/csv-confirmation"

export interface CsvFileInfo { id: string; name: string; size: number }
export interface CsvFileReview { destination?: CsvDestination; sessionType?: CsvSessionType; activities?: CsvActivity[]; sessionLocations?: Record<string, import("@/features/farms/farm-herds.service").HerdLocation>; herdMatches?: Record<string, string[]>; confirmedGroups?: Record<string, string>; knownGroups?: Record<string, HealthPlanAnimal>; healthLinks?: Record<string, CsvHealthLink[]>; file: CsvFileInfo; hash: string; headers: string[]; rawRows: Record<string,string>[]; rows: MatchedReading[]; error: string; empty: boolean; confirmation?:CsvConfirmationResult }
const one = <T,>(value: T | T[] | null): T | null => Array.isArray(value) ? value[0] ?? null : value
const chunks = <T,>(values: T[], size: number): T[][] => Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, (index + 1) * size))

export async function reviewGallagherCsv(files: File[], signal: AbortSignal, progress: (text: string) => void, destination?: CsvDestination): Promise<CsvFileReview[]> {
  if (!supabase) throw new Error("Supabase no está configurado.")
  if (!files.length) throw new Error("Seleccioná al menos un archivo CSV.")
  if (files.length > 500) throw new Error("Podés revisar hasta 500 CSV a la vez.")
  if (files.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) throw new Error("Los archivos seleccionados superan los 20 MB por revisión.")
  const clients = await clientsService.list()
  const pending: Array<{ file: CsvFileInfo; hash: string; headers: string[]; rawRows: Record<string,string>[]; readings: CsvReading[]; error: string; empty: boolean }> = []
  for (const [index, csv] of files.entries()) {
    signal.throwIfAborted()
    const file = { id: crypto.randomUUID(), name: csv.name, size: csv.size }
    progress(`Leyendo ${index + 1} de ${files.length}: ${csv.name}`)
    try {
      if (!/\.csv$/i.test(csv.name)) throw new Error("Seleccioná un archivo con extensión .csv.")
      if (csv.size > 2 * 1024 * 1024) throw new Error("El CSV supera el límite de 2 MB por archivo.")
      const parsed = await parseCsvFile(csv)
      pending.push({ file, hash: parsed.hash, headers: parsed.headers, rawRows: parsed.rows, readings: csvReadings(parsed.headers, parsed.rows), error: "", empty: false })
    } catch (cause) {
      signal.throwIfAborted()
      const message = cause instanceof Error ? cause.message : "No pudimos leer el archivo."
      const empty = message === "El CSV no contiene filas de datos."
      pending.push({ file, hash: "", headers: [], rawRows: [], readings: [], error: empty ? "" : message, empty })
    }
  }
  progress("Buscando las caravanas registradas y sus clientes…")
  const registrations = new Map(clients.flatMap(client => client.farms.flatMap(farm => farm.renspas.map(renspa => [renspa.id, {
    client: client.legalName, clientId: client.id, farm: farm.name, farmId: farm.id, renspa: renspa.number, renspaId: renspa.id,
    hasRearing: farm.livestockProfile.activities.includes("recria"),
    activities: farm.livestockProfile.activities,
  }] as const))))
  const eids = [...new Set(pending.flatMap(file => file.readings.map(row => row.eid)).filter(eid => /^\d{15}$/.test(eid)))]
  const stock: RegisteredTag[] = []
  const rangeHerds = new Map<string, string>()
  for (const ids of chunks(eids, 200)) {
    const { data, error } = await supabase.from("ear_tags").select("electronic_id,status,ear_tag_ranges(target_sex,herd_id,ear_tag_receipts(renspa_id))").in("electronic_id", ids).abortSignal(signal)
    if (error) throw error
    for (const row of data ?? []) {
      const range = one(row.ear_tag_ranges), receipt = one(range?.ear_tag_receipts ?? null)
      const related = receipt ? registrations.get(receipt.renspa_id) : undefined
      if (range?.herd_id && related) rangeHerds.set(row.electronic_id, range.herd_id)
      stock.push({ eid: row.electronic_id, status: row.status, sex: range?.target_sex ?? "", client: "", farm: "", farmId: "", renspa: "", renspaId: "", ...related })
    }
  }
  const animals = new Map<string, KnownAnimal>()
  const animalHerds = new Map<string, string>()
  const knownGroups: Record<string, HealthPlanAnimal> = {}
  const visualTags = [...new Set(pending.flatMap(file => file.readings.map(row => row.tag)).filter(Boolean))]
  for (const [field, values] of [["electronic_id", eids], ["tag_number", visualTags]] as const) {
    for (const ids of chunks(values, 200)) {
      let offset = 0, more = true
      while (more) {
        const { data, error } = await supabase.from("animals").select("id,electronic_id,farm_id,herd_id,tag_number,sex,active,status,health_plan_group,livestock_categories(name),herds(name)").in(field, ids).order("id").range(offset, offset + 999).abortSignal(signal)
        if (error) throw error
        for (const row of data ?? []) {
          animals.set(row.id, { electronicId: row.electronic_id ?? "", farmId: row.farm_id, tag: row.tag_number, sex: row.sex, active: row.active, status: row.status })
          if (row.herd_id && row.electronic_id) animalHerds.set(`${row.farm_id}:${row.electronic_id}`, row.herd_id)
          knownGroups[`${row.farm_id}:${row.electronic_id}`] = {
            category: one(row.livestock_categories)?.name ?? null,
            herd: one(row.herds)?.name ?? null,
            confirmedGroup: row.health_plan_group,
          }
        }
        more = (data?.length ?? 0) === 1000; offset += 1000
      }
    }
  }
  progress("Verificando archivos ya vinculados…")
  const confirmed=await findConfirmedCsvs(pending.map(file=>file.hash))
  signal.throwIfAborted()
  const knownAnimals = [...animals.values()]
  return pending.map(file => {
    const rows = matchReadings(file.readings, stock, knownAnimals)
    const destinationError = csvDestinationBlocker(rows, destination)
    const matches = new Map<string, Set<string>>()
    for (const row of rows) {
      if (row.result !== "coincidencia" || !row.registration?.farmId) continue
      const farmId = row.registration.farmId
      const candidates = matches.get(farmId) ?? new Set<string>()
      const currentHerd = animalHerds.get(`${farmId}:${row.eid}`)
      const rangeHerd = rangeHerds.get(row.eid)
      if (currentHerd) candidates.add(currentHerd)
      if (rangeHerd) candidates.add(rangeHerd)
      matches.set(farmId, candidates)
    }
    return { destination, file: file.file, hash: file.hash, headers: file.headers, rawRows: file.rawRows,
      error: file.error || destinationError, empty: file.empty,
      confirmation: destinationError ? undefined : confirmed[file.hash], rows, knownGroups,
      herdMatches: Object.fromEntries([...matches].map(([farmId, herds]) => [farmId, [...herds]])) }
  })
}

export function csvWeightPreview(file: CsvFileReview) {
  return file.rows.flatMap(row => {
    const weight = recordedWeight(file.rawRows[row.row - 2])
    return weight === null ? [] : [{ row, weight }]
  })
}

export function defaultCsvActivities(file: CsvFileReview): CsvActivity[] {
  return csvWeightPreview(file).length ? [{ code: "pesaje", name: "Pesaje" }] : []
}
