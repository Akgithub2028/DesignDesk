import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

export type Guide = { id: string, axis: 'x' | 'y', position: number }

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
    database.prepare('INSERT INTO page_guides VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), canvas, page, axis, position, actor, revision + 1)
  } else if (fields.action === 'delete-guide' && typeof fields.guide === 'string') {
    const removed = database.prepare('DELETE FROM page_guides WHERE id = ? AND canvas_id = ? AND page_id = ?')
      .run(fields.guide, canvas, page)
    if (!removed.changes) throw new RequestError(404, 'GUIDE_UNAVAILABLE', 'This guide is unavailable.')
  } else if (fields.action === 'undo-guide') {
    const removed = database.prepare(`
      DELETE FROM page_guides WHERE canvas_id = ? AND page_id = ? AND created_by = ? AND created_revision = ?
    `).run(canvas, page, actor, revision)
    if (!removed.changes) throw new RequestError(409, 'GUIDE_UNDO_CONFLICT', 'Only your most recent guide addition can be undone.')
  } else {
    throw new RequestError(422, 'INVALID_GUIDE_ACTION', 'Choose a valid guide action.')
  }
}

export function snapCoordinate(database: DatabaseSync, canvas: string, page: string, axis: 'x' | 'y', value: number) {
  const nearest = database.prepare(`
    SELECT position FROM page_guides WHERE canvas_id = ? AND page_id = ? AND axis = ? AND abs(position - ?) <= 8
    ORDER BY abs(position - ?), position LIMIT 1
  `).get(canvas, page, axis, value, value)?.position
  return typeof nearest === 'number' ? nearest : value
}
