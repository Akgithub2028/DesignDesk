import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas } from './canvases.js'
import { changeFrame, createFrameWithLayers, getFrame } from './frames.js'
import { frameLayers } from './layers.js'
import type { Layer } from './layers.js'
import { RequestError } from './http.js'

export type Fields = { title: string, source: string, fill: string, layers?: string }
export type Component = Fields & { id: string, revision: number, deleted: boolean, parts: string[] }
export type Instance = { frame: string, component: string, overrides: Partial<Fields>, library?: { workspace: string, id: string, revision: number } }
type Components = { revision: number, definitions: Component[], instances: Instance[] }

function invalid(message: string) {
  return new RequestError(422, 'INVALID_COMPONENT', message)
}

export function readComponents(database: DatabaseSync, canvas: string): Components {
  const row = database.prepare('SELECT revision, document FROM canvas_components WHERE canvas_id = ?').get(canvas)
  return row ? { ...JSON.parse(String(row.document)), revision: Number(row.revision) } : { revision: 0, definitions: [], instances: [] }
}

function artwork(layers: Layer[], namespace: string): Layer[] {
  return layers.filter(layer => !layer.hidden).map(layer => {
    const hex = createHash('sha256').update(namespace + ':' + layer.id).digest('hex').slice(0, 32)
    const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
    return layer.kind === 'group' ? { ...layer, id, children: artwork(layer.children, namespace) } : { ...layer, id }
  })
}

export function componentDesign(definitions: Component[], component: Component): Fields {
  const byId = new Map(definitions.map(item => [item.id, item]))
  const layers: Layer[] = []
  let expanded = 0
  function markup(item: Component, path: Set<string>, namespace: string): string {
    if (++expanded > 128) throw invalid('Keep the expanded definition within 128 components.')
    if (path.size >= 8 || path.has(item.id)) throw invalid('Components cannot contain a cycle or nest more than eight levels.')
    const next = new Set(path).add(item.id)
    let content = item.source
    if (item.layers) layers.push(...artwork(frameLayers(item.layers), namespace))
    for (const [index, id] of item.parts.entries()) {
      const part = byId.get(id)
      if (!part) throw invalid('Choose parts from this canvas.')
      content += markup(part, next, namespace + ':' + id + ':' + index)
      if (Buffer.byteLength(content) > 24 * 1024) throw invalid('Keep the expanded component within 24 KiB.')
    }
    return content
  }
  const source = markup(component, new Set(), component.id)
  const document = JSON.stringify(layers)
  if (Buffer.byteLength(document) > 96 * 1024) throw invalid('Keep the expanded component artwork within 96 KiB.')
  return { title: component.title, source, fill: component.fill, layers: document }
}

export function insertComponent(database: DatabaseSync, canvas: string, page: string, actor: string, design: Fields) {
  const id = randomUUID()
  const layers = JSON.stringify(artwork(frameLayers(design.layers ?? '[]'), id))
  return createFrameWithLayers(database, canvas, page, actor, design, layers, { id, revision: 0 })
}

function values(input: Record<string, unknown>, partial: boolean): Partial<Fields> {
  const result: Partial<Fields> = {}
  const { title, source, fill } = input
  if (title !== undefined || !partial) {
    if (typeof title !== 'string' || !title.trim() || title.length > 120) throw invalid('Enter a component name up to 120 characters.')
    result.title = title.trim()
  }
  if (source !== undefined || !partial) {
    if (typeof source !== 'string' || Buffer.byteLength(source) > 24 * 1024) throw invalid('Keep component markup within 24 KiB.')
    result.source = source
  }
  if (fill !== undefined || !partial) {
    if (typeof fill !== 'string' || !/^#[a-f0-9]{6}$/i.test(fill)) throw invalid('Choose a six-digit hex fill.')
    result.fill = fill.toLowerCase()
  }
  return result
}

export function applyComponent(database: DatabaseSync, canvas: Canvas, actor: string, frameId: string, design: Fields) {
  const frame = getFrame(database, canvas.id, frameId)
  const layers = JSON.stringify(artwork(frameLayers(design.layers ?? '[]'), frame.id))
  if (frame.title === design.title && frame.source === design.source && frame.fill === design.fill && frame.layer_document === layers) return
  changeFrame(database, canvas.id, actor, canvas.role === 'owner', { action: 'edit', frame: frame.id, revision: frame.revision, title: design.title, source: design.source, fill: design.fill }, layers)
}

export function saveComponents(database: DatabaseSync, canvas: string, catalog: Components) {
  catalog.revision++
  database.prepare(`
    INSERT INTO canvas_components VALUES (?, ?, ?)
    ON CONFLICT(canvas_id) DO UPDATE SET revision = excluded.revision, document = excluded.document
  `).run(canvas, catalog.revision, JSON.stringify(catalog))
}

export function editComponents(database: DatabaseSync, canvas: Canvas, actor: string, fields: Record<string, unknown>) {
  if (canvas.role !== 'owner' && canvas.role !== 'edit') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot edit components.')
  database.exec('BEGIN IMMEDIATE')
  try {
    const catalog = readComponents(database, canvas.id)
    if (fields.revision !== catalog.revision && fields.revision !== String(catalog.revision)) {
      throw new RequestError(409, 'STALE_COMPONENTS', 'Components changed. Reload before editing.')
    }
    const definition = catalog.definitions.find(item => item.id === fields.component)
    const instance = catalog.instances.find(item => item.frame === fields.frame)
    let frame: string | undefined
    if (fields.operation === 'define') {
      if (fields.component && (!definition || definition.deleted)) throw invalid('Restore the component before editing it.')
      const template = typeof fields.fromFrame === 'string' && fields.fromFrame ? getFrame(database, canvas.id, fields.fromFrame) : undefined
      const base = values({ title: fields.title || template?.title, source: template?.source ?? fields.source ?? '', fill: template?.fill ?? fields.fill }, false) as Fields
      if (catalog.definitions.some(item => !item.deleted && item.id !== definition?.id && item.title.toLowerCase() === base.title.toLowerCase())) {
        throw invalid('Choose a unique component name.')
      }
      if (template) base.layers = template.layer_document
      else if (definition) base.layers = definition.layers
      const parts = Array.isArray(fields.parts) ? fields.parts : typeof fields.parts === 'string' ?
        fields.parts.split(',').map(item => item.trim()).filter(Boolean) : []
      if (parts.length > 12 || parts.some(part => typeof part !== 'string' || !catalog.definitions.some(item => item.id === part))) {
        throw invalid('Choose up to 12 component parts from this canvas.')
      }
      if (definition) Object.assign(definition, base, { parts, revision: definition.revision + 1 })
      else {
        if (catalog.definitions.length >= 500) throw invalid('This canvas already has 500 component definitions.')
        catalog.definitions.push({ ...base, id: randomUUID(), revision: 1, deleted: false, parts })
      }
      const available = new Map(catalog.definitions.map(item => [item.id, componentDesign(catalog.definitions, item)]))
      catalog.instances = catalog.instances.filter(item => {
        if (!database.prepare('SELECT 1 FROM frames WHERE id = ? AND canvas_id = ?').get(item.frame, canvas.id)) return false
        const design = available.get(item.component)
        if (!item.library && design) applyComponent(database, canvas, actor, item.frame, { ...design, ...item.overrides })
        return true
      })
    } else if (fields.operation === 'delete' || fields.operation === 'restore') {
      if (!definition) throw invalid('Choose an existing component.')
      if (fields.operation === 'restore' && catalog.definitions.some(item => item.id !== definition.id && !item.deleted && item.title.toLowerCase() === definition.title.toLowerCase())) {
        throw invalid('Rename the active component before restoring this name.')
      }
      definition.deleted = fields.operation === 'delete'
    } else if (fields.operation === 'insert') {
      if (!definition || definition.deleted || typeof fields.page !== 'string') throw invalid('Choose an available component and page.')
      if (catalog.instances.length >= 100) throw invalid('This canvas already has 100 linked instances.')
      frame = insertComponent(database, canvas.id, fields.page, actor, componentDesign(catalog.definitions, definition))
      catalog.instances.push({ frame, component: definition.id, overrides: {} })
    } else if (fields.operation === 'detach' || fields.operation === 'override' || fields.operation === 'reset') {
      if (!instance) throw invalid('Choose a linked instance.')
      if (fields.operation === 'detach') catalog.instances = catalog.instances.filter(item => item !== instance)
      else {
        if (instance.library) throw invalid('Manage overrides for this instance in the workspace library.')
        const base = catalog.definitions.find(item => item.id === instance.component)
        if (!base) throw invalid('This instance definition is unavailable.')
        instance.overrides = fields.operation === 'reset' ? {} : values(
          Object.fromEntries(Object.entries(fields).filter(([key, value]) => key === 'source' || value !== '')), true)
        applyComponent(database, canvas, actor, instance.frame, { ...componentDesign(catalog.definitions, base), ...instance.overrides })
      }
    } else throw invalid('Choose a component operation.')
    saveComponents(database, canvas.id, catalog)
    database.exec('COMMIT')
    return { ...catalog, frame }
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}


export function copyComponents(database: DatabaseSync, source: string, destination: string, frames: Map<string, string>) {
  const catalog = readComponents(database, source)
  if (!catalog.definitions.length) return
  catalog.instances = catalog.instances.flatMap(instance => {
    const frame = frames.get(instance.frame)
    return frame && !instance.library ? [{ ...instance, frame }] : []
  })
  catalog.revision = 0
  saveComponents(database, destination, catalog)
}
