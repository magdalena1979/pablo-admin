import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { withRequestTimeout } from "@/lib/request-timeout"
import { findTactos, loadTactoResults } from "./cria-tacto.service"
import { formatLivestockDate } from "./livestock-date"
import { saleShortlist, type SaleCandidate } from "./sale-shortlist.service"
import { latestTactoWithResults, type PregnancyGroup, type TactoResult } from "./cria-tacto"
import "./cria-overview.css"

const resultLabels = {
  vacia: "Vacías",
  pendiente: "Sin diagnóstico interpretable",
  prenada: "Preñadas",
} as const
const pregnancyLabels: Record<PregnancyGroup, string> = {
  cabeza: "Cabeza",
  cuerpo: "Cuerpo",
  cola: "Cola",
  sin_detalle: "Sin detalle",
}
const pageSize = 20
type TactoSession = Awaited<ReturnType<typeof findTactos>>[number]
type TactoResults = Awaited<ReturnType<typeof loadTactoResults>>

export function CriaOverview({ farmId, renspaId, worksUrl }: { farmId: string; renspaId: string; worksUrl: string }) {
  const [results, setResults] = useState<{ session: TactoSession; data: TactoResults } | null>()
  const [resultError, setResultError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<TactoResult>()
  const [pregnancyGroup, setPregnancyGroup] = useState<PregnancyGroup>()
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(1)
  const [salePage, setSalePage] = useState(1)
  const [candidates, setCandidates] = useState<SaleCandidate[] | null>(null)
  const [showSaleList, setShowSaleList] = useState(false)
  const [saleError, setSaleError] = useState("")
  const [saveError, setSaveError] = useState("")
  const [notice, setNotice] = useState("")
  const [saleAttempt, setSaleAttempt] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setResultError("")
    void withRequestTimeout(controller.signal, 15_000, async signal => {
      const sessions = await findTactos(farmId, renspaId, signal)
      return latestTactoWithResults(sessions, session => loadTactoResults(farmId, session.id, renspaId, signal))
    }).then(value => {
      if (!controller.signal.aborted) setResults(value)
    }).catch(() => {
      if (!controller.signal.aborted) setResultError("No pudimos cargar los resultados de tacto.")
    })
    return () => controller.abort()
  }, [farmId, renspaId, attempt])

  useEffect(() => {
    const controller = new AbortController()
    setSaleError("")
    void withRequestTimeout(controller.signal, 15_000, signal => saleShortlist.list(farmId, signal))
      .then(rows => { if (!controller.signal.aborted) setCandidates(rows) })
      .catch(cause => {
        if (!controller.signal.aborted) setSaleError(cause instanceof Error ? cause.message : "No pudimos cargar la lista de venta.")
      })
    return () => controller.abort()
  }, [farmId, saleAttempt])

  const currentId = results?.session.id
  const data = results?.data
  const missing = data?.pendiente.filter(row => !row.recorded).length ?? 0
  const hasDiagnosis = Boolean(data && (data.vacia.length || data.prenada.length))
  const herd = Array.isArray(results?.session.herds) ? results.session.herds[0]?.name : results?.session.herds?.name
  const pregnancyCounts = { cabeza: 0, cuerpo: 0, cola: 0, sin_detalle: 0 }
  for (const row of data?.prenada ?? []) {
    if (row.pregnancyGroup) pregnancyCounts[row.pregnancyGroup]++
  }
  const showPregnancyGroups = pregnancyCounts.cabeza + pregnancyCounts.cuerpo + pregnancyCounts.cola > 0
  const resultLabel = pregnancyGroup ? `Preñadas · ${pregnancyLabels[pregnancyGroup]}` : selected ? resultLabels[selected] : ""
  const resultRows = selected ? data?.[selected] ?? [] : []
  const animals = pregnancyGroup ? resultRows.filter(row => row.pregnancyGroup === pregnancyGroup) : resultRows
  const inSaleList = new Set(candidates?.map(row => row.animalId))
  const pages = Math.max(1, Math.ceil(animals.length / pageSize))
  const salePages = Math.max(1, Math.ceil((candidates?.length ?? 0) / pageSize))
  const currentSalePage = Math.min(salePage, salePages)
  const selectForSale = (selected === "vacia" || selected === "prenada") && candidates !== null && !saleError

  function changeResult(result: TactoResult | undefined, group?: PregnancyGroup) {
    setSelected(result)
    setPregnancyGroup(group)
    setChecked(new Set())
    setPage(1)
    setNotice("")
  }

  async function addCandidates() {
    if (saving || !currentId || !selectForSale || !checked.size) return
    const ids = animals.filter(row => checked.has(row.id) && !inSaleList.has(row.id)).map(row => row.id)
    if (!ids.length) return
    setSaving(true)
    setSaveError("")
    setNotice("")
    try {
      await saleShortlist.add(farmId, currentId, ids)
      setChecked(new Set())
      setSalePage(1)
      setSaleAttempt(value => value + 1)
      setNotice(ids.length === 1 ? "Se agregó 1 animal a la lista de venta." : `Se agregaron ${ids.length} animales a la lista de venta.`)
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "No se pudo guardar la selección.")
    } finally {
      setSaving(false)
    }
  }

  async function removeCandidate(animalId: string) {
    if (saving) return
    setSaving(true)
    setSaveError("")
    setNotice("")
    try {
      await saleShortlist.remove(farmId, animalId)
      setCandidates(previous => previous?.filter(row => row.animalId !== animalId) ?? null)
      setSaleAttempt(value => value + 1)
      setNotice("Se quitó el animal de la lista de venta.")
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "No se pudo quitar el animal.")
    } finally {
      setSaving(false)
    }
  }

  return <div className="cria-overview">
    <section className="panel cria-section" aria-labelledby="cria-work-title">
      <header className="cria-section-header">
        <h3 id="cria-work-title">{showSaleList ? "Lista de venta" : "Resultados de tacto"}</h3>
        <div className="cria-actions">
          <button type="button" className="secondary-button" disabled={saving} onClick={() => setShowSaleList(value => !value)}>
            {showSaleList ? "Volver al tacto" : `Lista de venta${candidates ? ` (${candidates.length})` : ""}`}
          </button>
        </div>
      </header>

      {saveError && <p className="form-error" role="alert">{saveError}</p>}
      {notice && <p role="status">{notice}</p>}
      {saleError && <div className="data-error" role="alert">{saleError}
        <button className="secondary-button" type="button" onClick={() => setSaleAttempt(value => value + 1)}>Reintentar lista</button>
      </div>}

      {showSaleList ? <>
        <p>Selección para evaluar o apartar. La venta y la salida se registran por separado.</p>
        {!candidates ? !saleError && <p role="status">Cargando lista de venta…</p> : <div className="table-wrap">
          <table className="data-table" aria-label="Animales seleccionados para venta">
            <thead><tr><th scope="col">Caravana</th><th scope="col">EID</th><th scope="col">Agregado el</th><th scope="col">Acción</th></tr></thead>
            <tbody>
              {candidates.slice((currentSalePage - 1) * pageSize, currentSalePage * pageSize).map(row => <tr key={row.animalId}>
                <td>{row.tag || "—"}</td><td>{row.eid || "—"}</td><td>{formatLivestockDate(row.selectedAt)}</td>
                <td><button type="button" className="table-action" disabled={saving}
                  aria-label={`Quitar caravana ${row.tag || row.eid} de la lista`} onClick={() => void removeCandidate(row.animalId)}>Quitar</button></td>
              </tr>)}
              {!candidates.length && <tr><td colSpan={4}>Todavía no hay animales en la lista.</td></tr>}
            </tbody>
          </table>
        </div>}
        <Pagination page={currentSalePage} pages={salePages} onChange={setSalePage}/>
      </> : <>
        {resultError ? <div className="data-error" role="alert">{resultError}
          <button type="button" className="secondary-button" onClick={() => setAttempt(value => value + 1)}>Reintentar</button>
        </div> : results === undefined ? <p role="status">Buscando el último tacto con resultados…</p>
          : !results || !data || !hasDiagnosis ? <div className="cria-missing-results">
            <p>Todavía no hay un tacto con diagnósticos interpretables.</p>
            <Link className="secondary-button" to={worksUrl}>Ver trabajos realizados</Link>
          </div> : <>
              <p className="cria-tacto-date">Último tacto con resultados · {formatLivestockDate(results.session.session_date)}
                {herd && ` · ${herd}`}
              </p>
              <div className="cria-results" aria-label="Resultados del tacto">
                {(["vacia", "prenada", "pendiente"] as const).filter(result => result !== "pendiente" || data.pendiente.length > 0).map(result =>
                  <button key={result} type="button" className="cria-result" disabled={saving}
                    aria-pressed={selected === result && !pregnancyGroup}
                    onClick={() => changeResult(selected === result && !pregnancyGroup ? undefined : result)}>
                    <strong>{data[result].length}</strong><span>{resultLabels[result]}</span>
                  </button>)}
              </div>
              {showPregnancyGroups && <div className="cria-pregnancy-groups" role="group" aria-label="Desglose de preñadas">
                {(Object.keys(pregnancyLabels) as PregnancyGroup[]).filter(group => group !== "sin_detalle" || pregnancyCounts.sin_detalle > 0).map(group =>
                  <button key={group} type="button" className="secondary-button" disabled={saving}
                    aria-pressed={pregnancyGroup === group} onClick={() => changeResult(pregnancyGroup === group ? undefined : "prenada", pregnancyGroup === group ? undefined : group)}>
                    {pregnancyLabels[group]} <strong>{pregnancyCounts[group]}</strong>
                  </button>)}
              </div>}
              {selected && <>
              <div className="cria-selection-heading">
                <h4>{resultLabel}</h4>
                {selectForSale && checked.size > 0 && <button type="button" className="primary-button" disabled={saving}
                  onClick={() => void addCandidates()}>{saving ? "Guardando…" : `Agregar a lista de venta (${checked.size})`}</button>}
              </div>
              {selected === "pendiente" && <div className="cria-missing-results">
                {missing > 0 && <p><strong>{missing} sin dato.</strong> Consultá la planilla de la jornada si necesitás recuperar esos resultados.</p>}
                {data.pendiente.length > missing && <p><strong>{data.pendiente.length - missing} con valores ambiguos o contradictorios.</strong> Compará el registro original de cada caravana con la planilla de la jornada.</p>}
              </div>}
              <div className="table-wrap"><table className="data-table" aria-label={resultLabel}>
                <thead><tr>{selectForSale && <th scope="col">Selección</th>}<th scope="col">Caravana</th><th scope="col">EID</th><th scope="col">Registro original</th></tr></thead>
                <tbody>
                  {animals.slice((page - 1) * pageSize, page * pageSize).map(row => <tr key={row.id}>
                    {selectForSale && <td>{inSaleList.has(row.id) ? "En lista" :
                      <input type="checkbox" aria-label={`Seleccionar caravana ${row.tag || row.eid}`}
                        checked={checked.has(row.id)} disabled={saving} onChange={event => {
                          const isChecked = event.target.checked
                          setChecked(previous => {
                            const next = new Set(previous)
                            if (isChecked) next.add(row.id)
                            else next.delete(row.id)
                            return next
                          })
                        }}/>}</td>}
                    <td>{row.tag || "—"}</td><td>{row.eid || "—"}</td><td>{row.recorded || "Gestación sin registrar"}</td>
                  </tr>)}
                  {!animals.length && <tr><td colSpan={selectForSale ? 4 : 3}>No hay animales en este grupo.</td></tr>}
                </tbody>
              </table></div>
              <Pagination page={page} pages={pages} onChange={setPage}/>
              </>}
          </>}
      </>}
    </section>
  </div>
}

function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange(page: number): void }) {
  if (pages <= 1) return null
  return <nav className="animal-pagination" aria-label="Paginación de animales">
    <button type="button" className="secondary-button" disabled={page === 1} onClick={() => onChange(page - 1)}>Anterior</button>
    <span>Página {page} de {pages}</span>
    <button type="button" className="secondary-button" disabled={page === pages} onClick={() => onChange(page + 1)}>Siguiente</button>
  </nav>
}
