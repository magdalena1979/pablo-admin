import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts"
import { formatLivestockDate } from "./livestock-date"
import type { weightGainForPeriod } from "./livestock-weighings"

const kg = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 })
const shortDate = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", timeZone: "UTC" })

export function WeightHistoryChart({ series, title = "Peso vivo por fecha de pesada (kg)" }: {
  series: ReturnType<typeof weightGainForPeriod>["series"]; title?: string
}) {
  const weightsByDate = new Map(series.map(point => [point.date, point] as const))
  return <figure className="farm-weight-gain-chart">
    <figcaption>{title}</figcaption>
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={series.flatMap(({ date, individualWeights, averageWeight }) =>
        individualWeights.map((weight, index) => ({
          date,
          weight,
          averageWeight: index === 0 ? averageWeight : null,
          horizontalOffset: ((index * 7) % 17) - 8,
        })))}
        margin={{ top: 10, right: 16, bottom: 0, left: 4 }}>
        <CartesianGrid vertical={false} stroke="var(--ui-border)"/>
        <XAxis dataKey="date" allowDuplicatedCategory={false} padding={{ left: 12, right: 12 }}
          interval={series.length <= 3 ? 0 : "preserveStartEnd"} minTickGap={24} tickMargin={8} height={46}
          tick={({ x, y, payload }) => <text x={x} y={y} textAnchor="middle" fontSize={12} fill="var(--ui-text-secondary)">
            <tspan x={x} dy="0.75em">{shortDate.format(new Date(payload.value))}</tspan>
            <tspan x={x} dy="1.25em">{weightsByDate.get(payload.value)?.weighed}</tspan>
          </text>}
          tickFormatter={value => shortDate.format(new Date(value))}/>
        <YAxis dataKey="weight" width={44} domain={["auto", "auto"]}
          tick={{ fontSize: 12, fill: "var(--ui-text-secondary)" }}
          tickFormatter={value => kg.format(Number(value))}/>
        <Tooltip content={({ active, label }) => {
          const point = weightsByDate.get(label)
          return active && point ? <div className="farm-weight-gain-tooltip">
            <strong>{formatLivestockDate(point.date)}</strong>
            <div>Peso promedio {kg.format(point.averageWeight)} kg</div>
            <div>{point.weighed} {point.weighed === 1 ? "animal pesado" : "animales pesados"}</div>
          </div> : null
        }}/>
        <Scatter name="Peso individual" isAnimationActive={false}
          shape={(props: unknown) => {
            const { cx, cy, payload } = props as { cx: number; cy: number; payload: { horizontalOffset: number } }
            return <circle cx={cx + payload.horizontalOffset} cy={cy} r={2}
              fill="var(--ui-primary)" fillOpacity={0.35}/>
          }}/>
        <Line type="linear" dataKey="averageWeight" name="Peso promedio" stroke="var(--ui-primary)"
          strokeWidth={2.5} dot={{ r: 4, fill: "var(--ui-surface)", strokeWidth: 2.5 }}
          connectNulls isAnimationActive={false}/>
      </ComposedChart>
    </ResponsiveContainer>
    <p className="farm-weight-gain-note">Cada punto representa un animal. La línea une los promedios de todos los pesados y debajo de cada fecha figura su cantidad.</p>
  </figure>
}
