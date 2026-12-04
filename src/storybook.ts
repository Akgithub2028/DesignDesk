import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas } from './canvases.js'
import { editComponents, readComponents } from './components.js'
import { writeTransaction } from './database.js'
import { readSystem, updateSystem } from './design-system.js'
import { listMedia, saveMedia } from './frame-media.js'
import { staticFrameMarkup } from './frame-preview.js'
import { frameSourceLimit } from './frame-streams.js'
import { RequestError } from './http.js'

export const storybookPackageLimit = 2 * 1024 * 1024
export const storybookNotes = 'Imports static markup from a locally captured Storybook. Runtime behavior, external CSS and remote assets may differ.'
type Story = { id: string, title: string, source: string, fill: string }
export type StorybookPackage = { source: string, stories: Story[], tokens: { name: string, kind: string, value: string }[],
  fonts: { name: string, bytes: string }[] }
type Tracked = { component: string, revision: number, digest: string }
type Result = { id: string, title: string, status: string, detail?: string, component?: string }

function invalid(message: string): never {
  throw new RequestError(422, 'INVALID_STORYBOOK_PACKAGE', message)
}

function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Choose a Storybook capture package.')
  return value as Record<string, unknown>
}

function field(value: unknown, maximum: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\p{Cc}]/u.test(value)) {
    return invalid('The package has an invalid or oversized label.')
  }
  return value.trim()
}

function sourceIdentity(value: unknown) {
  let url
  try { url = new URL(field(value, 2048)) } catch { return invalid('The package needs a valid Storybook source URL.') }
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.hash || url.search) {
    return invalid('Use an HTTPS Storybook source or an HTTP loopback source without credentials or query parameters.')
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.href
}

function optionalItems(value: unknown, maximum: number) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > maximum) return invalid('The package exceeds the allowed number of resources.')
  return value.map(record)
}

export function readStorybookPackage(value: unknown): StorybookPackage {
  const data = record(value)
  if (data.version !== 1) return invalid('Choose a version 1 Storybook capture package.')
  const source = sourceIdentity(data.source)
  const ids = new Set<string>()
  const stories = optionalItems(data.stories, 12).map(item => {
    const id = field(item.id, 160)
    if (!/^[a-z0-9-]+(?:@[a-z0-9-]+)?$/.test(id) || ids.has(id)) return invalid('Each item needs a distinct Storybook story or variant ID.')
    ids.add(id)
    const title = field(item.title, 120)
    if (typeof item.source !== 'string' || Buffer.byteLength(item.source) > frameSourceLimit) {
      return invalid('Keep each story within 24 KiB of static markup.')
    }
    const markup = staticFrameMarkup(item.source)
    if (!markup.trim() || Buffer.byteLength(markup) > frameSourceLimit) return invalid('A story has no supported static markup or exceeds the source limit.')
    const fill = item.fill ?? '#ffffff'
    if (typeof fill !== 'string' || !/^#[a-f0-9]{6}$/i.test(fill)) return invalid('Use a six-digit hex story background.')
    return { id, title, source: markup, fill: fill.toLowerCase() }
  })
  if (!stories.length) return invalid('The package has no captured stories.')
  const tokens = optionalItems(data.tokens, 32).map(item => ({ name: field(item.name, 60), kind: field(item.kind, 12), value: field(item.value, 120) }))
  const fonts = optionalItems(data.fonts, 2).map(item => {
    const name = field(item.name, 80)
    if (typeof item.bytes !== 'string' || item.bytes.length > 700_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.bytes)) {
      return invalid('Choose a base64-encoded WOFF2 font within the upload limit.')
    }
    return { name, bytes: item.bytes }
  })
  return { source, stories, tokens, fonts }
}

function digest(story: Story) {
  return createHash('sha256').update(JSON.stringify(story)).digest('hex')
}

function tracking(database: DatabaseSync, canvas: string, source: string) {
  return new Map((database.prepare('SELECT story, component, revision, digest FROM storybook_components WHERE canvas_id = ? AND source = ?')
    .all(canvas, source) as (Tracked & { story: string })[]).map(row => [row.story, row]))
}

function classify(story: Story, prior: Tracked | undefined, catalog: ReturnType<typeof readComponents>): Result {
  const item = { id: story.id, title: story.title }
  if (!prior) return { ...item, status: 'new' }
  const current = catalog.definitions.find(definition => definition.id === prior.component)
  if (!current || current.deleted || current.revision !== prior.revision) {
    return { ...item, component: prior.component, status: 'conflict', detail: 'The imported component has a local change.' }
  }
  return { ...item, component: prior.component, status: prior.digest === digest(story) ? 'unchanged' : 'update' }
}

export function previewStorybook(database: DatabaseSync, canvas: Canvas, bundle: StorybookPackage) {
  const mapped = tracking(database, canvas.id, bundle.source)
  const catalog = readComponents(database, canvas.id)
  return bundle.stories.map(story => classify(story, mapped.get(story.id), catalog))
}

export function syncStorybook(database: DatabaseSync, canvas: Canvas, actor: string, bundle: StorybookPackage, selected: unknown) {
  if (canvas.role !== 'owner' && canvas.role !== 'edit') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot import Storybook components.')
  if (!Array.isArray(selected) || !selected.length || selected.length > bundle.stories.length || new Set(selected).size !== selected.length ||
      selected.some(id => !bundle.stories.some(story => story.id === id))) return invalid('Choose one or more stories from this package.')
  return writeTransaction(database, () => {
    const mapped = tracking(database, canvas.id, bundle.source)
    const stories = bundle.stories.filter(story => selected.includes(story.id)).map(story => {
      const catalog = readComponents(database, canvas.id)
      const report = classify(story, mapped.get(story.id), catalog)
      if (report.status !== 'new' && report.status !== 'update') return report
      const collides = (name: string) => catalog.definitions.some(item => !item.deleted && item.id !== report.component &&
        item.title.toLowerCase() === name.toLowerCase())
      let title = story.title
      if (collides(title)) title = story.title.slice(0, 108) + ' · Storybook'
      if (collides(title)) {
        const suffix = createHash('sha256').update(bundle.source + ' ' + story.id).digest('hex').slice(0, 8)
        title = story.title.slice(0, 98) + ' · Storybook ' + suffix
      }
      try {
        const next = editComponents(database, canvas, actor, { operation: 'define', revision: catalog.revision,
          component: report.component, title, source: story.source, fill: story.fill })
        const saved = report.component ? next.definitions.find(item => item.id === report.component)! : next.definitions.at(-1)!
        database.prepare(`INSERT INTO storybook_components VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(canvas_id, source, story)
          DO UPDATE SET component = excluded.component, revision = excluded.revision, digest = excluded.digest`)
          .run(canvas.id, bundle.source, story.id, saved.id, saved.revision, digest(story))
        return { id: story.id, title: saved.title, component: saved.id, status: report.status === 'new' ? 'created' : 'updated' }
      } catch (failure) {
        if (!(failure instanceof RequestError)) throw failure
        return { ...report, status: 'failed', detail: failure.message }
      }
    })
    const synced = stories.some(item => ['created', 'updated', 'unchanged'].includes(item.status))
    const tokens = synced ? bundle.tokens.map(token => {
      const catalog = readSystem(database, canvas.id)
      const sameName = catalog.tokens.find(item => item.name === token.name)
      if (sameName) return { name: token.name, status: sameName.kind === token.kind && sameName.value === token.value && !sameName.alias ? 'unchanged' : 'conflict' }
      try {
        updateSystem(database, canvas, actor, { revision: catalog.revision, operation: 'token', ...token })
        return { name: token.name, status: 'created' }
      } catch (failure) {
        if (!(failure instanceof RequestError)) throw failure
        return { name: token.name, status: 'failed', detail: failure.message }
      }
    }) : []
    const fonts = synced ? bundle.fonts.map(font => {
      const existing = new Set(listMedia(database, canvas.id).map(item => item.id))
      try {
        const id = saveMedia(database, canvas, { kind: 'font', name: font.name, type: 'font/woff2', bytes: Buffer.from(font.bytes, 'base64') })
        return { name: font.name, status: existing.has(id) ? 'unchanged' : 'created' }
      } catch (failure) {
        if (!(failure instanceof RequestError)) throw failure
        return { name: font.name, status: 'failed', detail: failure.message }
      }
    }) : []
    return { stories, tokens, fonts }
  })
}
