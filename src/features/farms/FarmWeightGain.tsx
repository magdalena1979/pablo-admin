import { useEffect, useState } from "react"
import { Download } from "lucide-react"
import { WeightHistoryChart } from "./WeightHistoryChart"
import { AppSelect } from "@/components/ui/AppSelect"
import { withRequestTimeout } from "@/lib/request-timeout"
import { formatLivestockDate } from "./livestock-date"
import { weightGainForPeriod } from "./livestock-weighings"
import { loadWeighings, type FarmWeighing } from "./livestock-weighings.service"
import "./farm-weight-gain.css"

const kg = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 })
const dailyKg = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 3 })

export function FarmWeightGain({ farmId, farmName, clientName }: { farmId: string; farmName: string; clientName: string }) {
  const [weighings, setWeighings] = useState<FarmWeighing[]>()
  const [herdId, setHerdId] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [error, setError] = useState(false)
  const [attempt, retry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void withRequestTimeout(controller.signal, 20_000, signal => loadWeighings(farmId, signal))
      .then(rows => { if (!controller.signal.aborted) setWeighings(rows) })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [farmId, attempt])

  const herds = [...new Map(weighings?.flatMap(row => row.herd ? [[row.herd.id, row.herd.name] as const] : []))]
    .sort(([, a], [, b]) => a.localeCompare(b, "es-AR"))
  const selectedHerdName = herdId === "unassigned" ? "Jornadas sin rodeo" : herds.find(([id]) => id === herdId)?.[1]
  const visibleWeighings = weighings?.filter(row => !herdId || (row.herd?.id ?? "unassigned") === herdId)
  const invalidPeriod = Boolean(from && to && from > to)
  const gain = visibleWeighings && !invalidPeriod ? weightGainForPeriod(visibleWeighings, from, to) : null
  const latest = gain?.series.at(-1)
  const start = from || gain?.series[0]?.date
  const end = to || latest?.date

  return <section className="panel data-panel farm-weight-gain" aria-labelledby="farm-weight-gain-title">
    <div className="establishment-details-header farm-weight-gain-header">
      <div>
        <h2 id="farm-weight-gain-title">Ganancia en kilos</h2>
        {latest && <p>{start === end ? formatLivestockDate(end) : `${formatLivestockDate(start)} al ${formatLivestockDate(end)}`}</p>}
      </div>
      {latest && <button className="secondary-button farm-weight-gain-control" type="button" aria-label="Exportar PDF" onClick={() => window.print()}>
        <Download size={17} aria-hidden="true"/>PDF
      </button>}
    </div>
    <p className="farm-weight-gain-print-name">{farmName} · {clientName}{selectedHerdName && ` · ${selectedHerdName}`}</p>
    {!!weighings?.length && <div className="farm-weight-gain-filters farm-weight-gain-control" role="group" aria-label="Filtros de pesadas">
      <label className="form-field">
        Rodeo de la jornada
        <AppSelect value={herdId} onChange={event => setHerdId(event.target.value)}>
          <option value="">Todos los pesajes</option>
          {herds.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          {weighings.some(row => !row.herd) && <option value="unassigned">Jornadas sin rodeo</option>}
        </AppSelect>
      </label>
      <div className="farm-weight-gain-dates">
        <label className="form-field">Desde
          <input type="date" value={from} max={to || undefined} aria-invalid={invalidPeriod}
            onChange={event => setFrom(event.target.value)}/>
        </label>
        <label className="form-field">Hasta
          <input type="date" value={to} min={from || undefined} aria-invalid={invalidPeriod}
            onChange={event => setTo(event.target.value)}/>
        </label>
      </div>
      {(from || to || herdId) && <button type="button" className="text-button"
        onClick={() => { setFrom(""); setTo(""); setHerdId("") }}>Limpiar filtros</button>}
    </div>}
    {error ? <p role="alert">No pudimos consultar los pesajes.{" "}
      <button type="button" className="text-button" onClick={() => { setError(false); retry(value => value + 1) }}>Reintentar</button>
    </p> : !weighings ? <p role="status">Cargando pesajes…</p>
      : invalidPeriod ? <p role="alert">La fecha desde debe ser anterior o igual a la fecha hasta.</p>
      : !latest || !gain ? <p role="status">{weighings.length ? "No hay pesadas para los filtros elegidos." : "Todavía no hay pesajes vinculados en el establecimiento."}</p> : <>
            <dl className="farm-weight-gain-values">
              {gain.average !== null ? <>
                <div><dt>Ganancia neta</dt><dd>{kg.format(gain.total)} kg</dd></div>
                <div><dt>Ganancia por animal</dt><dd>{kg.format(gain.average)} kg</dd></div>
              </> : <>
                <div><dt>Peso promedio</dt><dd>{kg.format(latest.averageWeight)} kg</dd></div>
                <div><dt>Animales pesados</dt><dd>{latest.weighed}</dd></div>
              </>}
              <div><dt>Ganancia diaria por animal (GDP)</dt>
                <dd>{gain.dailyAverage === null ? "Sin datos" : `${dailyKg.format(gain.dailyAverage)} kg/día`}</dd>
              </div>
            </dl>
            {gain.compared > 0 && <p className="farm-weight-gain-coverage">
              <span><strong>{latest.weighed}</strong> en la última pesada</span>
              <span><strong>{gain.compared}</strong> pesados en al menos dos fechas</span>
            </p>}
            <WeightHistoryChart series={gain.series}/>
            <p className="farm-weight-gain-note">{gain.dailyAverage === null
              ? "La GDP requiere pesar al mismo animal en dos fechas distintas."
              : "La GDP promedia la ganancia diaria de cada animal entre su primera y última pesada del período."}</p>
    </>}
  </section>
}
