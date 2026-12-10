import { useEffect, useState } from "react"
import { CriaOverview } from "./CriaOverview"
import { FarmActivityHistory } from "./FarmActivityHistory"
import { AppSelect } from "@/components/ui/AppSelect"
import { withRequestTimeout } from "@/lib/request-timeout"
import { loadWeighings } from "./livestock-weighings.service"
import type { OverviewAnimal } from "@/services/livestock-registry.service"
import { formatLivestockDate } from "./livestock-date"
import { livestockActivityLabels, type LivestockActivity, type LivestockProfile } from "./livestock-profile"

import { weightGainForPeriod, type Weighing } from "./livestock-weighings"

const number = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 })
export function LivestockOverview({ farmId, renspaId, profile, rows, animalsError, onRetryAnimals, worksUrl }: {
  farmId: string
  renspaId: string
  profile: LivestockProfile
  rows: OverviewAnimal[] | null
  animalsError: string
  onRetryAnimals: () => void
  worksUrl: string
}) {
  const [chosen, setChosen] = useState<LivestockActivity | null>(null)
  const activity = chosen && profile.activities.includes(chosen) ? chosen : profile.primary
  const growth = activity === "recria" || activity === "terminacion"
  const [weighings, setWeighings] = useState<Weighing[]>([])
  const [loading, setLoading] = useState(growth)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!growth || !rows) return
    let active = true
    const controller = new AbortController()
    setLoading(true)
    setError(false)
    void withRequestTimeout(controller.signal, 15_000, signal => loadWeighings(farmId, signal))
      .then(rows => { if (active) setWeighings(rows) })
      .catch(() => { if (active) setError(true) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false; controller.abort() }
  }, [farmId, growth, rows !== null])

  const groups = new Map<string | null, OverviewAnimal[]>()
  for (const row of rows ?? []) {
    const group = groups.get(row.herdName) ?? []
    group.push(row)
    groups.set(row.herdName, group)
  }

  return <section className="livestock-overview">
    {profile.activities.length > 1 && <div className="hacienda-activity-picker"><AppSelect aria-label="Actividad ganadera" value={activity ?? ""}
        onChange={event => setChosen(profile.activities.find(item => item === event.target.value) ?? null)}>
        {profile.activities.map(item => <option key={item} value={item}>{livestockActivityLabels[item]}</option>)}
      </AppSelect></div>}
    {profile.activities.length <= 1 && <h2>{activity && livestockActivityLabels[activity]}</h2>}
    {!growth && <CriaOverview key={renspaId} farmId={farmId} renspaId={renspaId} worksUrl={worksUrl}/>}
    {rows && growth && loading && <p role="status">Cargando pesajes…</p>}
    {growth && error && <p role="alert">No se pudieron cargar los pesajes.</p>}
    {growth && (animalsError ? <div className="data-error" role="alert">
      {animalsError}<button type="button" className="secondary-button" onClick={onRetryAnimals}>Reintentar</button>
    </div> : !rows ? <p role="status">Cargando rodeos…</p> : <div className="panel data-panel livestock-group-summary"><div className="table-wrap">
      <table className="data-table" aria-label="Resumen por rodeo">
        <thead><tr><th scope="col">{growth ? "Tropa / rodeo" : "Rodeo"}</th><th scope="col">Animales registrados</th>
          <th scope="col">Último pesaje</th><th scope="col">Ganancia por animal</th>
        </tr></thead>
        <tbody>
          {[...groups].map(([name, animals]) => {
            const ids = new Set(animals.map(animal => animal.id))
            const weights = !loading && !error ? weightGainForPeriod(weighings.filter(row => ids.has(row.animalId))) : null
            const latest = weights?.series.at(-1)
            return <tr key={name === null ? "unassigned" : "herd-" + name}>
              <td className="livestock-group-name">{name ?? "Sin rodeo asignado"}</td><td data-label="Animales registrados">{animals.length}</td>
              <td data-label="Último pesaje">{latest ? <>{number.format(latest.averageWeight)} kg · {formatLivestockDate(latest.date)}<br/>
                <small>{latest.weighed} de {animals.length} pesados</small></> : "—"}</td>
              <td data-label="Ganancia por animal">{weights && weights.average !== null ? <>{number.format(weights.average)} kg<br/>
                <small>{weights.compared} de {animals.length} con dos o más pesadas</small></> : "—"}</td>
            </tr>
          })}
          {!groups.size && <tr><td colSpan={4}>Todavía no hay animales registrados para esta selección.</td></tr>}
        </tbody>
      </table>
    </div></div>)}
    {activity && <FarmActivityHistory key={`${farmId}:${activity}`} farmId={farmId} activity={activity}/>}
  </section>
}
