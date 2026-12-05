import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

export function saveReceipt(scope: 'page' | 'frame', fields: Record<string, unknown>) {
  const id = fields.requestId
  if (id === undefined) return undefined
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) {
    throw new RequestError(422, 'INVALID_SAVE_ID', 'Choose a valid save request ID.')
  }
  const ordered = Object.keys(fields).filter(key => key !== 'requestId').sort().map(key => [key, fields[key]])
  const fingerprint = createHash('sha256').update(JSON.stringify([scope, ordered])).digest('hex')
  return { id, fingerprint }
}

export function withSaveReceipt<T>(database: DatabaseSync, canvas: string, actor: string, scope: 'page' | 'frame',
  fields: Record<string, unknown>, mutate: () => T): T {
  const receipt = saveReceipt(scope, fields)
  if (!receipt) return mutate()
  const { id, fingerprint } = receipt
  const cutoff = Date.now() - 60 * 60 * 1000
  const recorded = database.prepare(`
    SELECT fingerprint, response_json FROM canvas_save_receipts
    WHERE canvas_id = ? AND author_id = ? AND request_id = ? AND committed_at >= ?
  `).get(canvas, actor, id, cutoff)
  if (recorded) {
    if (recorded.fingerprint !== fingerprint) throw new RequestError(409, 'SAVE_ID_REUSED', 'This request ID was already used for a different save.')
    return JSON.parse(String(recorded.response_json)) as T
  }
  database.prepare('DELETE FROM canvas_save_receipts WHERE canvas_id = ? AND committed_at < ?').run(canvas, cutoff)
  const result = mutate()
  database.prepare(`
    INSERT INTO canvas_save_receipts (canvas_id, author_id, request_id, fingerprint, response_json, committed_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(canvas, actor, id, fingerprint, JSON.stringify(result), Date.now())
  database.prepare(`
    DELETE FROM canvas_save_receipts WHERE canvas_id = ? AND rowid IN (
      SELECT rowid FROM canvas_save_receipts WHERE canvas_id = ? ORDER BY committed_at DESC, rowid DESC LIMIT -1 OFFSET 250
    )
  `).run(canvas, canvas)
  return result
}
