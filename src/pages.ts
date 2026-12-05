import { copyMedia } from './frame-media.js'
import { copyDesignSystem } from './design-system.js'
import { copyComponents } from './components.js'
import { copyPrototype } from './prototypes.js'
import { requireIdleFrame } from './frame-streams.js'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { copyPageFrames, createFrameWithLayers, getFrame, preparePageDeletion } from './frames.js'
import type { Frame } from './frames.js'
import { changeGuide, copyGuides, reverseGuide } from './guides.js'
import { RequestError } from './http.js'
import { pageEdit, pageReversal, recordPageEdit, reversalConflict } from './page-history.js'
import type { EditAction, PageEdit } from './page-history.js'
import { archivePage, capturePage, reversePageLifecycle } from './page-lifecycle.js'
import { changeLayerDocument, copyLayerDocument, enclosePageLayers, frameLayers } from './layers.js'

export type Page = { id: string, title: string, position: number, background: string | null }
type EnclosureState = { document: string, frame: Frame | null }
const capacity = 100

export function listPages(database: DatabaseSync, canvasId: string) {
  return database.prepare('SELECT id, title, position, background FROM pages WHERE canvas_id = ? AND archived = 0 ORDER BY position')
    .all(canvasId) as Page[]
}

export function pageLayerDocument(database: DatabaseSync, canvasId: string, pageId: string): string {
  const row = database.prepare('SELECT layer_document FROM pages WHERE canvas_id = ? AND id = ? AND archived = 0').get(canvasId, pageId)
  return typeof row?.layer_document === 'string' ? row.layer_document : '[]'
}

export function canvasPageRevision(database: DatabaseSync, canvasId: string) {
  return Number(database.prepare('SELECT pages_revision FROM canvases WHERE id = ?').get(canvasId)?.pages_revision)
}

export function copyPages(database: DatabaseSync, from: string, to: string, visibleOnly = false) {
  const pages = listPages(database, from)
  const pageIds = new Map<string, string>(), frameIds = new Map<string, string>(), layerIds = new Map<string, string>()
  const insert = database.prepare('INSERT INTO pages (id, canvas_id, title, position, background, layer_document) VALUES (?, ?, ?, ?, ?, ?)')
  for (const page of pages) {
    const id = randomUUID()
    insert.run(id, to, page.title, page.position, page.background, copyLayerDocument(frameLayers(pageLayerDocument(database, from, page.id)), undefined, visibleOnly))
    pageIds.set(page.id, id)
    copyPageFrames(database, from, page.id, to, id, frameIds, layerIds, visibleOnly)
    copyGuides(database, from, page.id, to, id)
  }
  if (!pages.length) insert.run(randomUUID(), to, 'Page 1', 0, null, '[]')
  copyPrototype(database, from, to, pageIds, frameIds, layerIds)
  if (!visibleOnly) {
    copyDesignSystem(database, from, to, frameIds, layerIds)
    copyComponents(database, from, to, frameIds)
    copyMedia(database, from, to, frameIds)
  }
}

export function pageTitle(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 120) throw new RequestError(422, 'INVALID_PAGE_NAME', 'Enter a page name of 1–120 characters.')
  return name
}

export function pageBackground(value: unknown) {
  if (value === '' || value === null) return null
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new RequestError(422, 'INVALID_PAGE_BACKGROUND', 'Enter a six-digit hex color, such as #F4F1EA.')
  }
  return value.toLowerCase()
}

function applyOrder(database: DatabaseSync, canvasId: string, old: Page[], ids: string[]) {
  const offset = old.at(-1)!.position + 1
  database.prepare('UPDATE pages SET position = position + ? WHERE canvas_id = ? AND archived = 0').run(offset, canvasId)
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
  let edit: PageEdit | undefined
  let intent: EditAction = 'edit'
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
      const created = capturePage(database, canvasId, active, pages.length)
      edit = pageEdit('page', null, 'lifecycle:' + active, { ...created, archived: true }, created)
      break
    }
    case 'rename': {
      if (!page) throw unavailable()
      const title = pageTitle(fields.title)
      database.prepare('UPDATE pages SET title = ? WHERE canvas_id = ? AND id = ?').run(title, canvasId, page.id)
      edit = pageEdit('page', page.id, 'title:' + page.id, page.title, title)
      break
    }
    case 'background': {
      if (!page) throw unavailable()
      const background = pageBackground(fields.background)
      database.prepare('UPDATE pages SET background = ? WHERE canvas_id = ? AND id = ?').run(background, canvasId, page.id)
      edit = pageEdit('page', page.id, 'background:' + page.id, page.background, background)
      break
    }
    case 'delete': {
      if (!page) throw unavailable()
      if (pages.length <= 1) throw new RequestError(409, 'LAST_PAGE', 'Keep at least one page in the canvas.')
      if (fields.confirm !== 'delete' && fields.confirm !== true) {
        throw new RequestError(422, 'CONFIRM_PAGE_DELETE', 'Confirm that you want to delete this page.')
      }
      const moved = database.prepare('SELECT id FROM frames WHERE canvas_id = ? AND page_id = ?')
        .all(canvasId, page.id).map(item => String(item.id))
      const before = capturePage(database, canvasId, page.id, index, moved)
      preparePageDeletion(database, canvasId, page.id, fields.destination, actor)
      archivePage(database, canvasId, page.id, revision + 1)
      edit = pageEdit('page', null, 'lifecycle:' + page.id, before, capturePage(database, canvasId, page.id, index, moved))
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
      edit = pageEdit('page', null, 'order', pages.map(item => item.id), ids)
      break
    }
    case 'enclose-layers': {
      if (!page) throw unavailable()
      const original = pageLayerDocument(database, canvasId, page.id)
      const artwork = enclosePageLayers(original, fields.layers)
      frame = createFrameWithLayers(database, canvasId, page.id, actor,
        { ...artwork.bounds, title: fields.title ?? 'Enclosed graphics' }, artwork.selected)
      database.prepare('UPDATE pages SET layer_document = ? WHERE canvas_id = ? AND id = ?')
        .run(artwork.remaining, canvasId, page.id)
      edit = pageEdit('layer', page.id, 'layers:' + page.id, { document: original, frame: null },
        { document: artwork.remaining, frame: getFrame(database, canvasId, frame) })
      break
    }
    case 'layer': {
      if (!page) throw unavailable()
      const before = pageLayerDocument(database, canvasId, page.id)
      const document = changeLayerDocument(before, fields)
      database.prepare('UPDATE pages SET layer_document = ? WHERE canvas_id = ? AND id = ?')
        .run(document, canvasId, page.id)
      edit = pageEdit('layer', page.id, 'layers:' + page.id, before, document)
      break
    }
    case 'add-guide':
    case 'delete-guide': {
      if (!page) throw unavailable()
      edit = changeGuide(database, canvasId, page.id, actor, revision, fields)
      break
    }
    case 'undo-guide':
    case 'redo-guide':
    case 'undo-layer':
    case 'redo-layer':
    case 'undo-page':
    case 'redo-page': {
      if (!page) throw unavailable()
      const category = fields.action.endsWith('-guide') ? 'guide' : fields.action.endsWith('-layer') ? 'layer' : 'page'
      intent = fields.action.startsWith('undo-') ? 'undo' : 'redo'
      edit = pageReversal(database, canvasId, page.id, actor, category, intent)
      if (edit.target.startsWith('lifecycle:')) {
        const reversal = reversePageLifecycle(database, canvasId, actor, revision + 1, pages, edit)
        if (reversal.archived) {
          if (reversal.id === active) active = pages.find(entry => entry.id !== reversal.id)?.id
        } else {
          const current = listPages(database, canvasId)
          const ids = current.filter(entry => entry.id !== reversal.id).map(entry => entry.id)
          ids.splice(reversal.index, 0, reversal.id)
          applyOrder(database, canvasId, current, ids)
          active = reversal.id
        }
      } else {
        frame = applyReversal(database, canvasId, page, pages, edit, actor, revision + 1)
      }
      break
    }
    case 'order': {
      const ids = fields.pages
      const allowed = new Set(pages.map(item => item.id))
      if (!pages.length || !Array.isArray(ids) || ids.length !== pages.length || new Set(ids).size !== pages.length ||
          ids.some(id => !allowed.has(id))) {
        throw new RequestError(422, 'INVALID_PAGE_ORDER', 'Provide each current page exactly once.')
      }
      applyOrder(database, canvasId, pages, ids)
      edit = pageEdit('page', null, 'order', pages.map(item => item.id), ids)
      break
    }
    default:
      throw new RequestError(422, 'INVALID_PAGE_ACTION', 'Choose a valid page action.')
  }
  if (edit) {
    if (edit.before_value === edit.after_value) return { pages, active, revision, frame }
    recordPageEdit(database, canvasId, actor, revision + 1, edit, intent)
  }
  database.prepare('UPDATE canvases SET pages_revision = pages_revision + 1, updated_at = ? WHERE id = ?').run(Date.now(), canvasId)
  return { pages: listPages(database, canvasId), active, revision: revision + 1, frame }
}

function applyReversal(database: DatabaseSync, canvas: string, page: Page, pages: Page[], edit: PageEdit,
  actor: string, nextRevision: number): string | undefined {
  if (edit.category === 'guide') {
    reverseGuide(database, canvas, page.id, edit)
    return undefined
  }
  if (edit.target === 'order') {
    if (JSON.stringify(pages.map(item => item.id)) !== edit.before_value) throw reversalConflict()
    applyOrder(database, canvas, pages, JSON.parse(edit.after_value) as string[])
    return undefined
  }
  const column = edit.category === 'layer' ? 'layer_document' : edit.target.startsWith('title:') ? 'title' : 'background'
  const current = column === 'layer_document' ? pageLayerDocument(database, canvas, page.id) : page[column]
  const before: unknown = JSON.parse(edit.before_value)
  if (column === 'layer_document' && before && typeof before === 'object') {
    const expected = before as EnclosureState
    const target = JSON.parse(edit.after_value) as EnclosureState
    if (current !== expected.document) throw reversalConflict()
    if (expected.frame) {
      const existing = database.prepare('SELECT revision, page_id FROM frames WHERE canvas_id = ? AND id = ?')
        .get(canvas, expected.frame.id)
      if (existing?.revision !== expected.frame.revision || existing.page_id !== page.id) throw reversalConflict()
      requireIdleFrame(database, expected.frame.id)
      database.prepare('DELETE FROM frames WHERE canvas_id = ? AND id = ?').run(canvas, expected.frame.id)
    }
    let recreated: string | undefined
    if (target.frame) {
      const saved = target.frame
      recreated = createFrameWithLayers(database, canvas, page.id, actor, saved, saved.layer_document,
        { id: saved.id, revision: nextRevision })
      edit.after_value = JSON.stringify({ ...target, frame: getFrame(database, canvas, recreated) })
    }
    database.prepare('UPDATE pages SET layer_document = ? WHERE canvas_id = ? AND id = ?').run(target.document, canvas, page.id)
    return recreated
  }
  if (JSON.stringify(current) !== edit.before_value) throw reversalConflict()
  const value = JSON.parse(edit.after_value) as string | null
  database.prepare(`UPDATE pages SET ${column} = ? WHERE canvas_id = ? AND id = ?`).run(value, canvas, page.id)
  return undefined
}

function unavailable() {
  return new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
}
