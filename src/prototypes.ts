import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'
import { frameLayers, locateLayer } from './layers.js'
import type { Canvas } from './canvases.js'

const actions = ['navigate', 'overlay', 'back', 'close', 'link', 'scroll'] as const
type Action = typeof actions[number]
type Hotspot = {
  id: string, frame: string, layer: string | null, label: string, trigger: 'click' | 'key' | 'delay',
  action: Action, target: string | null, url: string | null, delay: number, key: string, dismiss: boolean, transition?: 'instant' | 'fade',
}
type Screen = { id: string, page: string, title: string, revision: number, layers: string }
type Graph = { revision: number, starts: Record<string, string>, hotspots: Hotspot[] }

function graph(database: DatabaseSync, canvas: string): Graph {
  const stored = database.prepare('SELECT revision, starts, hotspots FROM canvas_prototypes WHERE canvas_id = ?').get(canvas)
  return stored ? { revision: Number(stored.revision), starts: JSON.parse(String(stored.starts)), hotspots: JSON.parse(String(stored.hotspots)) }
    : { revision: 0, starts: {}, hotspots: [] }
}

function screens(database: DatabaseSync, canvas: string) {
  return database.prepare(`
    SELECT f.id, p.id AS page, f.title, f.revision, f.layer_document AS layers
    FROM frames f JOIN pages p ON p.canvas_id = f.canvas_id AND p.id = f.page_id
    WHERE f.canvas_id = ? AND f.hidden = 0 AND p.archived = 0 ORDER BY p.position, f.rowid
  `).all(canvas) as Screen[]
}

function availableLayer(screen: Screen, id: string | null) {
  if (id === null) return true
  const place = locateLayer(frameLayers(screen.layers), id)
  return Boolean(place && !place.layer.hidden && !place.ancestors.some(parent => parent.hidden))
}

export function readPrototype(database: DatabaseSync, canvas: string, selected: string | null) {
  const state = graph(database, canvas)
  const all = screens(database, canvas)
  const byId = new Map(all.map(frame => [frame.id, frame]))
  const visible = all.map(({ id, page, title, revision }) => ({ id, page, title, revision }))
  const page = selected ?? visible[0]?.page
  const start = page && state.starts[page]
  const initial = start && byId.get(start)?.page === page ? start : visible.find(frame => frame.page === page)?.id ?? visible[0]?.id
  const hotspots = state.hotspots.map(hotspot => {
    const source = byId.get(hotspot.frame)
    const missingTarget = (hotspot.action === 'navigate' || hotspot.action === 'overlay') &&
      (!hotspot.target || !byId.has(hotspot.target))
    return { ...hotspot, broken: !source || !availableLayer(source, hotspot.layer) || missingTarget }
  })
  return { revision: state.revision, start: initial, starts: state.starts, screens: visible, hotspots }
}

function invalid(message: string) {
  throw new RequestError(422, 'INVALID_PROTOTYPE', message)
}

function save(database: DatabaseSync, canvas: string, state: Graph) {
  database.prepare(`
    INSERT INTO canvas_prototypes (canvas_id, revision, starts, hotspots) VALUES (?, ?, ?, ?)
    ON CONFLICT(canvas_id) DO UPDATE SET revision = excluded.revision, starts = excluded.starts, hotspots = excluded.hotspots
  `).run(canvas, state.revision, JSON.stringify(state.starts), JSON.stringify(state.hotspots))
}

export function updatePrototype(database: DatabaseSync, canvas: Canvas, fields: Record<string, unknown>) {
  if (canvas.role !== 'owner' && canvas.role !== 'edit') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot edit this prototype.')
  const state = graph(database, canvas.id)
  if (fields.revision !== state.revision && fields.revision !== String(state.revision)) {
    throw new RequestError(409, 'STALE_PROTOTYPE', 'The prototype changed. Reload before editing.')
  }
  const byId = new Map(screens(database, canvas.id).map(frame => [frame.id, frame]))
  const source = typeof fields.frame === 'string' ? byId.get(fields.frame) : undefined
  if (fields.operation === 'remove') {
    if (!state.hotspots.some(hotspot => hotspot.id === fields.id)) invalid('Choose an existing hotspot.')
    state.hotspots = state.hotspots.filter(hotspot => hotspot.id !== fields.id)
  } else if (fields.operation === 'start') {
    if (!source || source.page !== fields.page) return invalid('Choose a start frame on this page.')
    state.starts[source.page] = source.id
  } else if (fields.operation === 'hotspot') {
    if (!source) return invalid('Choose an available source frame.')
    const action = actions.find(item => item === fields.action)
    const trigger = fields.trigger
    const label = typeof fields.label === 'string' ? fields.label.trim() : ''
    if (!action || !label || label.length > 80 || (trigger !== 'click' && trigger !== 'delay' && trigger !== 'key')) {
      return invalid('Choose a hotspot label, trigger and action.')
    }
    const layer = typeof fields.layer === 'string' && fields.layer ? fields.layer : null
    if (!availableLayer(source, layer)) return invalid('Choose a visible layer in the source frame.')
    const key = typeof fields.key === 'string' ? fields.key.toLowerCase() : ''
    if (trigger === 'key' && !/^[a-z0-9]$/.test(key)) return invalid('Choose a letter or digit.')
    const delay = Number(fields.delay)
    if (trigger === 'delay' && (!Number.isInteger(delay) || delay < 100 || delay > 10_000)) return invalid('Choose a delay of 100–10000 ms.')
    const target = typeof fields.target === 'string' && byId.has(fields.target) ? fields.target : null
    if ((action === 'navigate' || action === 'overlay') && !target) return invalid('Choose a visible destination in this canvas.')
    let url: string | null = null
    if (action === 'link') {
      try {
        const address = typeof fields.url === 'string' && fields.url.length <= 2048 ? new URL(fields.url) : null
        if (address?.protocol === 'https:' && !address.username && !address.password) url = address.href
      } catch {
        // Invalid input is reported below with the same error as an unsupported URL.
      }
      if (!url) return invalid('Enter an HTTPS destination without credentials.')
      if (trigger === 'delay') return invalid('External links require a user action.')
    }
    const index = state.hotspots.findIndex(hotspot => hotspot.id === fields.id)
    if (fields.id && index < 0) return invalid('Choose an existing hotspot.')
    if (index < 0 && state.hotspots.length >= 100) return invalid('Remove a hotspot before adding another.')
    const hotspot: Hotspot = { id: index < 0 ? randomUUID() : state.hotspots[index]!.id, frame: source.id, layer,
      label, trigger, action, target, url, delay: trigger === 'delay' ? delay : 0, key: trigger === 'key' ? key : '',
      dismiss: fields.dismiss === 'on' || fields.dismiss === true, transition: fields.transition === 'fade' ? 'fade' : 'instant' }
    if (index < 0) state.hotspots.push(hotspot)
    else state.hotspots[index] = hotspot
  } else invalid('Choose a prototype operation.')
  state.revision++
  save(database, canvas.id, state)
  return state.revision
}

export function copyPrototype(database: DatabaseSync, source: string, destination: string,
  pages: Map<string, string>, frames: Map<string, string>, layers: Map<string, string>) {
  const original = graph(database, source)
  if (!original.revision) return
  const starts: Record<string, string> = {}
  for (const [page, frame] of Object.entries(original.starts)) {
    const mappedPage = pages.get(page), mappedFrame = frames.get(frame)
    if (mappedPage && mappedFrame) starts[mappedPage] = mappedFrame
  }
  const hotspots = original.hotspots.flatMap(hotspot => {
    const frame = frames.get(hotspot.frame)
    if (!frame) return []
    return [{ ...hotspot, id: randomUUID(), frame, layer: hotspot.layer ? layers.get(hotspot.layer) ?? hotspot.layer : null,
      target: hotspot.target ? frames.get(hotspot.target) ?? null : null }]
  })
  if (hotspots.length || Object.keys(starts).length) save(database, destination, { revision: 1, starts, hotspots })
}
