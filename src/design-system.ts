import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas } from './canvases.js'
import { changeFrame, getFrame } from './frames.js'
import { RequestError } from './http.js'
import { frameLayers, locateLayer } from './layers.js'

const kinds = ['color', 'size', 'number', 'text'] as const
type Kind = typeof kinds[number]
type Token = { id: string, name: string, kind: Kind, value: string, alias?: string, overrides: Record<string, string> }
type Binding = { frame: string, layer: string | null, token: string }
type Catalog = { revision: number, themes: { id: string, name: string }[], tokens: Token[],
  bindings: Binding[], defaultTheme: string, frameThemes: Record<string, string> }

export function readSystem(database: DatabaseSync, canvas: string): Catalog {
  const entry = database.prepare('SELECT revision, document FROM canvas_design_system WHERE canvas_id = ?').get(canvas)
  return entry ? { ...JSON.parse(String(entry.document)), revision: Number(entry.revision) }
    : { revision: 0, themes: [{ id: 'default', name: 'Default' }], tokens: [], bindings: [], defaultTheme: 'default', frameThemes: {} }
}

function invalid(message: string) {
  return new RequestError(422, 'INVALID_DESIGN_SYSTEM', message)
}
function label(value: unknown, maximum = 60) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > maximum) throw invalid('Enter a shorter name.')
  return text
}
function tokenName(value: unknown) {
  const result = label(value)
  if (!/^[a-z][a-z0-9-]*$/.test(result)) throw invalid('Use a lowercase token name beginning with a letter.')
  return result
}
function typedValue(kind: Kind, input: unknown) {
  const value = typeof input === 'string' ? input.trim() : typeof input === 'number' ? String(input) : ''
  const number = '-?(?:0|[1-9][0-9]{0,4})(?:\\.[0-9]{1,4})?'
  if (kind === 'color' && /^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase()
  if (kind === 'number' && new RegExp('^' + number + '$').test(value)) return value
  if (kind === 'size' && new RegExp('^' + number + '(?:px|rem|em|%)$').test(value)) return value
  if (kind === 'text' && value.length > 0 && value.length <= 120 && /^[\p{L}\p{N} ,._-]+$/u.test(value)) return value
  throw invalid('Enter a value that matches the token type.')
}

function effective(index: Map<string, Token>, token: Token, theme: string, visited = new Set<string>()): string {
  if (visited.has(token.id)) throw invalid('Token aliases cannot form a cycle.')
  const override = token.overrides[theme]
  if (override !== undefined) return override
  if (!token.alias) return token.value
  const target = index.get(token.alias)
  if (!target || target.kind !== token.kind) throw invalid('Alias another token of the same type.')
  visited.add(token.id)
  return effective(index, target, theme, visited)
}

function allowedTheme(catalog: Catalog, field: unknown) {
  const result = catalog.themes.find(theme => theme.id === field)
  if (!result) throw invalid('Choose an existing theme.')
  return result.id
}

function applyBindings(database: DatabaseSync, canvas: Canvas, actor: string, catalog: Catalog) {
  const index = new Map(catalog.tokens.map(token => [token.id, token]))
  const live: Binding[] = []
  for (const binding of catalog.bindings) {
    const token = index.get(binding.token)
    if (!token) continue
    let frame
    try {
      frame = getFrame(database, canvas.id, binding.frame)
    } catch (error) {
      if (error instanceof RequestError && error.status === 404) continue
      throw error
    }
    const value = effective(index, token, catalog.frameThemes[frame.id] ?? catalog.defaultTheme)
    const layer = binding.layer ? locateLayer(frameLayers(frame.layer_document), binding.layer)?.layer : undefined
    if (binding.layer && (!layer || layer.kind === 'group')) continue
    live.push(binding)
    if ((layer && layer.kind !== 'group' ? layer.fill : frame.fill) === value) continue
    const fields = binding.layer ? { action: 'layer', operation: 'edit', layer: binding.layer } : { action: 'edit' }
    changeFrame(database, canvas.id, actor, canvas.role === 'owner', { ...fields, frame: frame.id, revision: frame.revision, fill: value })
  }
  catalog.bindings = live
}

export function updateSystem(database: DatabaseSync, canvas: Canvas, actor: string, fields: Record<string, unknown>) {
  if (canvas.role !== 'owner' && canvas.role !== 'edit') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot edit design tokens.')
  database.exec('BEGIN IMMEDIATE')
  try {
    const catalog = readSystem(database, canvas.id)
    if (fields.revision !== catalog.revision && fields.revision !== String(catalog.revision)) {
      throw new RequestError(409, 'STALE_DESIGN_SYSTEM', 'Design tokens changed. Reload before editing.')
    }
    const token = catalog.tokens.find(candidate => candidate.id === fields.token)
    switch (fields.operation) {
      case 'token': {
        if (fields.token && !token) throw invalid('Choose an existing token.')
        const name = tokenName(fields.name)
        const kind = token?.kind ?? kinds.find(item => item === fields.kind)
        if (!kind || catalog.tokens.some(item => item.name === name && item.id !== token?.id)) throw invalid('Choose a unique name and a token type.')
        const alias = typeof fields.alias === 'string' && fields.alias ? fields.alias : undefined
        const value = fields.value === undefined && token ? token.value : typedValue(kind, fields.value)
        if (token) Object.assign(token, { name, alias, value })
        else {
          if (catalog.tokens.length >= 500) throw invalid('This canvas already has 500 tokens.')
          catalog.tokens.push({ id: randomUUID(), name, kind, alias, value, overrides: {} })
        }
        break
      }
      case 'remove-token':
        if (!token) throw invalid('Choose an existing token.')
        if (catalog.tokens.some(candidate => candidate.alias === token.id) || catalog.bindings.some(binding => binding.token === token.id)) {
          throw invalid('Remove aliases and bindings before deleting this token.')
        }
        catalog.tokens = catalog.tokens.filter(candidate => candidate !== token)
        break
      case 'theme': {
        const name = label(fields.name)
        if (catalog.themes.length >= 12 || catalog.themes.some(theme => theme.name.toLowerCase() === name.toLowerCase())) {
          throw invalid('Choose a unique theme name within the 12-theme limit.')
        }
        catalog.themes.push({ id: randomUUID(), name })
        break
      }
      case 'remove-theme': {
        const id = allowedTheme(catalog, fields.theme)
        if (id === 'default') throw invalid('Keep the default theme.')
        catalog.themes = catalog.themes.filter(theme => theme.id !== id)
        if (catalog.defaultTheme === id) catalog.defaultTheme = 'default'
        for (const [frame, theme] of Object.entries(catalog.frameThemes)) if (theme === id) delete catalog.frameThemes[frame]
        for (const token of catalog.tokens) delete token.overrides[id]
        break
      }
      case 'override': {
        if (!token) throw invalid('Choose an existing token.')
        const id = allowedTheme(catalog, fields.theme)
        if (id === 'default') throw invalid('Edit the base token to change the default theme.')
        if (fields.value === '') delete token.overrides[id]
        else token.overrides[id] = typedValue(token.kind, fields.value)
        break
      }
      case 'activate': {
        const theme = fields.theme === '' && fields.frame ? '' : allowedTheme(catalog, fields.theme)
        if (typeof fields.frame === 'string' && fields.frame) {
          const frame = getFrame(database, canvas.id, fields.frame)
          if (theme) catalog.frameThemes[frame.id] = theme
          else delete catalog.frameThemes[frame.id]
        } else catalog.defaultTheme = theme
        break
      }
      case 'bind':
      case 'unbind': {
        if (typeof fields.frame !== 'string') throw invalid('Choose a frame to bind.')
        const frame = getFrame(database, canvas.id, fields.frame)
        const layer = typeof fields.layer === 'string' && fields.layer ? fields.layer : null
        const target = layer && locateLayer(frameLayers(frame.layer_document), layer)?.layer
        if (layer && (!target || target.kind === 'group')) throw invalid('Choose a graphic layer in the frame.')
        catalog.bindings = catalog.bindings.filter(binding => binding.frame !== frame.id || binding.layer !== layer)
        if (fields.operation === 'bind') {
          if (token?.kind !== 'color' || catalog.bindings.length >= 500) throw invalid('Choose a color token within the binding limit.')
          catalog.bindings.push({ token: token.id, frame: frame.id, layer })
        }
        break
      }
      default: throw invalid('Choose a design system action.')
    }
    const index = new Map(catalog.tokens.map(item => [item.id, item]))
    // Resolve base aliases independently of overrides, so an override cannot conceal a cycle.
    for (const token of catalog.tokens) effective(index, token, 'default')
    applyBindings(database, canvas, actor, catalog)
    catalog.revision++
    database.prepare(`
      INSERT INTO canvas_design_system (canvas_id, revision, document) VALUES (?, ?, ?)
      ON CONFLICT(canvas_id) DO UPDATE SET revision = excluded.revision, document = excluded.document
    `).run(canvas.id, catalog.revision, JSON.stringify(catalog))
    database.exec('COMMIT')
    return catalog
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

export function exportSystem(catalog: Catalog, format: string, theme: string | null) {
  const current = theme ? allowedTheme(catalog, theme) : catalog.defaultTheme
  const index = new Map(catalog.tokens.map(token => [token.id, token]))
  const resolved = catalog.tokens.map(token => [token, effective(index, token, current)] as const)
  const values = Object.fromEntries(resolved.map(([token, value]) => [token.name, token.kind === 'number' ? Number(value) : value]))
  if (format === 'json') return { type: 'application/json', body: JSON.stringify(values, null, 2) }
  if (format === 'tailwind') return { type: 'application/json', body: JSON.stringify({ theme: { extend: {
    colors: Object.fromEntries(resolved.filter(([item]) => item.kind === 'color').map(([item, value]) => [item.name, value])),
    spacing: Object.fromEntries(resolved.filter(([item]) => item.kind === 'size').map(([item, value]) => [item.name, value])),
  } } }, null, 2) }
  if (format === 'markdown') return { type: 'text/plain', body: '# Style guide\n\n' +
    resolved.map(([item, value]) => '- `' + item.name + '` (' + item.kind + '): `' + value + '`').join('\n') }
  if (format === 'css') return { type: 'text/css', body: ':root {\n' +
    resolved.map(([item, value]) => '  --' + item.name + ': ' + (item.kind === 'text' ? JSON.stringify(value) : value) + ';').join('\n') + '\n}\n' }
  throw invalid('Choose an available format.')
}


export function copyDesignSystem(database: DatabaseSync, source: string, destination: string,
  frameIds: Map<string, string>, layerIds: Map<string, string>) {
  const catalog = readSystem(database, source)
  if (!catalog.revision) return
  catalog.bindings = catalog.bindings.flatMap(binding => {
    const frame = frameIds.get(binding.frame)
    const layer = binding.layer ? layerIds.get(binding.layer) : null
    return frame && layer !== undefined ? [{ ...binding, frame, layer }] : []
  })
  catalog.frameThemes = Object.fromEntries(Object.entries(catalog.frameThemes).flatMap(([frame, theme]) => {
    const copied = frameIds.get(frame)
    return copied ? [[copied, theme]] : []
  }))
  catalog.revision = 1
  database.prepare('INSERT INTO canvas_design_system VALUES (?, ?, ?)').run(destination, catalog.revision, JSON.stringify(catalog))
}
