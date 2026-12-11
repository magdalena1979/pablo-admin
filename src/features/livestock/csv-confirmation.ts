import type { CsvFileReview } from "../../services/gallagher-csv-preview.service"
import type { CsvConfirmationResult } from "../../services/gallagher-csv-confirm.service"

export const csvSessionTypes = {
  otro: "Otro",
  tacto: "Tacto",
  raspaje_toros: "Raspaje de toros",
  sanidad: "Sanidad",
  tacto_sanidad: "Tacto y sanidad",
} as const

export type CsvSessionType = keyof typeof csvSessionTypes
export interface CsvActivity { code: string; name: string }

export function knownCsvDestination(files: CsvFileReview[]) {
  const rows = files.flatMap(file => file.rows)
  const owner = rows[0]?.registration
  if (!owner?.clientId || !owner.farmId || !owner.renspaId || files.some(file => file.error) ||
    rows.some(row => row.result !== "coincidencia" || row.registration?.clientId !== owner.clientId ||
      row.registration?.farmId !== owner.farmId || row.registration?.renspaId !== owner.renspaId)) return null
  return {
    target: { clientId: owner.clientId, farmId: owner.farmId, renspaId: owner.renspaId },
    label: [owner.client, owner.farm, `RENSPA ${owner.renspa}`].join(" · "),
  }
}

export function csvOnlyMales(review: CsvFileReview) {
  return review.rows.length > 0 && review.rows.every(row => (row.registration?.sex || row.sex) === "macho")
}

export function csvHealthFarms(review: CsvFileReview) {
  return [...new Set(review.rows.flatMap(row => row.registration?.farmId ? [row.registration.farmId] : []))]
}

export function isCsvSessionType(value: string): value is CsvSessionType {
  return Object.hasOwn(csvSessionTypes, value)
}

export function suggestedCsvSessionType(filename: string): CsvSessionType {
  const tacto = /(?:^|[^\p{L}])tacto(?:$|[^\p{L}])/iu.test(filename)
  const raspaje = /(?:^|[^\p{L}])raspaje(?:$|[^\p{L}])/iu.test(filename)
  if (tacto && raspaje) return "otro"
  if (raspaje) return "raspaje_toros"
  return tacto ? "tacto" : "otro"
}

export function gallagherSessionTitle(title: string, currentType: string, activityNames?: string[]) {
  const type = currentType?.toLowerCase()
  if (!activityNames?.length && !isCsvSessionType(type)) return title
  const original = title.replace(/^(?:otro|tacto(?: y sanidad)?|sanidad|raspaje de toros)\s*·\s*/i, "")
  return `${activityNames?.length ? activityNames.join(" + ") : csvSessionTypes[type as CsvSessionType]} · ${original}`
}

export interface CsvHealthLink {
  itemId: string
  allAnimals: boolean
}

export function usesHealthPlan(type?: CsvSessionType) {
  return type === "sanidad" || type === "tacto_sanidad"
}

export interface CsvDestination {
  clientId?: string
  farmId?: string
  renspaId?: string
}

export function csvDestinationBlocker(rows: CsvFileReview["rows"], destination?: CsvDestination) {
  if (!destination) return ""
  const outside = rows.find(({ registration }) => registration && (
    (destination.clientId && registration.clientId && registration.clientId !== destination.clientId)
    || (destination.farmId && registration.farmId && registration.farmId !== destination.farmId)
    || (destination.renspaId && registration.renspaId && registration.renspaId !== destination.renspaId)
  ))
  return outside ? `El EID ${outside.eid} pertenece a otro destino. Revisá el archivo desde su establecimiento o desde la administración general.` : ""
}

export function eligibleCsvBatch(files:CsvFileReview[],confirmed:Record<string,CsvConfirmationResult>,errors:Record<string,string>={}){
  const seen=new Set<string>()
  return files.filter(file=>{
    if(confirmed[file.hash]||file.confirmation||errors[file.file.id]||csvConfirmationBlocker(file)||seen.has(file.hash))return false
    seen.add(file.hash);return true
  })
}

export function csvConfirmationBlocker(review: CsvFileReview): string {
  if (review.error) return review.error
  if (review.empty || !review.rows.length) return "El CSV no contiene registros para vincular."
  if (review.rows.length > 10000) return "Podés confirmar hasta 10000 lecturas por archivo."
  if (review.rows.some(row => row.result === "conflicto" || row.result === "error")) return "Resolvé los conflictos y errores antes de confirmar este archivo."
  if (!/^[a-f0-9]{64}$/.test(review.hash)) return "Falta el hash del archivo. Volvé a seleccionarlo."
  if (review.rows.some(row => row.result === "coincidencia" && (!row.registration?.clientId || !row.registration?.farmId || !row.registration?.renspaId))) return "No se pudo validar la pertenencia. Volvé a revisar el CSV."
  if (review.rows.some(({ registration }) => {
    if (!registration?.activities || registration.activities.length < 2) return false
    const activity = review.sessionLocations?.[registration.farmId]?.activity
    return !activity || !registration.activities.includes(activity)
  })) return "Elegí la actividad productiva de la jornada para cada establecimiento mixto."
  if (review.rows.some(row => !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !validDate(row.date) || (row.time && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(row.time)))) return "Hay fechas u horas inválidas. Se espera fecha AAAA-MM-DD y hora HH:MM[:SS]."
  if (csvOnlyMales(review) && review.activities?.some(activity => activity.code === "tacto"))
    return "Tacto no corresponde a un archivo de machos."
  if (review.activities?.some(activity => activity.code === "sanidad")) {
    const farms = csvHealthFarms(review)
    if (!farms.length || farms.some(farm => !review.healthLinks?.[farm]?.length))
      return "Para guardar Sanidad, vinculá un trabajo del plan por cada establecimiento."
  }
  if (review.activities?.some(activity => !activity.name.trim()))
    return "Escribí el nombre de la nueva actividad."
  return ""
}
function validDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value
}
export function csvConfirmationPayload(review: CsvFileReview) {
  const blocker = csvConfirmationBlocker(review)
  if (blocker) throw new Error(blocker)
  return { p_filename: review.file.name, p_file_hash: review.hash, p_headers: review.headers,
    p_session_type: review.sessionType ?? "otro",
    p_rows: review.rows.map(row => {
      const rawCsv = review.rawRows[row.row - 2]
      if (!rawCsv) throw new Error("Faltan datos originales de una fila. Volvé a seleccionar el CSV.")
      const noteHeader = review.headers.find(header => ["notas","notes","observaciones"].includes(header.toLocaleLowerCase("es-AR").trim()))
      return { row: row.row, eid: row.eid, tag: row.tag, date: row.date, time: row.time, sex: row.sex,
        notes: noteHeader ? rawCsv[noteHeader] ?? "" : "", rawCsv,
        ...(row.result === "sin_alta" ? { reviewPending: true, destination: review.destination ?? {} } : {
          expectedClientId: row.registration!.clientId!, expectedFarmId: row.registration!.farmId,
          expectedRenspaId: row.registration!.renspaId, expectedSex: row.registration!.sex,
        }) }
    }) }
}
