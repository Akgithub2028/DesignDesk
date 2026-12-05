import { randomUUID } from 'node:crypto'
import type { TransactionSql } from 'postgres'
import type { Guide } from '../guides.js'
import { RequestError } from '../http.js'
import { isEditorId } from './editor-ids.js'

export async function readGuides(sql: TransactionSql, canvas: string, page: string) {
  return [...await sql<Guide[]>`SELECT id, axis, position FROM designdesk.page_guides
    WHERE canvas_id = ${canvas} AND page_id = ${page} ORDER BY axis, position, id`]
}

export function insertGuide(sql: TransactionSql, canvas: string, page: string, guide: Guide) {
  return sql`INSERT INTO designdesk.page_guides VALUES (${guide.id}, ${canvas}, ${page}, ${guide.axis}, ${guide.position})`
}

export async function changeGuide(sql: TransactionSql, canvas: string, page: string, fields: Record<string, unknown>) {
  if (fields.action === 'add-guide') {
    const { axis, position: raw } = fields
    const position = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN
    if ((axis !== 'x' && axis !== 'y') || !Number.isFinite(position) || Math.abs(position) > 8192) {
      throw new RequestError(422, 'INVALID_GUIDE', 'Choose an axis and a position from −8192 to 8192.')
    }
    if ((await readGuides(sql, canvas, page)).length >= 50) {
      throw new RequestError(409, 'GUIDE_LIMIT', 'A page can hold up to 50 guides.')
    }
    const guide = { id: randomUUID(), axis, position } as const
    await insertGuide(sql, canvas, page, guide)
    return { before: { page, guide: null }, after: { page, guide } }
  }
  const id = fields.guide
  if (!isEditorId(id)) throw new RequestError(404, 'GUIDE_UNAVAILABLE', 'This guide is unavailable.')
  const [guide] = await sql<Guide[]>`DELETE FROM designdesk.page_guides
    WHERE canvas_id = ${canvas} AND page_id = ${page} AND id = ${id} RETURNING id, axis, position`
  if (!guide) throw new RequestError(404, 'GUIDE_UNAVAILABLE', 'This guide is unavailable.')
  return { before: { page, guide }, after: { page, guide: null } }
}

export async function snapGuide(sql: TransactionSql, canvas: string, page: string, axis: string, value: number) {
  const [guide] = await sql<{ position: number }[]>`SELECT position FROM designdesk.page_guides
    WHERE canvas_id = ${canvas} AND page_id = ${page} AND axis = ${axis} AND abs(position - ${value}) <= 8
    ORDER BY abs(position - ${value}), position LIMIT 1`
  return guide?.position ?? value
}
