import { useEffect, useState } from "react"
import { Download } from "lucide-react"
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { withRequestTimeout } from "@/lib/request-timeout"
import { formatLivestockDate } from "./livestock-date"
import { weightGainForPeriod, type Weighing } from "./livestock-weighings"
import { loadWeighings } from "./livestock-weighings.service"
import "./farm-weight-gain.css"

const kg = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 })
const shortDate = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", timeZone: "UTC" })

function weightDistribution(weighings: Weighing[], date: string) {
  const animals = new Set<string>()
  const ranges = new Map<number, number>()
  const interval = 50
  for (const weighing of weighings) {
    if (weighing.date !== date || animals.has(weighing.animalId)) continue
    animals.add(weighing.animalId)
    const band = Math.floor(weighing.kg / interval) * interval
    ranges.set(band, (ranges.get(band) ?? 0) + 1)
  }
  return [...ranges].sort(([a], [b]) => a - b).map(([start, count]) => ({
    range: `${start} a <${start + interval}`, animals: count,
  }))
}

export function FarmWeightGain({ farmId, farmName, clientName }: { farmId: string; farmName: string; clientName: string }) {
  const [weighings, setWeighings] = useState<Weighing[]>()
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

  const dates = [...new Set(weighings?.map(row => row.date))].sort()
  const start = from || dates[0] || ""
  const end = to || dates[dates.length - 1] || ""
  const validPeriod = Boolean(start && end && start <= end)
  const gain = validPeriod && weighings ? weightGainForPeriod(weighings, start, end) : null
  const latest = gain?.series.at(-1)

  return <section className="panel data-panel farm-weight-gain" aria-labelledby="farm-weight-gain-title">
    <div className="establishment-details-header">
      <h2 id="farm-weight-gain-title">Ganancia en kilos</h2>
      {latest && <button className="secondary-button farm-weight-gain-control" type="button" onClick={() => window.print()}>
        <Download size={17} aria-hidden="true"/>Exportar PDF
      </button>}
    </div>
    <p className="farm-weight-gain-print-name">{farmName} · {clientName}</p>
    {error ? <p role="alert">No pudimos consultar los pesajes.{" "}
      <button type="button" className="text-button" onClick={() => { setError(false); retry(value => value + 1) }}>Reintentar</button>
    </p> : !weighings ? <p role="status">Cargando pesajes…</p> : !dates.length ? <p>Todavía no hay pesajes vinculados en el establecimiento.</p> : <>
      <div className="farm-weight-gain-dates farm-weight-gain-control">
        <label className="form-field">Desde<input type="date" value={start} max={end} onChange={event => setFrom(event.target.value)}/></label>
        <label className="form-field">Hasta<input type="date" value={end} min={start} onChange={event => setTo(event.target.value)}/></label>
      </div>
      {!validPeriod ? <p role="alert">La fecha inicial debe ser anterior o igual a la fecha final.</p>
        : !latest || !gain ? <p>No hay pesajes en este período.</p> : <>
            <p className="farm-weight-gain-print-name">{formatLivestockDate(start)} al {formatLivestockDate(end)}</p>
            <dl className="farm-weight-gain-values">
              <div><dt>Último peso promedio</dt><dd>{kg.format(latest.averageWeight)} kg</dd></div>
              <div><dt>Animales pesados el {formatLivestockDate(latest.date)}</dt><dd>{latest.weighed}</dd></div>
              <div><dt>Ganancia neta del grupo</dt><dd>{gain.compared ? `${kg.format(gain.total)} kg` : "Pendiente"}</dd></div>
              <div><dt>Ganancia promedio por animal</dt><dd>{gain.average === null ? "Pendiente" : `${kg.format(gain.average)} kg`}</dd></div>
            </dl>
            {gain.compared > 0 ? <><figure className="farm-weight-gain-chart">
              <figcaption>Ganancia neta acumulada (kg)</figcaption>
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={gain.series.map(point => ({ ...point, time: Date.parse(point.date) }))}
                  margin={{ top: 10, right: 16, bottom: 0, left: 4 }}>
                  <CartesianGrid vertical={false} stroke="var(--ui-border)"/>
                  <XAxis type="number" dataKey="time" scale="time" domain={["dataMin", "dataMax"]}
                    ticks={gain.series.length <= 8 ? gain.series.map(point => Date.parse(point.date)) : undefined}
                    minTickGap={24} tickMargin={8} tick={{ fontSize: 12, fill: "var(--ui-text-secondary)" }}
                    tickFormatter={value => shortDate.format(Number(value))}/>
                  <YAxis width={56} tick={{ fontSize: 12, fill: "var(--ui-text-secondary)" }}
                    tickFormatter={value => kg.format(Number(value))}/>
                  <ReferenceLine y={0} stroke="var(--ui-text-secondary)"/>
                  <Tooltip formatter={value => `${kg.format(Number(value))} kg`}
                    labelFormatter={value => formatLivestockDate(new Date(Number(value)).toISOString())}/>
                  <Line type="stepAfter" dataKey="total" name="Ganancia neta" stroke="var(--ui-primary)"
                    strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false}/>
                </LineChart>
              </ResponsiveContainer>
            </figure>
            <p>{gain.compared} {gain.compared === 1 ? "animal comparado" : "animales comparados"} · Primera y última pesada disponible de cada animal en el período.</p>
            </> : <>
              <figure className="farm-weight-gain-chart">
                <figcaption>Animales por rango de peso · {formatLivestockDate(latest.date)}</figcaption>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={weightDistribution(weighings, latest.date)} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--ui-border)"/>
                    <XAxis dataKey="range" minTickGap={12} tickMargin={8}
                      tick={{ fontSize: 11, fill: "var(--ui-text-secondary)" }}/>
                    <YAxis width={42} allowDecimals={false} tick={{ fontSize: 12, fill: "var(--ui-text-secondary)" }}/>
                    <Tooltip labelFormatter={label => `${label} kg`}/>
                    <Bar dataKey="animals" name="Animales" fill="var(--ui-primary)" isAnimationActive={false}/>
                  </BarChart>
                </ResponsiveContainer>
              </figure>
              <p>Rangos de peso en kg. La ganancia se calcula cuando hay una segunda pesada comparable.</p>
            </>}
          </>}
    </>}
  </section>
}
