import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type PointerEvent } from "react"
import { Minus, Plus } from "lucide-react"
import { AppSelect } from "@/components/ui/AppSelect"
import { PageHeader } from "@/components/ui/Presentation"
import { supabase } from "@/lib/supabase"
import satellite from "./la-armonia-satellite.jpg"
import "./establishment-map.css"

type Point = [number, number]
type Lot = { number: number; name: string; hectares: string; points: Point[] }
type Mill = { number: number; name: string; point: Point }
type Features = { lots: Lot[]; mills: Mill[] }
type SavedPin = { id: string; x: number; y: number; name: string; note: string }
type Draft = SavedPin & { existing: boolean }
type MapState = { features: Features; canManage: boolean; pins: SavedPin[] }

const mapWidth = 980
const mapHeight = 930
// The original pin coordinate system starts 15 px right and 20 px below the wider image.
const image = { x: -15, y: -20, width: 1500, height: 1300 }
type View = { x: number; y: number; width: number }

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function frame(view: View, aspect: number): View {
  const maximum = Math.min(image.width, image.height * aspect)
  const width = clamp(view.width, maximum / 9, maximum)
  return {
    width,
    x: clamp(view.x, image.x, image.x + image.width - width),
    y: clamp(view.y, image.y, image.y + image.height - width / aspect),
  }
}

function zoomAround(view: View, aspect: number, scale: number, anchor: Point): View {
  const width = frame({ ...view, width: view.width * scale }, aspect).width
  const factor = width / view.width
  return frame({
    width,
    x: anchor[0] - (anchor[0] - view.x) * factor,
    y: anchor[1] - (anchor[1] - view.y) * factor,
  }, aspect)
}
const pinColumns = "id,x,y,name,note"

async function loadMap(farmId: string, signal: AbortSignal): Promise<MapState | null> {
  if (!supabase) return null
  const client = supabase
  const map = await client.from("farm_maps").select("features").eq("farm_id", farmId).abortSignal(signal).maybeSingle()
  if (map.error) throw map.error
  if (!map.data) return null
  const [permission, pins] = await Promise.all([
    client.rpc("can_manage_farm", { target_farm_id: farmId }).abortSignal(signal),
    client.from("farm_map_pins").select(pinColumns).eq("farm_id", farmId).order("created_at").abortSignal(signal),
  ])
  if (permission.error) throw permission.error
  if (pins.error) throw pins.error
  return { features: map.data.features as Features, canManage: permission.data === true, pins: pins.data }
}

export function EstablishmentHome({ farmId }: { farmId: string }) {
  const [state, setState] = useState<MapState | null>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void loadMap(farmId, controller.signal).then(result => {
      if (!controller.signal.aborted) setState(result)
    }).catch(() => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => controller.abort()
  }, [farmId, retry])

  return <>
    <div className="compact-list-heading"><PageHeader title="Inicio"/></div>
    {error ? <div role="alert" className="data-error">No pudimos cargar el mapa.{" "}
      <button type="button" className="secondary-button" onClick={() => { setError(false); setRetry(value => value + 1) }}>Reintentar</button>
    </div> : state === undefined ? <p role="status">Cargando mapa…</p> :
      state ? <EstablishmentMap farmId={farmId} initial={state}/> : <p>Este establecimiento todavía no tiene un mapa cargado.</p>}
  </>
}

function EstablishmentMap({ farmId, initial }: { farmId: string; initial: MapState }) {
  const [pins, setPins] = useState(initial.pins)
  const [showLots, setShowLots] = useState(true)
  const [showMills, setShowMills] = useState(true)
  const [placing, setPlacing] = useState(false)
  const [cursor, setCursor] = useState<Point>([mapWidth / 2, mapHeight / 2])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [selection, setSelection] = useState("")
  const [aspect, setAspect] = useState(1)
  const [camera, setCamera] = useState<View | null>(null)
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState("")
  const [notice, setNotice] = useState("")
  const mapRef = useRef<SVGSVGElement>(null)
  const { lots, mills } = initial.features
  const lot = showLots ? lots.find(item => selection === "lot-" + item.number) : undefined
  const mill = showMills ? mills.find(item => selection === "mill-" + item.number) : undefined
  const pin = pins.find(item => selection === item.id)
  const drag = useRef<{ id: number; x: number; y: number; view: View; scale: number; moved: boolean } | null>(null)
  const skipClick = useRef(false)
  const overview = useMemo(() => {
    const points = [...lots.flatMap(item => item.points), ...mills.map(item => item.point)]
    if (!points.length) return frame({ x: 0, y: 0, width: mapWidth }, aspect)
    const xs = points.map(([x]) => x)
    const ys = points.map(([, y]) => y)
    const minX = Math.min(...xs) - 36
    const minY = Math.min(...ys) - 36
    const width = Math.max(...xs) + 36 - minX
    const height = Math.max(...ys) + 36 - minY
    const fittedWidth = Math.max(width, height * aspect)
    return frame({ width: fittedWidth, x: minX + (width - fittedWidth) / 2,
      y: minY + (height - fittedWidth / aspect) / 2 }, aspect)
  }, [lots, mills, aspect])
  const view = camera ? frame(camera, aspect) : overview
  const viewHeight = view.width / aspect

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width > 0 && height > 0) setAspect(width / height)
    })
    observer.observe(map)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    function wheel(event: WheelEvent) {
      if (placing || !map) return
      const matrix = map.getScreenCTM()
      if (!matrix) return
      event.preventDefault()
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
      const scale = event.deltaY < 0 ? 0.85 : 1 / 0.85
      setCamera(current => zoomAround(current ? frame(current, aspect) : overview, aspect, scale, [point.x, point.y]))
    }
    map.addEventListener("wheel", wheel, { passive: false })
    return () => map.removeEventListener("wheel", wheel)
  }, [aspect, overview, placing])

  function changeZoom(scale: number) {
    setCamera(zoomAround(view, aspect, scale, [view.x + view.width / 2, view.y + viewHeight / 2]))
  }

  function startDrag(event: PointerEvent<SVGSVGElement>) {
    if (placing || event.button !== 0 || !event.isPrimary) return
    skipClick.current = false
    const bounds = event.currentTarget.getBoundingClientRect()
    if (!bounds.width) return
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view, scale: view.width / bounds.width, moved: false }
  }

  function moveDrag(event: PointerEvent<SVGSVGElement>) {
    const start = drag.current
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!start.moved) {
      if (Math.hypot(dx, dy) < 5) return
      event.currentTarget.setPointerCapture(event.pointerId)
      start.moved = true
      skipClick.current = true
      setDragging(true)
    }
    setCamera(frame({ ...start.view, x: start.view.x - dx * start.scale, y: start.view.y - dy * start.scale }, aspect))
  }

  function endDrag(event: PointerEvent<SVGSVGElement>) {
    if (drag.current?.id !== event.pointerId) return
    drag.current = null
    setDragging(false)
  }

  function selectFromList(key: string) {
    setSelection(key)
    if (!key || placing) return
    const chosenLot = lots.find(item => key === "lot-" + item.number)
    const chosenMill = mills.find(item => key === "mill-" + item.number)
    const chosenPin = pins.find(item => key === item.id)
    const center = chosenLot ? chosenLot.points.reduce<Point>((total, [x, y]) =>
      [total[0] + x / chosenLot.points.length, total[1] + y / chosenLot.points.length], [0, 0])
      : chosenMill?.point ?? (chosenPin ? [chosenPin.x, chosenPin.y] : undefined)
    if (center) setCamera(frame({ width: view.width, x: center[0] - view.width / 2, y: center[1] - viewHeight / 2 }, aspect))
  }

  function startPin() {
    skipClick.current = false
    const inside = view.x < mapWidth && view.y < mapHeight && view.x + view.width > 0 && view.y + viewHeight > 0
    const target = inside ? view : overview
    if (!inside) setCamera(null)
    setCursor([(Math.max(0, target.x) + Math.min(mapWidth, target.x + target.width)) / 2,
      (Math.max(0, target.y) + Math.min(mapHeight, target.y + target.width / aspect)) / 2])
    setNotice("")
    setPlacing(true)
    mapRef.current?.focus()
  }

  function placePin(x: number, y: number) {
    if (x < 0 || x > mapWidth || y < 0 || y > mapHeight) {
      setNotice("Elegí un punto dentro del área del establecimiento.")
      return
    }
    setNotice("")
    setDraft({ id: crypto.randomUUID(), x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, name: "", note: "", existing: false })
    setSaveError("")
    setPlacing(false)
  }

  function handleMapClick(event: MouseEvent<SVGSVGElement>) {
    if (!placing) return
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) return
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    placePin(point.x, point.y)
  }

  async function savePin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !draft || saving || !draft.name.trim()) return
    const client = supabase
    setSaving(true)
    setSaveError("")
    const changes = { name: draft.name.trim(), note: draft.note.trim() }
    try {
      let result = draft.existing
        ? await client.from("farm_map_pins").update(changes).eq("farm_id", farmId).eq("id", draft.id).select(pinColumns).single()
        : await client.from("farm_map_pins").insert({ id: draft.id, farm_id: farmId, x: draft.x, y: draft.y, ...changes }).select(pinColumns).single()
      if (!draft.existing && result.error?.code === "23505") {
        result = await client.from("farm_map_pins").select(pinColumns).eq("farm_id", farmId).eq("id", draft.id).single()
      }
      if (result.error || !result.data) throw result.error
      const saved = result.data
      setPins(current => current.some(item => item.id === saved.id) ? current.map(item => item.id === saved.id ? saved : item) : [...current, saved])
      setSelection(saved.id)
      setDraft(null)
      setNotice("Pin guardado.")
    } catch {
      setSaveError("No pudimos guardar el pin. Volvé a intentar.")
    } finally {
      setSaving(false)
    }
  }

  return <article className="panel establishment-map">
    <div className="establishment-map-toolbar">
      <h2>Mapa del establecimiento</h2>
      {initial.canManage && <button type="button" className="primary-button" onClick={startPin} disabled={placing || !!draft}><Plus size={17}/> Agregar pin</button>}
    </div>
    <div className="establishment-map-toolbar">
      <label><input type="checkbox" checked={showLots} onChange={event => setShowLots(event.target.checked)}/> Potreros</label>
      <label><input type="checkbox" checked={showMills} onChange={event => setShowMills(event.target.checked)}/> Molinos</label>
      <AppSelect aria-label="Seleccionar un elemento del mapa" value={lot || mill || pin ? selection : ""} onChange={event => selectFromList(event.target.value)}>
        <option value="">Ir a un elemento</option>
        {showLots && <optgroup label="Potreros">{lots.map(item => <option key={item.number} value={"lot-" + item.number}>{item.number} · {item.name}</option>)}</optgroup>}
        {showMills && <optgroup label="Molinos">{mills.map(item => <option key={item.number} value={"mill-" + item.number}>Molino {item.number}{item.name && " · " + item.name}</option>)}</optgroup>}
        {pins.length > 0 && <optgroup label="Pines">{pins.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>}
      </AppSelect>
      <button type="button" className="secondary-button" aria-label="Acercar mapa" onClick={() => changeZoom(.75)} disabled={placing}><Plus size={17}/></button>
      <button type="button" className="secondary-button" aria-label="Alejar mapa" onClick={() => changeZoom(1 / .75)} disabled={placing}><Minus size={17}/></button>
      <button type="button" className="secondary-button" onClick={() => setCamera(null)} disabled={placing}>Vista general</button>
    </div>
    {placing && <div className="establishment-map-toolbar">
      <p role="status">Elegí un punto en el mapa. Con teclado, usá las flechas y Enter.</p>
      <button type="button" className="secondary-button" onClick={() => setPlacing(false)}>Cancelar</button>
    </div>}
    <svg ref={mapRef} className={placing ? "is-placing" : dragging ? "is-dragging" : undefined}
      viewBox={[view.x, view.y, view.width, viewHeight].join(" ")} tabIndex={0}
      aria-label="Mapa satelital. Usá las flechas para moverlo y más o menos para cambiar el zoom."
      onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
      onPointerCancel={endDrag} onLostPointerCapture={endDrag}
      onClickCapture={event => { if (skipClick.current) { event.stopPropagation(); skipClick.current = false } }}
      onClick={handleMapClick} onKeyDown={event => {
        if (placing && event.key === "Enter") { event.preventDefault(); placePin(...cursor); return }
        if (placing && event.key === "Escape") { setPlacing(false); return }
        if (!placing && (event.key === "+" || event.key === "=" || event.key === "-")) {
          event.preventDefault()
          changeZoom(event.key === "-" ? 1 / .75 : .75)
          return
        }
        const movement: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
        const step = movement[event.key]
        if (!step) return
        event.preventDefault()
        if (placing) {
          setCursor(([x, y]) => [clamp(x + step[0] * 10, Math.max(0, view.x), Math.min(mapWidth, view.x + view.width)),
            clamp(y + step[1] * 10, Math.max(0, view.y), Math.min(mapHeight, view.y + viewHeight))])
        } else {
          const distance = view.width * .12
          setCamera(frame({ ...view, x: view.x + step[0] * distance, y: view.y + step[1] * distance }, aspect))
        }
      }}>
      <image href={satellite} x={image.x} y={image.y} width={image.width} height={image.height}/>
      {showLots && lots.map(item => <polygon key={item.number} className="map-lot" data-selected={lot === item}
        points={item.points.map(point => point.join(",")).join(" ")} onClick={() => { if (!placing) setSelection("lot-" + item.number) }}>
        <title>{item.name}</title>
      </polygon>)}
      {showMills && mills.map(item => <g key={item.number} className="map-mill" data-selected={mill === item}
        transform={`translate(${item.point.join(" ")})`} onClick={() => { if (!placing) setSelection("mill-" + item.number) }}>
        <title>Molino {item.number}</title><circle r="13"/><text y="1">{item.number}</text>
      </g>)}
      {pins.map(item => <circle key={item.id} className="map-pin" data-selected={pin === item} cx={item.x} cy={item.y} r="10"
        onClick={() => { if (!placing) setSelection(item.id) }}><title>{item.name}</title></circle>)}
      {placing && <circle className="map-cursor" cx={cursor[0]} cy={cursor[1]} r="9"/>}
      {draft && !draft.existing && <circle className="map-pin" cx={draft.x} cy={draft.y} r="10"/>}
    </svg>
    <div className="establishment-map-detail" aria-live="polite">
      {lot && <><strong>Potrero {lot.number} · {lot.name}</strong><span>{lot.hectares} ha según el plano</span></>}
      {mill && <><strong>Molino {mill.number}{mill.name && " · " + mill.name}</strong><span>Ubicación aproximada</span></>}
      {pin && <><strong>{pin.name}</strong>{pin.note && <span>{pin.note}</span>}
        {initial.canManage && <button type="button" className="secondary-button" disabled={!!draft || placing} onClick={() => {
          setSaveError(""); setNotice(""); setDraft({ ...pin, existing: true })
        }}>Editar pin</button>}</>}
      {!lot && !mill && !pin && <span>Seleccioná un potrero, un molino o un pin.</span>}
      {notice && <span role="status">{notice}</span>}
    </div>
    {draft && <form className="establishment-map-form" onSubmit={savePin}>
      <h3>{draft.existing ? "Editar pin" : "Nuevo pin"}</h3>
      <label>Nombre<input required autoFocus maxLength={100} value={draft.name} disabled={saving}
        onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
      <label>Nota<textarea maxLength={1000} value={draft.note} disabled={saving}
        onChange={event => setDraft({ ...draft, note: event.target.value })}/></label>
      {saveError && <p role="alert">{saveError}</p>}
      <div className="establishment-map-toolbar">
        <button type="button" className="secondary-button" disabled={saving} onClick={() => setDraft(null)}>Cancelar</button>
        <button className="primary-button" disabled={saving || !draft.name.trim()}>{saving ? "Guardando…" : "Guardar pin"}</button>
      </div>
    </form>}
    <small>Contornos y molinos aproximados según los planos de La Armonía. Imagen © Esri, World Imagery.</small>
  </article>
}
