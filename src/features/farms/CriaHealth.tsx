import { HealthPlanPanel } from "./HealthPlanPanel"

export function CriaHealth({ farmId, renspaId, active, reviewUrl }: {
  farmId: string
  renspaId: string
  active: boolean
  reviewUrl?: string
}) {
  return <section className="panel cria-section cria-health-panel" aria-label="Sanidad del establecimiento">
    {active && <HealthPlanPanel farmId={farmId} renspaId={renspaId} reviewUrl={reviewUrl}/>}
  </section>
}
