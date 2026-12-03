import { AppSelect } from "@/components/ui/AppSelect"
import type { CsvDestination } from "./csv-confirmation"

export interface SharedCsvCatalog {
  farms: {
    id: string
    name: string
    client?: { id: string; legal_name: string }
    renspas: { id: string; number: string }[]
  }[]
  loading: boolean
  error: boolean
  retry(): void
}

const byTags = "segun-caravanas"

export function SharedCsvDestination({ catalog, value, onChange, onContinue, busy }: {
  catalog?: SharedCsvCatalog
  value: CsvDestination
  onChange(value: CsvDestination): void
  onContinue(destination: CsvDestination, label: string): void
  busy: boolean
}) {
  if (!catalog || catalog.loading) return <p role="status">Cargando clientes y establecimientos…</p>
  if (catalog.error) return <div className="data-error" role="alert">
    No pudimos cargar los destinos.
    <button type="button" className="secondary-button" onClick={catalog.retry}>Reintentar</button>
  </div>

  const clients = [...new Map(catalog.farms.flatMap(({ client }) => client ? [[client.id, client.legal_name] as const] : [])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], "es"))
  if (!clients.length) return <p>No hay clientes con establecimientos disponibles para importar este archivo.</p>

  const farms = catalog.farms.filter(farm => farm.client?.id === value.clientId)
  const farm = farms.find(farm => farm.id === value.farmId)
  const ready = farms.length > 0 && (value.farmId === byTags || Boolean(farm &&
    (value.renspaId === byTags || farm.renspas.some(row => row.id === value.renspaId))))

  return <form onSubmit={event => {
    event.preventDefault()
    if (!ready || busy) return
    const registry = farm?.renspas.find(row => row.id === value.renspaId)
    onContinue({
      clientId: value.clientId,
      farmId: farm?.id,
      renspaId: registry?.id,
    }, [clients.find(([id]) => id === value.clientId)?.[1], farm?.name ?? "Establecimiento según caravana",
      registry ? `RENSPA ${registry.number}` : "RENSPA según caravana"].filter(Boolean).join(" · "))
  }}>
    <fieldset className="registration-inputs form-grid" disabled={busy}>
      <label>Cliente
        <AppSelect required value={value.clientId ?? ""} onChange={event => {
          const clientId = event.target.value
          const available = catalog.farms.filter(row => row.client?.id === clientId)
          const onlyFarm = available.length === 1 ? available[0] : undefined
          onChange({ clientId, farmId: onlyFarm?.id, renspaId: onlyFarm?.renspas.length === 1 ? onlyFarm.renspas[0].id : undefined })
        }}>
          <option value="">Seleccionar cliente</option>
          {clients.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </AppSelect>
      </label>
      <label>Establecimiento
        <AppSelect required disabled={!value.clientId} value={value.farmId ?? ""} onChange={event => {
          const nextFarm = farms.find(row => row.id === event.target.value)
          onChange({ ...value, farmId: event.target.value, renspaId: nextFarm?.renspas.length === 1 ? nextFarm.renspas[0].id : undefined })
        }}>
          <option value="">Seleccionar establecimiento</option>
          {farms.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          {farms.length > 1 && <option value={byTags}>Según las caravanas registradas</option>}
        </AppSelect>
      </label>
      <label>RENSPA
        <AppSelect required disabled={!farm} value={value.farmId === byTags ? byTags : value.renspaId ?? ""}
          onChange={event => onChange({ ...value, renspaId: event.target.value })}>
          <option value="">Seleccionar RENSPA</option>
          {farm?.renspas.map(row => <option key={row.id} value={row.id}>{row.number}</option>)}
          <option value={byTags}>Según las caravanas registradas</option>
        </AppSelect>
      </label>
    </fieldset>
    <button type="submit" className="primary-button" disabled={!ready || busy}>Continuar a la revisión</button>
  </form>
}
