import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { AppSelect } from "@/components/ui/AppSelect"
import { withRequestTimeout } from "@/lib/request-timeout"
import { supabase } from "@/lib/supabase"
import { findTactos, loadTactoResults } from "./cria-tacto.service"
import { latestTactoWithResults } from "./cria-tacto"
import { formatLivestockDate } from "./livestock-date"
import { livestockActivityLabels, type LivestockActivity, type LivestockProfile } from "./livestock-profile"
import { weightGainForPeriod } from "./livestock-weighings"
import { loadWeighings, type FarmWeighing } from "./livestock-weighings.service"
import { WeightHistoryChart } from "./WeightHistoryChart"
import "./farm-weight-gain.css"
import "./productive-dashboards.css"

type View = "general" | LivestockActivity
type Tacto = NonNullable<Awaited<ReturnType<typeof loadLatestTacto>>>
type CalendarSession = { id: string; session_date: string; herd_id: string | null; productive_activity: LivestockActivity | null;
  herds: { name: string } | { name: string }[] | null }
const views = ["cria", "recria", "terminacion"] as const
const labels = { ...livestockActivityLabels, general: "General" }
const integer = new Intl.NumberFormat("es-AR")
const decimal = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 })

function measure(value: number | null | undefined, unit = "") {
  return value == null ? undefined : [decimal.format(value), unit].filter(Boolean).join(" ")
}

function Metric({ label, value, detail }: { label: string; value?: string; detail?: string }) {
  return <div className="productive-metric"><dt>{label}</dt><dd>{value ?? "Sin datos"}</dd>{detail && <dd className="productive-detail">{detail}</dd>}</div>
}

function Card({ title, children, missing }: { title: string; children?: ReactNode; missing?: string }) {
  return <section className="panel productive-card"><h3>{title}</h3>
    {children ?? <p className="productive-detail"><strong>Sin datos</strong>{missing && <> · {missing}</>}</p>}
  </section>
}

function Table({ headers, rows }: { headers: string[]; rows: ReactNode[][] }) {
  return <div className="table-wrap"><table className="data-table">
    <thead><tr>{headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, column) =>
      <td key={headers[column]}>{cell}</td>)}</tr>)}</tbody>
  </table></div>
}

async function loadCalendar(farmId: string, signal: AbortSignal) {
  if (!supabase) throw new Error("Supabase no está configurado.")
  const sessions: CalendarSession[] = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from("livestock_work_sessions")
      .select("id,session_date,herd_id,productive_activity,herds(name)").eq("farm_id", farmId).eq("status", "confirmada")
      .order("session_date").order("id").range(offset, offset + 499).abortSignal(signal)
      .overrideTypes<CalendarSession[], { merge: false }>()
    if (error) throw error
    sessions.push(...data)
    if (data.length < 500) return sessions
  }
}

async function loadLatestTacto(farmId: string, from: string, to: string, herdId: string, onlyActivity: LivestockActivity | undefined, signal: AbortSignal) {
  const sessions = await findTactos(farmId, "", signal)
  const filtered = sessions.filter(session => {
    const date = session.session_date.slice(0, 10)
    return (session.productive_activity ?? onlyActivity) === "cria"
      && (!from || date >= from) && (!to || date <= to)
      && (!herdId || (session.herd_id ?? "unassigned") === herdId)
  })
  return latestTactoWithResults(filtered, session => loadTactoResults(farmId, session.id, "", signal))
}

export function ProductiveDashboards({ farmId, farmName, profile, worksUrl, animalsUrl }: {
  farmId: string; farmName: string; profile: LivestockProfile; worksUrl: string; animalsUrl: string
}) {
  const [requestedView, setView] = useState<View>("general")
  const availableViews = views.filter(activity => profile.activities.includes(activity))
  const view = requestedView !== "general" && availableViews.includes(requestedView) ? requestedView : "general"
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [herdId, setHerdId] = useState("")
  const [weights, setWeights] = useState<FarmWeighing[]>()
  const [tacto, setTacto] = useState<Tacto | null>()
  const [calendar, setCalendar] = useState<CalendarSession[]>()
  const [calendarError, setCalendarError] = useState(false)
  const [stock, setStock] = useState<{ total: number | null; bulls: number | null }>()
  const [stockError, setStockError] = useState(false)
  const [weightError, setWeightError] = useState(false)
  const [tactoError, setTactoError] = useState(false)
  const [retry, setRetry] = useState(0)
  const validPeriod = !from || !to || from <= to
  const singleActivity = profile.activities.length === 1 ? profile.activities[0] : undefined
  const hasCria = profile.activities.includes("cria")

  useEffect(() => {
    const controller = new AbortController()
    setWeightError(false)
    void withRequestTimeout(controller.signal, 20_000, signal => loadWeighings(farmId, signal))
      .then(rows => { if (!controller.signal.aborted) setWeights(rows) })
      .catch(() => { if (!controller.signal.aborted) setWeightError(true) })
    return () => controller.abort()
  }, [farmId, retry])

  useEffect(() => {
    if (!supabase || !singleActivity) return
    const controller = new AbortController()
    const db = supabase
    setStockError(false)
    void withRequestTimeout(controller.signal, 15_000, async signal => {
      const [total, bulls] = await Promise.all([
        db.from("animals").select("id", { count: "exact", head: true })
          .eq("farm_id", farmId).eq("active", true).is("reverted_at", null).abortSignal(signal),
        singleActivity === "cria" ? db.from("animals").select("id,livestock_categories!inner(name)", { count: "exact", head: true })
          .eq("farm_id", farmId).eq("active", true).is("reverted_at", null).eq("livestock_categories.name", "Toro").abortSignal(signal)
          : Promise.resolve({ count: null, error: null }),
      ])
      if (total.error || bulls.error) throw new Error("No se pudo consultar el stock actual.")
      if (!signal.aborted) setStock({ total: total.count, bulls: bulls.count })
    }).catch(() => { if (!controller.signal.aborted) setStockError(true) })
    return () => controller.abort()
  }, [farmId, singleActivity, retry])

  useEffect(() => {
    const controller = new AbortController()
    setCalendarError(false)
    void withRequestTimeout(controller.signal, 20_000, signal => loadCalendar(farmId, signal))
      .then(rows => { if (!controller.signal.aborted) setCalendar(rows) })
      .catch(() => { if (!controller.signal.aborted) setCalendarError(true) })
    return () => controller.abort()
  }, [farmId, retry])

  useEffect(() => {
    if (!hasCria || !validPeriod) return
    const controller = new AbortController()
    setTacto(undefined)
    setTactoError(false)
    void withRequestTimeout(controller.signal, 20_000, async signal => {
      const result = await loadLatestTacto(farmId, from, to, herdId, singleActivity, signal)
      if (!signal.aborted) setTacto(result)
    }).catch(() => { if (!controller.signal.aborted) setTactoError(true) })
    return () => controller.abort()
  }, [farmId, from, to, herdId, hasCria, singleActivity, validPeriod, retry])

  const herds = useMemo(() => [...new Map([
    ...(calendar ?? []).flatMap(session => {
      const herd = Array.isArray(session.herds) ? session.herds[0] : session.herds
      return session.herd_id && herd ? [[session.herd_id, herd.name] as const] : []
    }),
    ...(weights ?? []).flatMap(row => row.herd ? [[row.herd.id, row.herd.name] as const] : []),
  ])].sort(([, a], [, b]) => a.localeCompare(b, "es-AR")), [weights, calendar])
  const selected = useMemo(() => (weights ?? []).filter(row => (!from || row.date >= from)
    && (!to || row.date <= to) && (!herdId || (row.herd?.id ?? "unassigned") === herdId)), [weights, from, to, herdId])
  const byActivity = (activity: LivestockActivity) => selected.filter(row => (row.activity ?? singleActivity) === activity)
  const growth = view === "recria" || view === "terminacion" ? byActivity(view) : []
  const gain = weightGainForPeriod(growth)
  const latest = gain.series.at(-1)
  const births = weightGainForPeriod(byActivity("cria").filter(row => row.weaning))
  const lastWeaning = births.series.at(-1)
  const pregnant = tacto?.data.prenada.length ?? 0
  const empty = tacto?.data.vacia.length ?? 0
  const pending = tacto?.data.pendiente.length ?? 0
  const definitive = pregnant + empty
  const diagnosis = [
    { name: "Preñadas", value: pregnant, color: "var(--ui-primary)" },
    { name: "Vacías", value: empty, color: "var(--productive-empty)" },
    { name: "Pendientes", value: pending, color: "var(--ui-text-secondary)" },
  ]

  const selectedTitle = view === "general" ? "Resumen productivo del establecimiento" : labels[view]
  const period = from || to ? `${from ? formatLivestockDate(from) : "Desde el primer registro"} · ${to ? formatLivestockDate(to) : "Hasta el último registro"}` : "Todo el período"
  const currentStockScope = !from && !to && !herdId
  const rearingStock = singleActivity === "recria" && currentStockScope ? stock?.total : undefined
  const bullStock = singleActivity === "cria" && currentStockScope ? stock?.bulls : undefined
  const lotRows = new Map<string, { name: string; rows: FarmWeighing[] }>()
  for (const row of growth) {
    if (!row.lot) continue
    const group = lotRows.get(row.lot.id) ?? { name: row.lot.name, rows: [] }
    group.rows.push(row)
    lotRows.set(row.lot.id, group)
  }
  const lots = [...lotRows.values()].map(({ name, rows }) => {
    const summary = weightGainForPeriod(rows)
    return { name, gdp: summary.dailyAverage, compared: summary.compared, weighed: summary.series.at(-1)?.weighed }
  })
  const comparableLots = lots.filter(row => row.gdp !== null)
  const rearing = view === "recria" ? growth : byActivity("recria")
  const rearingGain = view === "recria" ? gain : weightGainForPeriod(rearing)
  const losses = rearingGain.comparisons.filter(row => row.difference < 0)
  const rearingTags = new Map(rearing.map(row => [row.animalId, row.tagLabel]))
  const calendarMonths = new Map<string, Record<LivestockActivity, number>>()
  for (const session of calendar ?? []) {
    const date = session.session_date.slice(0, 10)
    if ((from && date < from) || (to && date > to) || (herdId && (session.herd_id ?? "unassigned") !== herdId)) continue
    const activity = session.productive_activity ?? singleActivity
    if (!activity || !availableViews.includes(activity)) continue
    const month = date.slice(0, 7)
    const counts = calendarMonths.get(month) ?? { cria: 0, recria: 0, terminacion: 0 }
    counts[activity]++
    calendarMonths.set(month, counts)
  }
  const calendarData = [...calendarMonths].map(([month, counts]) => ({ month, ...counts }))
  const priorities = [
    { activity: "cria", cells: ["Cría · Toros positivos a enfermedades venéreas", "Sin datos"] },
    { activity: "cria", cells: ["Cría · Baja preñez en segundo servicio", "Sin datos"] },
    { activity: "recria", cells: ["Recría · Animales con pérdida de peso", rearingGain.compared ? integer.format(losses.length) : "Sin datos"] },
    { activity: "terminacion", cells: ["Engorde · Retiro vigente para faena", "Sin datos"] },
  ] as const

  return <section className="productive-dashboard" aria-label="Tableros productivos">
    <nav aria-label="Sistemas productivos" className="hacienda-section-views productive-nav">
      {(["general", ...availableViews] as const).map(item => <button key={item} type="button"
        className="secondary-button" aria-pressed={view === item} onClick={() => setView(item)}>{labels[item]}</button>)}
    </nav>
    <header className="productive-header"><div><h2>{selectedTitle}</h2><p>{farmName} · {period}{herdId && ` · ${herds.find(([id]) => id === herdId)?.[1] ?? "Jornadas sin rodeo"}`}</p></div>
      <button className="secondary-button productive-print-control" type="button" onClick={() => window.print()}>Imprimir / PDF</button>
    </header>
    <div className="productive-filters" role="group" aria-label="Filtros del tablero">
      <label className="form-field">Desde<input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)}/></label>
      <label className="form-field">Hasta<input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)}/></label>
      <label className="form-field">Rodeo de la jornada<AppSelect value={herdId} onChange={event => setHerdId(event.target.value)}>
        <option value="">Todos los rodeos</option>
        {herds.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        <option value="unassigned">Jornadas sin rodeo</option>
      </AppSelect></label>
      {(from || to || herdId) && <button type="button" className="text-button" onClick={() => { setFrom(""); setTo(""); setHerdId("") }}>Limpiar filtros</button>}
    </div>
    {!validPeriod && <p role="alert">La fecha desde debe ser anterior o igual a la fecha hasta.</p>}
    {(weightError || tactoError || calendarError || stockError) && <p role="alert">
      {weightError && "No pudimos cargar las pesadas. "}{tactoError && "No pudimos cargar los tactos. "}
      {calendarError && "No pudimos cargar el calendario. "}
      {stockError && "No pudimos cargar el stock actual. "}
      <button type="button" className="text-button" onClick={() => setRetry(value => value + 1)}>Reintentar</button>
    </p>}
    {(!weights && !weightError || hasCria && tacto === undefined && !tactoError) && validPeriod && <p role="status">Cargando registros…</p>}
    {validPeriod && !singleActivity && selected.some(row => !row.activity) && <p className="productive-detail">
      Hay pesadas históricas sin actividad productiva. Podés asignarla en <Link to={worksUrl}>Trabajos</Link>.
    </p>}

    {validPeriod && view === "general" && <>
      <div className="productive-grid productive-summary"
        data-columns={availableViews.length}>{availableViews.map(activity => {
        const summary = weightGainForPeriod(byActivity(activity))
        return <Card key={activity} title={labels[activity]}><dl className="productive-mini">
          {activity === "cria" ? <><Metric label="Preñez" value={definitive ? measure(pregnant * 100 / definitive, "%") : undefined}/>
            <Metric label="Peso promedio al destete" value={measure(lastWeaning?.averageWeight, "kg")}/></>
            : <><Metric label="Último peso promedio" value={measure(summary.series.at(-1)?.averageWeight, "kg")}/>
              <Metric label="GDP" value={measure(summary.dailyAverage, "kg/día")}/></>}
        </dl><button type="button" className="text-button" onClick={() => setView(activity)}>Ver {labels[activity]}</button></Card>
      })}</div>
      <Card title="Calendario productivo" missing="Faltan jornadas confirmadas con una actividad productiva.">
        {calendarData.length > 0 ? <><p className="productive-detail">Jornadas registradas por mes y actividad</p>
          <ResponsiveContainer width="100%" height={240}><BarChart data={calendarData}>
            <CartesianGrid vertical={false}/><XAxis dataKey="month"/><YAxis allowDecimals={false}/><Tooltip/>
            {availableViews.map(item => <Bar key={item} dataKey={item} name={labels[item]} stackId="calendar"
              fill={["var(--ui-primary)", "var(--ui-text-secondary)", "var(--productive-empty)"][views.indexOf(item)]} isAnimationActive={false}/>)}
          </BarChart></ResponsiveContainer><Link to={worksUrl}>Ver jornadas registradas</Link></> : undefined}
      </Card>
      <Card title="Prioridades de atención">
        <Table headers={["Seguimiento", "Registros"]} rows={priorities
          .filter(({ activity }) => availableViews.includes(activity)).map(({ cells }) => [...cells])}/>
        {availableViews.includes("recria") && losses.length > 0 &&
          <button type="button" className="text-button" onClick={() => setView("recria")}>Ver seguimiento de Recría</button>}
      </Card>
    </>}

    {validPeriod && view === "cria" && <>
      <dl className="productive-kpis">
        <Metric label="Vientres en servicio" detail="Falta una cohorte de servicio confirmada."/>
        <Metric label="Preñez" value={definitive ? measure(pregnant * 100 / definitive, "%") : undefined} detail={definitive ? `${pregnant} de ${definitive} con diagnóstico definitivo` : undefined}/>
        <Metric label="Vientres vacíos" value={definitive ? integer.format(empty) : undefined} detail={definitive ? `${measure(empty * 100 / definitive, "%")} de los diagnósticos definitivos` : undefined}/>
        <Metric label="Destete" detail="Falta vincular terneros destetados con el servicio."/>
        <Metric label="Peso promedio al destete" value={measure(lastWeaning?.averageWeight, "kg")} detail={lastWeaning && `${lastWeaning.weighed} pesados · ${formatLivestockDate(lastWeaning.date)}`}/>
        <Metric label="Kg destetados por vientre" detail="Requiere pesos y vientres del mismo servicio."/>
      </dl>
      <div className="productive-grid">
        <Card title="Resultado del tacto" missing="Faltan resultados de tacto para los filtros elegidos.">
          {tacto && (definitive + pending > 0) ? <><p>{tacto.session.title} · {formatLivestockDate(tacto.session.session_date)}</p>
            <div className="productive-donut"><ResponsiveContainer width="100%" height={180}><PieChart>
              <Pie data={diagnosis} nameKey="name" dataKey="value" innerRadius="55%" outerRadius="80%" isAnimationActive={false}>
                {diagnosis.map(item => <Cell key={item.name} fill={item.color}/>)}
              </Pie><Tooltip/>
            </PieChart></ResponsiveContainer>
            <ul>{diagnosis.map(item => <li key={item.name}><span>{item.name}</span><strong>{integer.format(item.value)}</strong></li>)}</ul></div>
            <p className="productive-detail">Cobertura sobre vientres en servicio · Sin datos</p><Link to={worksUrl}>Ver jornadas</Link></> : undefined}
        </Card>
        <Card title="Eficiencia reproductiva"><Table headers={["Etapa", "Vientres de la misma cohorte"]}
          rows={["Servicio", "Preñez", "Parición", "Destete"].map(stage => [stage, "Sin datos"])}/>
          <p className="productive-detail">Falta vincular estas etapas al mismo servicio y campaña.</p></Card>
      </div>
      <Card title="Control reproductivo de toros"><dl className="productive-mini">
        <Metric label="Total de toros" value={measure(bullStock)} detail={bullStock != null ? "Animales activos registrados como Toro" : "Requiere stock identificado en el alcance elegido."}/><Metric label="Aptos"/><Metric label="No habilitados"/>
      </dl><h4>Resultados de raspajes por toro</h4><p className="productive-detail">Sin datos · Faltan controles y aptitud vinculados por toro.</p></Card>
      <div className="productive-grid">
        <Card title="Preñez por lote de servicio" missing="Falta vincular el tacto con el lote del servicio."/>
        <Card title="Histórico de campañas" missing="Falta relacionar servicio, tacto y destete por campaña."/>
      </div>
      <Card title="Indicadores complementarios"><Table headers={["Indicador", "Resultado"]} rows={[
        "Preñez temprana, media y tardía", "Condición corporal", "Abortos y pérdidas gestacionales", "Mortalidad perinatal y predestete",
        "Distocias", "Vientres para descarte", "Kg destetados por hectárea",
      ].map(label => [label, "Sin datos"])}/></Card>
    </>}

    {validPeriod && view === "recria" && <>
      <dl className="productive-kpis">
        <Metric label="Animales en recría" value={measure(rearingStock)} detail={rearingStock != null
          ? "Animales activos del establecimiento de recría" : "Falta stock de recría identificado en el alcance elegido."}/>
        <Metric label="Peso promedio actual" value={measure(latest?.averageWeight, "kg")} detail={latest && `${latest.weighed} animales en la última pesada`}/>
        <Metric label="Ganancia diaria" value={measure(gain.dailyAverage, "kg/animal/día")} detail={`${gain.compared} animales en dos fechas o más`}/>
        <Metric label="Kilos producidos" value={gain.compared ? measure(gain.total, "kg") : undefined}/>
        <Metric label="Mortalidad acumulada" detail="Faltan bajas e ingresos de la misma cohorte."/>
        <Metric label="Cumplimiento peso objetivo" detail="Falta configurar el peso objetivo."/>
      </dl>
      <Card title="Evolución según sistema de alimentación">
        {latest && <WeightHistoryChart series={gain.series}/>}
        <p className="productive-detail">Pastoril y pastoril + silo · Sin datos de alimentación por cohorte.</p>
      </Card>
      <div className="productive-grid">
        <Card title="Ganancia diaria por lote" missing="Hacen falta pesadas comparables con lote de jornada registrado.">
          {comparableLots.length > 0 ? <><p className="productive-detail">kg/animal/día · objetivo sin configurar</p>
            <ResponsiveContainer width="100%" height={Math.max(150, 42 * comparableLots.length)}>
              <BarChart layout="vertical" data={comparableLots}><CartesianGrid horizontal={false}/>
                <XAxis type="number"/><YAxis type="category" dataKey="name" width={105}/>
                <Tooltip formatter={(value, _, entry) => [`${measure(Number(value), "kg/día")} · ${entry.payload.compared} animales`, "GDP"]}/>
                <Bar dataKey="gdp" fill="var(--ui-primary)" isAnimationActive={false}/>
              </BarChart>
            </ResponsiveContainer></> : undefined}
        </Card>
        <Card title="Situación frente al peso objetivo" missing="Falta configurar el peso objetivo del grupo."/>
      </div>
      <Card title="Alertas de recría">
        <details><summary>Animales que perdieron peso · {gain.compared ? integer.format(losses.length) : "Sin datos"}</summary>
          {losses.length > 0 && <Table headers={["Caravana", "Primera pesada", "Última pesada", "Días", "GDP"]}
            rows={losses.map(row => [rearingTags.get(row.animalId) ?? "Sin caravana",
              `${formatLivestockDate(row.start)} · ${measure(row.firstKg, "kg")}`,
              `${formatLivestockDate(row.end)} · ${measure(row.lastKg, "kg")}`, row.days, measure(row.gdp, "kg/día")])}/>}
        </details>
        <Table headers={["Seguimiento", "Registros"]} rows={[
          ["Animales con baja ganancia diaria", "Sin objetivo configurado"],
          ["Controles sanitarios próximos", "Sin datos para la cohorte"],
          ["Lotes con pesadas pendientes", "Sin plazo configurado"],
        ]}/>
        <Link to={animalsUrl}>Ver animales por caravana</Link>
      </Card>
      <Card title="Indicadores complementarios"><Table headers={["Indicador", "Resultado"]} rows={[
        ["Ganancia diaria individual", gain.compared ? `${gain.compared} animales comparables` : "Sin datos"],
        ...["Kg producidos por hectárea", "Carga animal por hectárea", "Costo por kg producido", "Morbilidad / HPG registrados", "Días en recría"]
          .map(label => [label, "Sin datos"]),
        ["Dispersión de pesos", latest ? `${measure(Math.min(...latest.individualWeights))} a ${measure(Math.max(...latest.individualWeights), "kg")}` : "Sin datos"],
      ]}/></Card>
    </>}

    {validPeriod && view === "terminacion" && <>
      <dl className="productive-kpis">
        <Metric label="Animales encerrados" detail="Faltan ingresos y egresos de corral."/>
        <Metric label="Peso promedio actual" value={measure(latest?.averageWeight, "kg")} detail={latest && `${latest.weighed} animales en la última pesada`}/>
        <Metric label="Ganancia diaria" value={measure(gain.dailyAverage, "kg/animal/día")} detail={`${gain.compared} animales en dos fechas o más`}/>
        <Metric label="Días de encierre"/>
        <Metric label="Conversión alimenticia" detail="Falta consumo de materia seca por corral."/>
        <Metric label="Días estimados para venta" detail="Faltan peso objetivo y evaluación comercial."/>
      </dl>
      <div className="productive-grid">
        <Card title="Proyección de peso de salida">
          {latest && <WeightHistoryChart series={gain.series} title="Peso observado por fecha (kg)"/>}
          <p className="productive-detail">Proyección · Sin datos de peso objetivo.</p>
        </Card>
        <Card title="Rendimiento por corral" missing="Falta vincular los lotes de pesada con un encierre a corral confirmado."/>
      </div>
      <div className="productive-grid">
        <Card title="Preparación para la venta" missing="Falta evaluar condición de salida y aptitud sanitaria."/>
        <Card title="Seguimiento sanitario"><Table headers={["Indicador", "Animales o casos"]} rows={[
          "Animales en tratamiento", "Con período de retiro vigente", "Casos respiratorios registrados", "Trastornos digestivos registrados",
        ].map(label => [label, "Sin datos"])}/><p className="productive-detail">Faltan eventos vinculados al encierre.</p></Card>
      </div>
      <Card title="Indicadores económicos"><Table headers={["Indicador", "Resultado"]} rows={[
        "Consumo de materia seca", "Conversión alimenticia", "Costo diario por animal", "Costo por kg ganado",
        "Costo acumulado por lote", "Margen bruto estimado", "Días hasta peso objetivo",
      ].map(label => [label, "Sin datos"])}/></Card>
    </>}
  </section>
}
