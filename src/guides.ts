import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'
import { pageEdit, reversalConflict } from './page-history.js'
import type { PageEdit } from './page-history.js'

export type Guide = { id: string, axis: 'x' | 'y', position: number }
type StoredGuide = Guide & { created_by: string | null, created_revision: number | null }

function storedGuide(database: DatabaseSync, canvas: string, page: string, id: string) {
  return database.prepare(`
    SELECT id, axis, position, created_by, created_revision FROM page_guides WHERE canvas_id = ? AND page_id = ? AND id = ?
  `).get(canvas, page, id) as StoredGuide | undefined
}

function insertGuide(database: DatabaseSync, canvas: string, page: string, guide: StoredGuide) {
  database.prepare(`
    INSERT INTO page_guides (id, canvas_id, page_id, axis, position, created_by, created_revision) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(guide.id, canvas, page, guide.axis, guide.position, guide.created_by, guide.created_revision)
}

export function pageGuides(database: DatabaseSync, canvas: string, page: string) {
  return database.prepare('SELECT id, axis, position FROM page_guides WHERE canvas_id = ? AND page_id = ? ORDER BY axis, position')
    .all(canvas, page) as Guide[]
}

export function copyGuides(database: DatabaseSync, source: string, page: string, destination: string, destinationPage: string) {
  const insert = database.prepare('INSERT INTO page_guides (id, canvas_id, page_id, axis, position) VALUES (?, ?, ?, ?, ?)')
  for (const guide of pageGuides(database, source, page)) insert.run(randomUUID(), destination, destinationPage, guide.axis, guide.position)
}

export function changeGuide(database: DatabaseSync, canvas: string, page: string, actor: string, revision: number,
  fields: Record<string, unknown>) {
  if (fields.action === 'add-guide') {
    const axis = fields.axis
    const raw = fields.position
    const position = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN
    if ((axis !== 'x' && axis !== 'y') || !Number.isFinite(position) || Math.abs(position) > 8192) {
      throw new RequestError(422, 'INVALID_GUIDE', 'Choose an axis and a position from −8192 to 8192.')
    }
    if (pageGuides(database, canvas, page).length >= 50) throw new RequestError(409, 'GUIDE_LIMIT', 'A page can hold up to 50 guides.')
    const guide = { id: randomUUID(), axis, position, created_by: actor, created_revision: revision + 1 } as const
    insertGuide(database, canvas, page, guide)
    return pageEdit('guide', page, 'guide:' + guide.id, null, guide)
  } else if (fields.action === 'delete-guide' && typeof fields.guide === 'string') {
    const guide = storedGuide(database, canvas, page, fields.guide)
    if (!guide) throw new RequestError(404, 'GUIDE_UNAVAILABLE', 'This guide is unavailable.')
    database.prepare('DELETE FROM page_guides WHERE id = ? AND canvas_id = ? AND page_id = ?').run(guide.id, canvas, page)
    return pageEdit('guide', page, 'guide:' + guide.id, guide, null)
  }
  throw new RequestError(422, 'INVALID_GUIDE_ACTION', 'Choose a valid guide action.')
}

export function reverseGuide(database: DatabaseSync, canvas: string, page: string, edit: PageEdit) {
  const id = edit.target.slice('guide:'.length)
  const before = JSON.parse(edit.before_value) as StoredGuide | null
  const after = JSON.parse(edit.after_value) as StoredGuide | null
  const current = storedGuide(database, canvas, page, id) ?? null
  if (current?.id !== before?.id || current?.axis !== before?.axis || current?.position !== before?.position) {
    throw reversalConflict()
  }
  if (after) {
    if (pageGuides(database, canvas, page).length >= 50) throw reversalConflict()
    const creator = after.created_by && database.prepare('SELECT 1 FROM accounts WHERE id = ?').get(after.created_by)
    insertGuide(database, canvas, page, { ...after, created_by: creator ? after.created_by : null })
  } else {
    database.prepare('DELETE FROM page_guides WHERE id = ? AND canvas_id = ? AND page_id = ?').run(id, canvas, page)
  }
}

export function snapCoordinate(database: DatabaseSync, canvas: string, page: string, axis: 'x' | 'y', value: number) {
  const nearest = database.prepare(`
    SELECT position FROM page_guides WHERE canvas_id = ? AND page_id = ? AND axis = ? AND abs(position - ?) <= 8
    ORDER BY abs(position - ?), position LIMIT 1
  `).get(canvas, page, axis, value, value)?.position
  return typeof nearest === 'number' ? nearest : value
}
