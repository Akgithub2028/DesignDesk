import { randomUUID } from 'node:crypto'
import { RequestError } from './http.js'

type Point = [number, number]
type Base = { id: string, name: string, locked?: boolean, hidden?: boolean }
type Graphic = Base & { x: number, y: number, fill: string, rotation?: number, opacity?: number, stroke?: string, strokeWidth?: number }
type Box = Graphic & { kind: 'rect' | 'ellipse', width: number, height: number, radius?: number }
type Path = Graphic & { kind: 'path', points: Point[], closed: boolean, stroke: string }
type TextStyle = { bold?: boolean, italic?: boolean, underline?: boolean, fill?: string, link?: string }
type TextRun = { text: string, style: TextStyle }
type Alignment = 'start' | 'center' | 'end'
type Text = Graphic & { kind: 'text', text: string, size: number, runs?: TextRun[],
  font?: 'sans-serif' | 'serif' | 'monospace', alignment?: Alignment, list?: 'none' | 'bulleted' | 'numbered' }
type Flow = { direction: 'row' | 'column', gap: number, padding: number, align: Alignment, wrap: number }
type Group = Base & { kind: 'group', children: Layer[], flow?: Flow }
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

function choice<T extends string>(input: unknown, fallback: T, allowed: readonly T[]): T {
  if (input === undefined) return fallback
  const match = allowed.find(value => value === input)
  if (!match) throw invalid('Choose an available style.')
  return match
}

function safeLink(input: unknown): string | undefined {
  if (input === '') return undefined
  if (typeof input !== 'string' || input.length > 2048 || /[\u0000-\u0020\u007f]/.test(input)) {
    throw invalid('Enter an absolute HTTPS link.')
  }
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw invalid('Enter an absolute HTTPS link.')
  }
  if (url.protocol !== 'https:' || url.username || url.password) throw invalid('Enter an absolute HTTPS link.')
  return url.href
}

function textRuns(layer: Text): TextRun[] {
  return layer.runs ?? [{ text: layer.text, style: {} }]
}

function sliceRuns(runs: TextRun[], start: number, end: number): TextRun[] {
  let offset = 0
  const selected: TextRun[] = []
  for (const run of runs) {
    const next = offset + run.text.length
    if (next > start && offset < end) selected.push({
      text: run.text.slice(Math.max(0, start - offset), end - offset),
      style: run.style,
    })
    offset = next
  }
  return selected
}

function mergeRuns(runs: TextRun[]) {
  const result: TextRun[] = []
  for (const run of runs) {
    if (!run.text) continue
    const previous = result.at(-1)
    if (previous && JSON.stringify(previous.style) === JSON.stringify(run.style)) previous.text += run.text
    else result.push({ ...run })
  }
  if (result.length > 240) throw invalid('The text exceeds 240 formatting runs.')
  return result
}

function formatText(layer: Text, fields: Record<string, unknown>): Text {
  const start = number(fields.start, -1, 0, layer.text.length)
  const end = number(fields.end, -1, 0, layer.text.length)
  const segments = new Set([...new Intl.Segmenter().segment(layer.text)].map(segment => segment.index))
  segments.add(layer.text.length)
  if (!segments.has(start) || !segments.has(end) || start >= end) throw invalid('Select a nonempty range of complete characters.')
  const patch: TextStyle = {}
  for (const key of ['bold', 'italic', 'underline'] as const) {
    if (fields[key] !== undefined && fields[key] !== '') {
      patch[key] = choice(fields[key], 'off', ['on', 'off']) === 'on'
    }
  }
  if (fields.runFill !== undefined && fields.runFill !== '') patch.fill = color(fields.runFill, layer.fill)
  if (fields.linkMode === 'clear') patch.link = undefined
  else if (fields.linkMode === 'set' || fields.linkMode === undefined && fields.link !== undefined) {
    if (fields.linkMode === 'set' && !fields.link) throw invalid('Enter an absolute HTTPS link.')
    patch.link = safeLink(fields.link)
  }
  const runs = textRuns(layer)
  return { ...layer, runs: mergeRuns([
    ...sliceRuns(runs, 0, start),
    ...sliceRuns(runs, start, end).map(run => ({ ...run, style: { ...run.style, ...patch } })),
    ...sliceRuns(runs, end, layer.text.length),
  ]) }
}

function editText(layer: Text | undefined, text: string) {
  if (!layer?.runs || text === layer.text) return layer?.runs
  const segmenter = new Intl.Segmenter()
  const before = Array.from(segmenter.segment(layer.text), item => item.segment)
  const after = Array.from(segmenter.segment(text), item => item.segment)
  let first = 0
  while (first < before.length && before[first] === after[first]) first++
  let suffix = 0
  while (suffix < Math.min(before.length, after.length) - first &&
      before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++
  const start = before.slice(0, first).join('').length
  const end = before.slice(0, before.length - suffix).join('').length
  const inserted = after.slice(first, after.length - suffix).join('')
  return mergeRuns([
    ...sliceRuns(layer.runs, 0, start),
    { text: inserted, style: sliceRuns(layer.runs, Math.max(0, start - 1), Math.max(1, start))[0]?.style ?? {} },
    ...sliceRuns(layer.runs, end, layer.text.length),
  ])
}

function groupFlow(fields: Record<string, unknown>, previous?: Flow): Flow | undefined {
  const direction = choice(fields.direction, previous?.direction ?? 'free', ['free', 'row', 'column'])
  if (direction === 'free') return undefined
  return {
    direction,
    gap: number(fields.gap, previous?.gap ?? 8, 0, 512),
    padding: number(fields.padding, previous?.padding ?? 0, 0, 512),
    align: choice(fields.align, previous?.align ?? 'start', ['start', 'center', 'end']),
    wrap: number(fields.wrap, previous?.wrap ?? 0, 0, 4096),
  }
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
    locked: previous?.locked,
    hidden: previous?.hidden,
    x: number(fields.x, previous?.x ?? 24, -8192, 8192),
    y: number(fields.y, previous?.y ?? 24, -8192, 8192),
    fill: color(fields.fill, previous?.fill ?? (kind === 'path' ? 'none' : '#465ccc')),
    rotation: number(fields.rotation, previous?.rotation ?? 0, -360, 360),
    opacity: number(fields.opacity, previous?.opacity ?? 1, 0, 1),
    stroke: color(fields.stroke, previous?.stroke ?? (kind === 'path' ? '#465ccc' : 'none')),
    strokeWidth: number(fields.strokeWidth, previous?.strokeWidth ?? 2, 0, 64),
  }
  if (kind === 'rect' || kind === 'ellipse') {
    const box = previous?.kind === kind ? previous : undefined
    return { ...base, kind, width: number(fields.width, box?.width ?? 120, 1, 4096),
      height: number(fields.height, box?.height ?? 80, 1, 4096),
      radius: kind === 'rect' ? number(fields.radius, box?.radius ?? 0, 0, 2048) : undefined }
  }
  if (kind === 'path') {
    const path = previous?.kind === kind ? previous : undefined
    return { ...base, kind, points: readPoints(fields.points, path?.points),
      closed: fields.closed === undefined ? path?.closed ?? false : fields.closed === true || fields.closed === 'on' }
  }
  if (kind === 'text') {
    const prior = previous?.kind === kind ? previous : undefined
    const value = fields.text ?? prior?.text ?? 'Text'
    if (typeof value !== 'string' || value.length > 2000) throw invalid('Keep text within 2,000 characters.')
    const text = value.replace(/\r\n?/g, '\n')
    return { ...base, kind, text, size: number(fields.size, prior?.size ?? 20, 6, 256),
      runs: editText(prior, text),
      font: choice(fields.font, prior?.font ?? 'sans-serif', ['sans-serif', 'serif', 'monospace'] as const),
      alignment: choice(fields.alignment, prior?.alignment ?? 'start', ['start', 'center', 'end'] as const),
      list: choice(fields.list, prior?.list ?? 'none', ['none', 'bulleted', 'numbered'] as const) }
  }
  throw invalid('Choose a rectangle, ellipse, path or text layer.')
}

export function frameLayers(document: string): Layer[] {
  return JSON.parse(document) as Layer[]
}

export function copyLayerDocument(layers: Layer[], identities?: Map<string, string>, visibleOnly = false): string {
  return JSON.stringify(layers.filter(layer => !visibleOnly || !layer.hidden).map(layer => duplicateLayer(layer, identities, visibleOnly)))
}

function duplicateLayer(layer: Layer, identities?: Map<string, string>, visibleOnly = false): Layer {
  const id = randomUUID()
  identities?.set(layer.id, id)
  return layer.kind === 'group' ? { ...layer, id, children: layer.children.filter(child => !visibleOnly || !child.hidden).map(child => duplicateLayer(child, identities, visibleOnly)) } : { ...layer, id }
}

type LayerLocation = { siblings: Layer[], index: number, layer: Layer, ancestors: Group[] }

export function locateLayer(layers: Layer[], id: unknown, ancestors: Group[] = []): LayerLocation | undefined {
  for (const [index, layer] of layers.entries()) {
    if (layer.id === id) return { siblings: layers, index, layer, ancestors }
    if (layer.kind === 'group') {
      const match = locateLayer(layer.children, id, [...ancestors, layer])
      if (match) return match
    }
  }
  return undefined
}

function missingLayer() {
  return new RequestError(404, 'LAYER_UNAVAILABLE', 'This layer is unavailable.')
}

function lockedLayer() {
  return new RequestError(409, 'LAYER_LOCKED', 'Unlock this layer and its enclosing groups before changing it.')
}

function hasLockedContent(layer: Layer): boolean {
  return Boolean(layer.locked || layer.kind === 'group' && layer.children.some(hasLockedContent))
}

function requireUnlocked(target: LayerLocation, self = true, subtree = false) {
  if (target.ancestors.some(layer => layer.locked) || self && target.layer.locked || subtree && hasLockedContent(target.layer)) {
    throw lockedLayer()
  }
}

function selectionIds(input: unknown) {
  const ids: unknown[] = Array.isArray(input) ? input : typeof input === 'string' && input ? input.split(',') : []
  if (!ids.length || ids.length > 150 || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string')) {
    throw invalid('Select one or more distinct layers.')
  }
  return new Set(ids)
}

function selectedLocations(layers: Layer[], input: unknown) {
  const ids = selectionIds(input)
  const selected: LayerLocation[] = []
  function collect(siblings: Layer[], ancestors: Group[]) {
    for (const [index, layer] of siblings.entries()) {
      if (ids.has(layer.id)) selected.push({ siblings, index, layer, ancestors })
      if (layer.kind === 'group') collect(layer.children, [...ancestors, layer])
    }
  }
  collect(layers, [])
  if (selected.length !== ids.size) throw missingLayer()
  return selected.filter(item => item.ancestors.every(layer => !ids.has(layer.id)))
}

function destinationLayers(layers: Layer[], parent: unknown) {
  if (parent === undefined || parent === '') return { children: layers, trail: [] }
  const target = locateLayer(layers, parent)
  if (!target) throw missingLayer()
  if (target.layer.kind !== 'group') throw invalid('Choose an existing group.')
  requireUnlocked(target)
  return { children: target.layer.children, trail: [...target.ancestors, target.layer] }
}

function clipboardRecord(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('Choose DesignDesk layers copied to the clipboard.')
  return input as Record<string, unknown>
}

function pastedLayers(payload: unknown): Layer[] {
  if (typeof payload !== 'string' || Buffer.byteLength(payload) > 96 * 1024) throw invalid('Clipboard layers must fit within 96 KiB.')
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    throw invalid('Choose DesignDesk layers copied to the clipboard.')
  }
  const record = clipboardRecord(parsed)
  if (record.type !== 'designdesk-layers' || record.version !== 1 || !Array.isArray(record.layers) || !record.layers.length) {
    throw invalid('Choose DesignDesk layers copied to the clipboard.')
  }
  let count = 0
  function read(input: unknown, depth: number): Layer {
    if (++count > 150 || depth > 12) throw invalid('Clipboard layers exceed the document limits.')
    const fields = clipboardRecord(input)
    const flags = { locked: fields.locked === true || undefined, hidden: fields.hidden === true || undefined }
    if (fields.kind === 'group') {
      if (!Array.isArray(fields.children)) throw invalid('A copied group requires a list of children.')
      return { id: randomUUID(), name: name(fields.name, 'Group'), kind: 'group', ...flags,
        flow: fields.flow === undefined ? undefined : groupFlow(clipboardRecord(fields.flow)),
        children: fields.children.map((item: unknown) => read(item, depth + 1)) }
    }
    const item = graphic(fields)
    if (item.kind === 'text' && fields.runs !== undefined) {
      if (!Array.isArray(fields.runs) || fields.runs.length > 240) throw invalid('The copied text has invalid formatting runs.')
      const runs = fields.runs.map((input: unknown): TextRun => {
        const run = clipboardRecord(input)
        const style = clipboardRecord(run.style)
        if (typeof run.text !== 'string' || run.text.length > 2000) throw invalid('The copied text has an invalid run.')
        return { text: run.text, style: {
          bold: style.bold === true || undefined, italic: style.italic === true || undefined,
          underline: style.underline === true || undefined,
          fill: style.fill === undefined ? undefined : color(style.fill, item.fill),
          link: style.link === undefined ? undefined : safeLink(style.link),
        } }
      })
      if (runs.map(run => run.text).join('') !== item.text) throw invalid('The copied runs do not match the layer text.')
      item.runs = mergeRuns(runs)
    }
    return { ...item, ...flags }
  }
  return record.layers.map((item: unknown) => read(item, 0))
}

function checkSize(layers: Layer[], depth = 0): number {
  if (depth > 12) throw invalid('Groups can nest up to 12 levels.')
  return layers.reduce((total, layer) => total + 1 + (layer.kind === 'group' ? checkSize(layer.children, depth + 1) : 0), 0)
}

export function changeLayerDocument(document: string, fields: Record<string, unknown>): string {
  const layers = frameLayers(document)
  if (fields.operation === 'add') {
    destinationLayers(layers, fields.parent).children.push(graphic(fields))
  } else if (fields.operation === 'group') {
    const selected = selectionIds(fields.layers)
    const targets = selectedLocations(layers, fields.layers)
    const parent = targets[0]!.siblings
    if (selected.size < 2 || targets.length !== selected.size || targets.some(target => target.siblings !== parent)) {
      throw invalid('Select two or more sibling layers.')
    }
    targets.forEach(target => requireUnlocked(target, true, true))
    const retained = parent.filter(layer => !selected.has(layer.id))
    retained.splice(targets[0]!.index, 0, {
      id: randomUUID(), kind: 'group', name: name(fields.name, 'Group'), children: targets.map(target => target.layer),
    })
    parent.splice(0, parent.length, ...retained)
  } else if (fields.operation === 'paste') {
    destinationLayers(layers, fields.parent).children.push(...pastedLayers(fields.payload))
  } else if (fields.operation === 'duplicate' || fields.operation === 'reparent' || fields.operation === 'cut') {
    const targets = selectedLocations(layers, fields.layers)
    if (fields.operation === 'duplicate') {
      for (const target of targets.toReversed()) {
        if (target.ancestors.some(layer => layer.locked)) throw lockedLayer()
        target.siblings.splice(target.index + 1, 0, duplicateLayer(target.layer))
      }
    } else {
      targets.forEach(target => requireUnlocked(target, true, true))
      const destination = fields.operation === 'reparent' ? destinationLayers(layers, fields.parent) : undefined
      if (destination?.trail.some(parent => targets.some(target => target.layer.id === parent.id))) {
        throw invalid('A group cannot be moved into its descendants.')
      }
      for (const target of targets.toReversed()) target.siblings.splice(target.index, 1)
      destination?.children.push(...targets.map(target => target.layer))
    }
  } else {
    const target = locateLayer(layers, fields.layer)
    if (!target) throw missingLayer()
    const { siblings, layer, index } = target
    const lockAction = fields.operation === 'lock' || fields.operation === 'unlock'
    requireUnlocked(target, !lockAction, !lockAction && layer.kind === 'group')
    switch (fields.operation) {
      case 'lock':
      case 'unlock':
        siblings[index] = { ...layer, locked: fields.operation === 'lock' }
        break
      case 'hide':
      case 'show':
        siblings[index] = { ...layer, hidden: fields.operation === 'hide' }
        break
      case 'edit':
        siblings[index] = layer.kind === 'group' ?
          { ...layer, name: name(fields.name, layer.name), flow: groupFlow(fields, layer.flow) } : graphic(fields, layer)
        break
      case 'format':
        if (layer.kind !== 'text') throw invalid('Choose a text layer.')
        siblings[index] = formatText(layer, fields)
        break
      case 'ungroup':
        if (layer.kind !== 'group') throw invalid('Choose a group.')
        siblings.splice(index, 1, ...arrange(layer).placements.map(item => moveLayer(item.layer, item.dx, item.dy)))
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
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

type Bounds = { x: number, y: number, width: number, height: number }
type Placement = { layer: Layer, outline: Bounds, dx: number, dy: number }

function outline(bounds: Bounds[]): Bounds {
  if (!bounds.length) return { x: 0, y: 0, width: 0, height: 0 }
  const x = Math.min(...bounds.map(item => item.x))
  const y = Math.min(...bounds.map(item => item.y))
  return { x, y, width: Math.max(...bounds.map(item => item.x + item.width)) - x,
    height: Math.max(...bounds.map(item => item.y + item.height)) - y }
}

function shifted(bounds: Bounds, dx: number, dy: number): Bounds {
  return { ...bounds, x: bounds.x + dx, y: bounds.y + dy }
}

function arrange(group: Group) {
  const placements: Placement[] = group.children.map(layer => ({ layer, outline: measure(layer), dx: 0, dy: 0 }))
  const visible = placements.filter(item => !item.layer.hidden)
  const original = outline(visible.map(item => item.outline))
  if (!group.flow || !placements.length) return { placements, bounds: original }

  const flow = group.flow
  const row = flow.direction === 'row'
  const primary = row ? 'width' : 'height'
  const secondary = row ? 'height' : 'width'
  let cross = flow.padding
  let line: Placement[] = []
  let lineSize = 0

  function completeLine() {
    if (!line.length) return
    const breadth = Math.max(...line.map(item => item.outline[secondary]))
    let cursor = flow.padding
    for (const item of line) {
      const free = breadth - item.outline[secondary]
      const alignment = flow.align === 'center' ? free / 2 : flow.align === 'end' ? free : 0
      item.dx = original.x + (row ? cursor : cross + alignment) - item.outline.x
      item.dy = original.y + (row ? cross + alignment : cursor) - item.outline.y
      cursor += item.outline[primary] + flow.gap
    }
    cross += breadth + flow.gap
    line = []
    lineSize = 0
  }

  for (const item of visible) {
    if (flow.wrap && line.length && lineSize + flow.gap + item.outline[primary] > flow.wrap) completeLine()
    lineSize += item.outline[primary] + (line.length ? flow.gap : 0)
    line.push(item)
  }
  completeLine()
  const content = outline(visible.map(item => shifted(item.outline, item.dx, item.dy)))
  return { placements, bounds: { ...original, width: content.width + 2 * flow.padding, height: content.height + 2 * flow.padding } }
}

function textLinePrefix(layer: Text, index: number) {
  return layer.list === 'numbered' ? `${index + 1}. ` : layer.list === 'bulleted' ? '• ' : ''
}

function measure(layer: Layer): Bounds {
  if (layer.kind === 'group') return arrange(layer).bounds
  let local: Bounds
  if (layer.kind === 'path') {
    local = outline(layer.points.map(([x, y]) => ({ x, y, width: 0, height: 0 })))
  } else if (layer.kind === 'text') {
    const lines = layer.text.split('\n')
    const width = Math.max(...lines.map((line, index) => [...textLinePrefix(layer, index) + line].length)) * layer.size * 0.65
    const x = layer.alignment === 'center' ? -width / 2 : layer.alignment === 'end' ? -width : 0
    local = { x, y: 0, width, height: lines.length * layer.size * 1.2 }
  } else {
    local = { x: 0, y: 0, width: layer.width, height: layer.height }
  }
  const inset = layer.stroke && layer.stroke !== 'none' ? (layer.strokeWidth ?? 2) / 2 : 0
  if (!layer.rotation) return { x: layer.x + local.x - inset, y: layer.y + local.y - inset,
    width: local.width + 2 * inset, height: local.height + 2 * inset }
  const angle = layer.rotation * Math.PI / 180
  const corners = [[local.x, local.y], [local.x + local.width, local.y],
    [local.x, local.y + local.height], [local.x + local.width, local.y + local.height]] as Point[]
  return outline(corners.map(([x, y]) => ({
    x: layer.x + x * Math.cos(angle) - y * Math.sin(angle) - inset,
    y: layer.y + x * Math.sin(angle) + y * Math.cos(angle) - inset,
    width: 2 * inset, height: 2 * inset,
  })))
}

function drawText(layer: Text) {
  const runs = textRuns(layer)
  let offset = 0
  const anchor = layer.alignment === 'center' ? 'middle' : layer.alignment ?? 'start'
  const contents = layer.text.split('\n').map((line, index) => {
    const styled = sliceRuns(runs, offset, offset + line.length).map(({ text, style }) =>
      `<tspan${style.bold ? ' font-weight="700"' : ''}${style.italic ? ' font-style="italic"' : ''}${style.underline || style.link ?
        ' text-decoration="underline"' : ''}${style.fill ? ` fill="${style.fill}"` : ''}>${escapeText(text)}</tspan>`).join('')
    offset += line.length + 1
    return `<tspan x="${layer.x}" y="${layer.y + index * layer.size * 1.2}">${escapeText(textLinePrefix(layer, index))}${styled}</tspan>`
  }).join('')
  return `<text dominant-baseline="hanging" text-anchor="${anchor}" fill="${layer.fill}" font-size="${layer.size}"
    font-family="${layer.font ?? 'sans-serif'}" xml:space="preserve">${contents}</text>`
}

export function layerOverlay(document: string, page = false, selected?: string, viewBox?: string) {
  const layers = frameLayers(document)
  const selection = selected === undefined ? undefined : locateLayer(layers, selected)
  if (selected !== undefined && (!selection || selection.layer.hidden || selection.ancestors.some(layer => layer.hidden))) {
    throw missingLayer()
  }
  const route = new Set(selection?.ancestors.map(layer => layer.id))
  function draw(layer: Layer, included: boolean): string {
    if (layer.hidden) return ''
    const visible = included || layer.id === selected
    if (!visible && !route.has(layer.id)) return ''
    if (layer.kind === 'group') {
      return `<g>${arrange(layer).placements.map(({ layer: child, dx, dy }) =>
        `<g transform="translate(${dx} ${dy})">${draw(child, visible)}</g>`).join('')}</g>`
    }
    const style = `fill="${layer.fill}"`
    let artwork: string
    switch (layer.kind) {
      case 'rect':
        artwork = `<rect x="${layer.x}" y="${layer.y}" width="${layer.width}" height="${layer.height}" rx="${layer.radius ?? 0}" ${style}/>`
        break
      case 'ellipse':
        artwork = `<ellipse cx="${layer.x + layer.width / 2}" cy="${layer.y + layer.height / 2}"
          rx="${layer.width / 2}" ry="${layer.height / 2}" ${style}/>`
        break
      case 'path':
        artwork = `<path transform="translate(${layer.x} ${layer.y})" d="M${layer.points.map(point => point.join(' ')).join(' L')}${layer.closed ? ' Z' : ''}"
          fill="${layer.closed ? layer.fill : 'none'}" stroke="${layer.stroke}" stroke-width="${layer.strokeWidth ?? 2}"/>`
        break
      case 'text':
        artwork = drawText(layer)
        break
    }
    return `<g opacity="${layer.opacity ?? 1}" transform="rotate(${layer.rotation ?? 0} ${layer.x} ${layer.y})"
      stroke="${layer.stroke ?? 'none'}" stroke-width="${layer.strokeWidth ?? 2}">${artwork}</g>`
  }
  if (!layers.length) return ''
  const artwork = layers.map(layer => draw(layer, selected === undefined)).join('')
  if (page) return `<svg class="page-layer-artwork" aria-hidden="true"><g>${artwork}</g></svg>`
  return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true"${viewBox ? ` viewBox="${viewBox}"` : ''}
    style="position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none">${artwork}</svg>`
}

export function layerBounds(document: string, includeOrigin = true) {
  const bounds = frameLayers(document).filter(layer => !layer.hidden).map(measure)
  if (includeOrigin) bounds.unshift({ x: 0, y: 0, width: 0, height: 0 })
  const { x, y, width, height } = outline(bounds)
  return [x, y, x + width, y + height]
}

export function layerSelectionBounds(layers: Layer[]) {
  const result: Record<string, [number, number, number, number]> = {}
  function add(layer: Layer, dx: number, dy: number) {
    if (layer.hidden) return
    const bounds = shifted(measure(layer), dx, dy)
    result[layer.id] = [bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height]
    if (layer.kind === 'group') {
      for (const item of arrange(layer).placements) add(item.layer, dx + item.dx, dy + item.dy)
    }
  }
  for (const layer of layers) add(layer, 0, 0)
  return result
}

function moveLayer(layer: Layer, dx: number, dy: number): Layer {
  if (layer.kind === 'group') return { ...layer, children: layer.children.map(child => moveLayer(child, dx, dy)) }
  return { ...layer, x: layer.x + dx, y: layer.y + dy }
}

export function enclosePageLayers(document: string, selection: unknown) {
  const layers = frameLayers(document)
  const ids: unknown[] = Array.isArray(selection) ? selection : typeof selection === 'string' ? selection.split(',') : []
  const selectedIds = new Set(ids)
  const selected = layers.filter(layer => selectedIds.has(layer.id))
  if (!selected.length || selected.length !== ids.length) throw invalid('Choose existing page layers.')
  if (selected.some(hasLockedContent)) throw lockedLayer()
  const [left, top, right, bottom] = layerBounds(JSON.stringify(selected), false)
  const x = Math.max(-8192, left! - 2)
  const y = Math.max(-8192, top! - 2)
  return {
    bounds: { x, y, width: right! - x + 2, height: bottom! - y + 2 },
    selected: JSON.stringify(selected.map(layer => moveLayer(layer, -x, -y))),
    remaining: JSON.stringify(layers.filter(layer => !selectedIds.has(layer.id))),
  }
}
