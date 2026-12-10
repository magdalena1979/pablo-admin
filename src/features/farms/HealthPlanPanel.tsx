import { useEffect, useRef, useState } from "react"
import { Check, ChevronLeft, ChevronRight, Clock } from "lucide-react"
import { Link } from "react-router-dom"
import { withRequestTimeout } from "@/lib/request-timeout"
import { listFarmHealthPlanAnimals, listFarmHealthPlanUses, listHealthPlanItems, type AssignedHealthPlanItem, type HealthPlanUse } from "./health-plan.service"
import { formatLivestockDate } from "./livestock-date"
import { healthPlanAnimalGroup, type HealthPlanAnimal } from "./health-plan-animal-groups"
import { healthPlanProgress } from "./health-plan-progress"
import { groupColor } from "./PlanCalendar"
import "./health-plan-calendar.css"

const localDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit",
})
const monthLabel = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" })
const weekdays = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]

export function HealthPlanPanel({ farmId, renspaId, reviewUrl }: { farmId: string; renspaId: string; reviewUrl?: string }) {
  const today = localDate.format(new Date())
  const [month, setMonth] = useState(() => new Date(`${today.slice(0, 7)}-01T00:00:00Z`))
  const [selectedDay, selectDay] = useState<string>()
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{
    farmId: string; renspaId: string; year: number; attempt: number; rows: HealthPlanUse[]; schedule: AssignedHealthPlanItem[]; animals: HealthPlanAnimal[]; error: string
  }>()
  const year = month.getUTCFullYear()
  const monthIndex = month.getUTCMonth()
  const monthKey = month.toISOString().slice(0, 7)
  const displayed = result?.farmId === farmId && result.renspaId === renspaId && result.year === year && result.attempt === attempt ? result : undefined

  useEffect(() => {
    const controller = new AbortController()
    void withRequestTimeout(controller.signal, 20_000, signal => Promise.all([
      listFarmHealthPlanUses(farmId, renspaId, year, signal),
      listHealthPlanItems([farmId], signal),
      listFarmHealthPlanAnimals(farmId, renspaId, signal),
    ])).then(([rows, schedule, animals]) => {
      if (!controller.signal.aborted) setResult({ farmId, renspaId, year, attempt, rows, schedule, animals, error: "" })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({
        farmId, renspaId, year, attempt, rows: [], schedule: [], animals: [], error: "No pudimos cargar el plan sanitario.",
      })
    })
    return () => controller.abort()
  }, [farmId, renspaId, year, attempt])

  function moveMonth(step: number) {
    setMonth(current => new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + step, 1)))
    selectDay(undefined)
  }

  const usesByDay = new Map<string, HealthPlanUse[]>()
  for (const use of displayed?.rows ?? []) {
    const date = use.date.slice(0, 10)
    if (!date.startsWith(monthKey)) continue
    const uses = usesByDay.get(date) ?? []
    uses.push(use)
    usesByDay.set(date, uses)
  }
  const leading = (month.getUTCDay() + 6) % 7
  const days = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  const visibleDays = selectedDay ? [selectedDay] : [...usesByDay.keys()].sort()
  const progress = healthPlanProgress(displayed?.rows ?? [], year)
  const schedule = displayed?.schedule ?? []
  const availableGroups = new Set(schedule.map(item => item.animal_group).filter(Boolean))
  const animalGroups = (displayed?.animals ?? []).map(animal => healthPlanAnimalGroup(animal, availableGroups))
  const presentGroups = new Set(animalGroups.filter(group => group && availableGroups.has(group)))
  const unclassified = animalGroups.filter(group => !group || !availableGroups.has(group)).length
  const pending = schedule.filter(item =>
    presentGroups.has(item.animal_group) && item.planned_months.includes(monthIndex + 1) && !progress.has(`${item.id}:${monthIndex + 1}`))

  return <section className="health-plan-history" aria-label="Plan sanitario del establecimiento">
    <div className="health-calendar" onTouchStart={event => {
      const touch = event.touches[0]
      touchStart.current = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null
    }} onTouchCancel={() => { touchStart.current = null }} onTouchEnd={event => {
      const start = touchStart.current
      touchStart.current = null
      if (!start) return
      const touch = event.changedTouches[0]
      const x = touch.clientX - start.x
      const y = touch.clientY - start.y
      if (Math.abs(x) >= 45 && Math.abs(x) > Math.abs(y) * 1.5) moveMonth(x < 0 ? 1 : -1)
    }}>
      <div className="health-calendar-header">
        <button type="button" className="secondary-button" aria-label="Mes anterior" onClick={() => moveMonth(-1)}>
          <ChevronLeft size={20} aria-hidden="true"/>
        </button>
        <h2 aria-live="polite">{monthLabel.format(month)}</h2>
        <button type="button" className="secondary-button" aria-label="Mes siguiente" onClick={() => moveMonth(1)}>
          <ChevronRight size={20} aria-hidden="true"/>
        </button>
      </div>
      <div className="health-calendar-days">
        {weekdays.map(day => <span key={day} className="health-calendar-weekday">{day}</span>)}
        {Array.from({ length: leading }, (_, index) => <span key={`space-${index}`} aria-hidden="true"/>)}
        {Array.from({ length: days }, (_, index) => {
          const day = index + 1
          const date = `${monthKey}-${String(day).padStart(2, "0")}`
          const count = usesByDay.get(date)?.length ?? 0
          return count ? <button key={date} type="button" className="health-calendar-day"
            aria-pressed={selectedDay === date} aria-current={date === today ? "date" : undefined}
            aria-label={`${formatLivestockDate(date)}, ${count} ${count === 1 ? "trabajo aplicado" : "trabajos aplicados"}`}
            onClick={() => selectDay(selectedDay === date ? undefined : date)}>
            {day}<span aria-hidden="true"/>
          </button> : <span key={date} className="health-calendar-day" aria-current={date === today ? "date" : undefined}>{day}</span>
        })}
      </div>
    </div>
    {displayed && !displayed.error && <section className="health-calendar-applied" aria-label="Pendientes del mes">
      <h3>Pendientes del mes</h3>
      {unclassified > 0 && <p>{unclassified} {unclassified === 1 ? "animal sin grupo del plan confirmado" : "animales sin grupo del plan confirmado"}.</p>}
      {pending.length ? <ul className="health-calendar-work-list">{pending.map(item =>
        <HealthCalendarWork key={item.id} name={item.name} group={item.animal_group}/>
      )}</ul> : <p>No hay trabajos pendientes del plan en este mes.</p>}
    </section>}
    <div className="health-calendar-applied">
      <h3>{selectedDay ? `Aplicado el ${formatLivestockDate(selectedDay)}` : "Aplicado este mes"}</h3>
      {selectedDay && <button type="button" className="text-button" onClick={() => selectDay(undefined)}>Ver todo el mes</button>}
      {!displayed ? <p role="status">Cargando plan sanitario…</p> : displayed.error
        ? <div className="data-error" role="alert">{displayed.error}
          <button type="button" className="secondary-button" onClick={() => retry(value => value + 1)}>Reintentar</button>
        </div> : !visibleDays.length ? <p>No hay trabajos vinculados al plan en este mes.</p>
          : visibleDays.map(date => <div key={date} className="health-calendar-date">
            {!selectedDay && <h4>{formatLivestockDate(date)}</h4>}
            <ul className="health-calendar-work-list">{usesByDay.get(date)?.map(use =>
              <HealthCalendarWork key={use.id} name={use.name} group={use.group} applied filename={use.filename}/>
            )}</ul>
          </div>)}
      {reviewUrl && <Link className="secondary-button" to={reviewUrl}>Buscar jornada para vincular</Link>}
    </div>
  </section>
}

function HealthCalendarWork({ name, group, applied = false, filename }: {
  name: string
  group: string
  applied?: boolean
  filename?: string
}) {
  const Icon = applied ? Check : Clock
  return <li className="health-calendar-work" data-group-color={groupColor(group)} data-applied={applied}>
    <div>
      <strong>{name}</strong>
      {group && <span>{group}</span>}
      {filename && <small>{filename}</small>}
    </div>
    <span className="health-calendar-work-status"><Icon size={14} aria-hidden="true"/>{applied ? "Aplicado" : "Pendiente"}</span>
  </li>
}
