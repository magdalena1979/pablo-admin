import { useEffect, useState } from "react"
import { SectionHeading } from "@/components/ui/Presentation"
import { operationsService, type FarmLot } from "@/services/operations.service"

const hectares = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 })

export function EstablishmentLotsHome({ farmId }: { farmId: string }) {
  const [lots, setLots] = useState<FarmLot[] | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    void operationsService.lots(farmId).then(rows => {
      if (active) setLots(rows)
    }).catch(() => {
      if (active) setError(true)
    })
    return () => { active = false }
  }, [farmId, attempt])

  return <section className="panel data-panel" aria-label="Lotes del establecimiento">
      <SectionHeading title="Lotes del establecimiento" aside={lots?.length ? `${lots.length} lotes` : undefined}/>
      {error ? <div className="data-error" role="alert">
        No pudimos cargar los lotes.{" "}
        <button type="button" className="secondary-button" onClick={() => {
          setError(false)
          setAttempt(value => value + 1)
        }}>Reintentar</button>
      </div> : !lots ? <p role="status">Cargando lotes…</p> : lots.length === 0 ?
        <p>Todavía no hay lotes activos cargados.</p> :
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th scope="col">Lote</th><th scope="col">Superficie (ha)</th></tr></thead>
            <tbody>{lots.map(lot => <tr key={lot.id}><th scope="row">{lot.name}</th><td>{lot.hectares === null ? "Pendiente" : hectares.format(lot.hectares)}</td></tr>)}</tbody>
          </table>
        </div>}
    </section>
}
