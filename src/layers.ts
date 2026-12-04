import { randomUUID } from 'node:crypto'
import { RequestError } from './http.js'

type Point = [number, number]
type Base = { id: string, name: string }
type Graphic = Base & { x: number, y: number, fill: string }
type Box = Graphic & { kind: 'rect' | 'ellipse', width: number, height: number }
type Path = Graphic & { kind: 'path', points: Point[], closed: boolean, stroke: string }
type Text = Graphic & { kind: 'text', text: string, size: number }
type Group = Base & { kind: 'group', children: Layer[] }
export type Layer = Box | Path | Text | Group

function invalid(message: string) {
  return new RequestError(422, 'INVALID_LAYER', message)
}

function number(input: unknown, fallback: number, min: number, max: number) {
  if (input === undefined) return fallback
  const value = typeof input === 'number' || (typeof input === 'string' && input.trim()) ? Number(input) : NaN
  if (!Number.isFinite(value) || value < min || value > max) throw invalid(`Enter a value between ${min} and ${max}.`)
  return value
}

function name(input: unknown, fallback: string) {
  if (input === undefined) return fallback
  if (typeof input !== 'string' || !input.trim() || input.length > 120) throw invalid('Enter a layer name of 1–120 characters.')
  return input.trim()
}

function color(input: unknown, fallback: string) {
  if (input === undefined) return fallback
  if (typeof input !== 'string' || !/^(none|#[a-f0-9]{6})$/i.test(input)) {
    throw invalid('Use a six-digit hex color or none.')
  }
  return input.toLowerCase()
}

function readPoints(input: unknown, previous?: Point[]) {
  if (input === undefined && previous) return previous
  const data: unknown = typeof input === 'string'
    ? input.trim().split(/\n/).map(line => line.trim().split(','))
    : input
  if (!Array.isArray(data) || data.length < 2 || data.length > 128) throw invalid('A path requires 2–128 points.')
  return data.map((entry: unknown): Point => {
    if (!Array.isArray(entry) || entry.length !== 2 || entry.includes(undefined)) throw invalid('Enter each point as x,y.')
    return [number(entry[0], 0, -8192, 8192), number(entry[1], 0, -8192, 8192)]
  })
}

function graphic(fields: Record<string, unknown>, previous?: Exclude<Layer, Group>): Exclude<Layer, Group> {
  const kind = previous?.kind ?? fields.kind
  const base = {
    id: previous?.id ?? randomUUID(),
    name: name(fields.name, previous?.name ?? 'Graphic'),
    x: number(fields.x, previous?.x ?? 24, -8192, 8192),
    y: number(fields.y, previous?.y ?? 24, -8192, 8192),
    fill: color(fields.fill, previous?.fill ?? (kind === 'path' ? 'none' : '#465ccc')),
  }
  if (kind === 'rect' || kind === 'ellipse') {
    const box = previous?.kind === kind ? previous : undefined
    return { ...base, kind, width: number(fields.width, box?.width ?? 120, 1, 4096),
      height: number(fields.height, box?.height ?? 80, 1, 4096) }
  }
  if (kind === 'path') {
    const path = previous?.kind === kind ? previous : undefined
    return { ...base, kind, points: readPoints(fields.points, path?.points),
      closed: fields.closed === undefined ? path?.closed ?? false : fields.closed === true || fields.closed === 'on',
      stroke: color(fields.stroke, path?.stroke ?? '#465ccc') }
  }
  if (kind === 'text') {
    const text = fields.text ?? (previous?.kind === kind ? previous.text : 'Text')
    if (typeof text !== 'string' || text.length > 2000) throw invalid('Keep text within 2,000 characters.')
    return { ...base, kind, text, size: number(fields.size, previous?.kind === kind ? previous.size : 20, 6, 256) }
  }
  throw invalid('Choose a rectangle, ellipse, path or text layer.')
}

export function frameLayers(document: string): Layer[] {
  return JSON.parse(document) as Layer[]
}

export function copyLayerDocument(layers: Layer[]): string {
  function duplicate(layer: Layer): Layer {
    const id = randomUUID()
    return layer.kind === 'group' ? { ...layer, id, children: layer.children.map(duplicate) } : { ...layer, id }
  }
  return JSON.stringify(layers.map(duplicate))
}

function find(layers: Layer[], id: unknown): { siblings: Layer[], index: number, layer: Layer } | undefined {
  for (const [index, layer] of layers.entries()) {
    if (layer.id === id) return { siblings: layers, index, layer }
    if (layer.kind === 'group') {
      const match = find(layer.children, id)
      if (match) return match
    }
  }
  return undefined
}

function checkSize(layers: Layer[], depth = 0): number {
  if (depth > 12) throw invalid('Groups can nest up to 12 levels.')
  return layers.reduce((total, layer) => total + 1 + (layer.kind === 'group' ? checkSize(layer.children, depth + 1) : 0), 0)
}

export function changeLayerDocument(document: string, fields: Record<string, unknown>): string {
  const layers = frameLayers(document)
  if (fields.operation === 'add') {
    const parent = fields.parent === undefined ? undefined : find(layers, fields.parent)?.layer
    if (fields.parent !== undefined && parent?.kind !== 'group') throw invalid('Choose an existing group.')
    const destination = parent?.kind === 'group' ? parent.children : layers
    destination.push(graphic(fields))
  } else if (fields.operation === 'group') {
    const ids: unknown[] = Array.isArray(fields.layers) ? fields.layers :
      typeof fields.layers === 'string' ? fields.layers.split(',') : []
    if (ids.length < 2 || ids.length > 150 || new Set(ids).size !== ids.length) throw invalid('Select two or more sibling layers.')
    const parent = find(layers, ids[0])?.siblings
    if (!parent) throw invalid('The selected layers are unavailable.')
    const selected = new Set(ids)
    const children = parent.filter(layer => selected.has(layer.id))
    if (children.length !== ids.length) throw invalid('Only sibling layers can be grouped.')
    const first = parent.findIndex(layer => selected.has(layer.id))
    const retained = parent.filter(layer => !selected.has(layer.id))
    retained.splice(first, 0, { id: randomUUID(), kind: 'group', name: name(fields.name, 'Group'), children })
    parent.splice(0, parent.length, ...retained)
  } else {
    const target = find(layers, fields.layer)
    if (!target) throw new RequestError(404, 'LAYER_UNAVAILABLE', 'This layer is unavailable.')
    const { siblings, layer, index } = target
    switch (fields.operation) {
      case 'edit':
        siblings[index] = layer.kind === 'group' ? { ...layer, name: name(fields.name, layer.name) } : graphic(fields, layer)
        break
      case 'ungroup':
        if (layer.kind !== 'group') throw invalid('Choose a group.')
        siblings.splice(index, 1, ...layer.children)
        break
      case 'delete':
        siblings.splice(index, 1)
        break
      case 'raise':
      case 'lower': {
        const next = index + (fields.operation === 'raise' ? 1 : -1)
        if (next >= 0 && next < siblings.length) {
          siblings.splice(index, 1)
          siblings.splice(next, 0, layer)
        }
        break
      }
      default:
        throw invalid('Choose a valid layer operation.')
    }
  }
  if (checkSize(layers) > 150) throw invalid('Each frame can hold up to 150 layers.')
  const result = JSON.stringify(layers)
  if (Buffer.byteLength(result) > 96 * 1024) throw invalid('The structured layers exceed 96 KiB.')
  return result
}

function escapeText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export function layerOverlay(document: string, page = false) {
  const layers = frameLayers(document)
  function draw(layer: Layer): string {
    if (layer.kind === 'group') return `<g>${layer.children.map(draw).join('')}</g>`
    switch (layer.kind) {
      case 'rect':
        return `<rect x="${layer.x}" y="${layer.y}" width="${layer.width}" height="${layer.height}" fill="${layer.fill}"/>`
      case 'ellipse':
        return `<ellipse cx="${layer.x + layer.width / 2}" cy="${layer.y + layer.height / 2}"
          rx="${layer.width / 2}" ry="${layer.height / 2}" fill="${layer.fill}"/>`
      case 'path':
        return `<path transform="translate(${layer.x} ${layer.y})" d="M${layer.points.map(point => point.join(' ')).join(' L')}${layer.closed ? ' Z' : ''}"
          fill="${layer.closed ? layer.fill : 'none'}" stroke="${layer.stroke}" stroke-width="2"/>`
      case 'text':
        return `<text x="${layer.x}" y="${layer.y}" dominant-baseline="hanging" fill="${layer.fill}" font-size="${layer.size}">${escapeText(layer.text)}</text>`
    }
  }
  if (!layers.length) return ''
  const artwork = layers.map(draw).join('')
  if (page) return `<svg class="page-layer-artwork" aria-hidden="true"><g>${artwork}</g></svg>`
  return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true"
    style="position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none">${artwork}</svg>`
}

export function layerBounds(document: string, includeOrigin = true) {
  const bounds = includeOrigin ? [0, 0, 0, 0] : [Infinity, Infinity, -Infinity, -Infinity]
  function include(x: number, y: number, width: number, height: number) {
    bounds[0] = Math.min(bounds[0]!, x)
    bounds[1] = Math.min(bounds[1]!, y)
    bounds[2] = Math.max(bounds[2]!, x + width)
    bounds[3] = Math.max(bounds[3]!, y + height)
  }
  function visit(layer: Layer) {
    if (layer.kind === 'group') layer.children.forEach(visit)
    else if (layer.kind === 'path') layer.points.forEach(([x, y]) => include(layer.x + x, layer.y + y, 0, 0))
    else if (layer.kind === 'text') include(layer.x, layer.y, layer.size * Math.min(120, layer.text.length), layer.size)
    else include(layer.x, layer.y, layer.width, layer.height)
  }
  frameLayers(document).forEach(visit)
  return bounds
}

export function enclosePageLayers(document: string, selection: unknown) {
  const layers = frameLayers(document)
  const ids: unknown[] = Array.isArray(selection) ? selection : typeof selection === 'string' ? selection.split(',') : []
  const selectedIds = new Set(ids)
  const selected = layers.filter(layer => selectedIds.has(layer.id))
  if (!selected.length || selected.length !== ids.length) throw invalid('Choose existing page layers.')
  const [left, top, right, bottom] = layerBounds(JSON.stringify(selected), false)
  const x = Math.max(-8192, left! - 2)
  const y = Math.max(-8192, top! - 2)
  function relocate(layer: Layer): Layer {
    if (layer.kind === 'group') return { ...layer, children: layer.children.map(relocate) }
    if (layer.kind === 'path') {
      return { ...layer, x: 0, y: 0, points: layer.points.map(([px, py]) => [layer.x + px - x, layer.y + py - y]) }
    }
    return { ...layer, x: layer.x - x, y: layer.y - y }
  }
  return {
    bounds: { x, y, width: right! - x + 2, height: bottom! - y + 2 },
    selected: JSON.stringify(selected.map(relocate)),
    remaining: JSON.stringify(layers.filter(layer => !selectedIds.has(layer.id))),
  }
}
