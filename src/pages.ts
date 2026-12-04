import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { copyPageFrames, createFrameWithLayers, preparePageDeletion } from './frames.js'
import { changeGuide, copyGuides } from './guides.js'
import { RequestError } from './http.js'
import { changeLayerDocument, copyLayerDocument, enclosePageLayers, frameLayers } from './layers.js'

export type Page = { id: string, title: string, position: number, background: string | null }
const capacity = 100

export function listPages(database: DatabaseSync, canvasId: string) {
  return database.prepare('SELECT id, title, position, background FROM pages WHERE canvas_id = ? ORDER BY position')
    .all(canvasId) as Page[]
}

export function pageLayerDocument(database: DatabaseSync, canvasId: string, pageId: string): string {
  const row = database.prepare('SELECT layer_document FROM pages WHERE canvas_id = ? AND id = ?').get(canvasId, pageId)
  return typeof row?.layer_document === 'string' ? row.layer_document : '[]'
}

export function canvasPageRevision(database: DatabaseSync, canvasId: string) {
  return Number(database.prepare('SELECT pages_revision FROM canvases WHERE id = ?').get(canvasId)?.pages_revision)
}

export function copyPages(database: DatabaseSync, from: string, to: string) {
  const pages = listPages(database, from)
  const insert = database.prepare('INSERT INTO pages (id, canvas_id, title, position, background, layer_document) VALUES (?, ?, ?, ?, ?, ?)')
  for (const page of pages) {
    const id = randomUUID()
    insert.run(id, to, page.title, page.position, page.background, copyLayerDocument(frameLayers(pageLayerDocument(database, from, page.id))))
    copyPageFrames(database, from, page.id, to, id)
    copyGuides(database, from, page.id, to, id)
  }
  if (!pages.length) insert.run(randomUUID(), to, 'Page 1', 0, null, '[]')
}

function pageTitle(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 120) throw new RequestError(422, 'INVALID_PAGE_NAME', 'Enter a page name of 1–120 characters.')
  return name
}

function pageBackground(value: unknown) {
  if (value === '' || value === null) return null
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new RequestError(422, 'INVALID_PAGE_BACKGROUND', 'Enter a six-digit hex color, such as #F4F1EA.')
  }
  return value.toLowerCase()
}

function applyOrder(database: DatabaseSync, canvasId: string, old: Page[], ids: string[]) {
  const offset = old.at(-1)!.position + 1
  database.prepare('UPDATE pages SET position = position + ? WHERE canvas_id = ?').run(offset, canvasId)
  const update = database.prepare('UPDATE pages SET position = ? WHERE canvas_id = ? AND id = ?')
  ids.forEach((id, position) => update.run(position, canvasId, id))
}

// The caller checks canvas edit rights within the same write transaction.
export function changePages(database: DatabaseSync, canvasId: string, fields: Record<string, unknown>, actor: string) {
  const revision = canvasPageRevision(database, canvasId)
  if (fields.revision !== revision && fields.revision !== String(revision)) {
    throw new RequestError(409, 'STALE_PAGES', 'Pages changed in another session. Reload the canvas and try again.')
  }

  const pages = listPages(database, canvasId)
  const index = pages.findIndex(page => page.id === fields.page)
  const page = pages[index]
  let active = page?.id ?? pages[0]?.id
  let frame: string | undefined
  switch (fields.action) {
    case 'add':
    case 'duplicate': {
      if (fields.action === 'duplicate' && !page) throw unavailable()
      if (pages.length >= capacity) throw new RequestError(409, 'PAGE_LIMIT', 'This canvas already has 100 pages.')
      const template = fields.action === 'duplicate' ? page : undefined
      const name = template ? template.title.slice(0, 113) + ' (copy)' : pageTitle(fields.title)
      active = randomUUID()
      database.prepare('INSERT INTO pages (id, canvas_id, title, position, background, layer_document) VALUES (?, ?, ?, ?, ?, ?)')
        .run(active, canvasId, name, (pages.at(-1)?.position ?? -1) + 1, template?.background ?? null, template ? copyLayerDocument(frameLayers(pageLayerDocument(database, canvasId, template.id))) : '[]')
      if (template) {
        copyPageFrames(database, canvasId, template.id, canvasId, active)
        copyGuides(database, canvasId, template.id, canvasId, active)
      }
      break
    }
    case 'rename': {
      if (!page) throw unavailable()
      database.prepare('UPDATE pages SET title = ? WHERE canvas_id = ? AND id = ?')
        .run(pageTitle(fields.title), canvasId, page.id)
      break
    }
    case 'background': {
      if (!page) throw unavailable()
      database.prepare('UPDATE pages SET background = ? WHERE canvas_id = ? AND id = ?')
        .run(pageBackground(fields.background), canvasId, page.id)
      break
    }
    case 'delete': {
      if (!page) throw unavailable()
      if (pages.length <= 1) throw new RequestError(409, 'LAST_PAGE', 'Keep at least one page in the canvas.')
      if (fields.confirm !== 'delete' && fields.confirm !== true) {
        throw new RequestError(422, 'CONFIRM_PAGE_DELETE', 'Confirm that you want to delete this page.')
      }
      preparePageDeletion(database, canvasId, page.id, fields.destination, actor)
      database.prepare('DELETE FROM pages WHERE canvas_id = ? AND id = ?').run(canvasId, page.id)
      active = (pages[index + 1] ?? pages[index - 1])?.id
      break
    }
    case 'move': {
      if (!page) throw unavailable()
      const target = fields.direction === 'up' ? index - 1 : fields.direction === 'down' ? index + 1 : -1
      if (target < 0 || target >= pages.length) throw new RequestError(422, 'INVALID_PAGE_ORDER', 'This page cannot move farther in that direction.')
      const ids = pages.map(item => item.id)
      ids.splice(index, 1)
      ids.splice(target, 0, page.id)
      applyOrder(database, canvasId, pages, ids)
      break
    }
    case 'enclose-layers': {
      if (!page) throw unavailable()
      const artwork = enclosePageLayers(pageLayerDocument(database, canvasId, page.id), fields.layers)
      frame = createFrameWithLayers(database, canvasId, page.id, actor,
        { ...artwork.bounds, title: fields.title ?? 'Enclosed graphics' }, artwork.selected)
      database.prepare('UPDATE pages SET layer_document = ? WHERE canvas_id = ? AND id = ?')
        .run(artwork.remaining, canvasId, page.id)
      break
    }
    case 'layer':
    case 'undo-layer':
    case 'redo-layer': {
      if (!page) throw unavailable()
      const operation = fields.action === 'layer' ? 'edit' : fields.action === 'undo-layer' ? 'undo' : 'redo'
      const before = pageLayerDocument(database, canvasId, page.id)
      let document: string
      if (operation === 'edit') {
        document = changeLayerDocument(before, fields)
      } else {
        const prior = database.prepare(`
          SELECT operation, before_document FROM page_layer_changes
          WHERE page_id = ? AND revision = ? AND author_id = ?
        `).get(page.id, revision, actor)
        if (!prior || (operation === 'undo' ? prior.operation === 'undo' : prior.operation !== 'undo')) {
          throw new RequestError(409, 'PAGE_LAYER_REVERSAL_CONFLICT', 'The latest page layer edit cannot be reversed by this account.')
        }
        document = String(prior.before_document)
      }
      if (document === before) return { pages, active, revision, frame }
      database.prepare('UPDATE pages SET layer_document = ? WHERE canvas_id = ? AND id = ?')
        .run(document, canvasId, page.id)
      database.prepare(`
        INSERT INTO page_layer_changes (page_id, revision, author_id, operation, before_document)
        VALUES (?, ?, ?, ?, ?)
      `).run(page.id, revision + 1, actor, operation, before)
      database.prepare('DELETE FROM page_layer_changes WHERE page_id = ? AND revision < ?').run(page.id, revision + 1)
      break
    }
    case 'add-guide':
    case 'delete-guide':
    case 'undo-guide':
      if (!page) throw unavailable()
      changeGuide(database, canvasId, page.id, actor, revision, fields)
      break
    case 'order': {
      const ids = fields.pages
      const allowed = new Set(pages.map(item => item.id))
      if (!pages.length || !Array.isArray(ids) || ids.length !== pages.length || new Set(ids).size !== pages.length ||
          ids.some(id => !allowed.has(id))) {
        throw new RequestError(422, 'INVALID_PAGE_ORDER', 'Provide each current page exactly once.')
      }
      applyOrder(database, canvasId, pages, ids)
      break
    }
    default:
      throw new RequestError(422, 'INVALID_PAGE_ACTION', 'Choose a valid page action.')
  }
  database.prepare('UPDATE canvases SET pages_revision = pages_revision + 1, updated_at = ? WHERE id = ?').run(Date.now(), canvasId)
  return { pages: listPages(database, canvasId), active, revision: revision + 1, frame }
}

function unavailable() {
  return new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
}
