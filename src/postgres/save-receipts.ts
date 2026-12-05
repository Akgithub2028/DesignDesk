import type { TransactionSql } from 'postgres'
import { RequestError } from '../http.js'
import { saveReceipt } from '../save-receipts.js'

export async function saveWithReceipt<T>(sql: TransactionSql, canvas: string, actor: string, scope: 'page' | 'frame',
  fields: Record<string, unknown>, change: () => Promise<T>): Promise<T> {
  const receipt = saveReceipt(scope, fields)
  if (!receipt) return change()
  const { id, fingerprint } = receipt
  const cutoff = Date.now() - 60 * 60 * 1000
  const [recorded] = await sql<{ fingerprint: string, response_json: T }[]>`
    SELECT fingerprint, response_json FROM designdesk.canvas_save_receipts
    WHERE canvas_id = ${canvas} AND author_id = ${actor} AND request_id = ${id} AND committed_at >= ${cutoff}`
  if (recorded) {
    if (recorded.fingerprint !== fingerprint) throw new RequestError(409, 'SAVE_ID_REUSED', 'This request ID was already used for a different save.')
    return recorded.response_json
  }
  await sql`DELETE FROM designdesk.canvas_save_receipts WHERE canvas_id = ${canvas} AND committed_at < ${cutoff}`
  const result = await change()
  await sql`
    INSERT INTO designdesk.canvas_save_receipts (canvas_id, author_id, request_id, fingerprint, response_json, committed_at)
    VALUES (${canvas}, ${actor}, ${id}, ${fingerprint}, ${JSON.stringify(result)}::text::jsonb, ${Date.now()})`
  await sql`DELETE FROM designdesk.canvas_save_receipts WHERE canvas_id = ${canvas} AND sequence IN (
    SELECT sequence FROM designdesk.canvas_save_receipts WHERE canvas_id = ${canvas} ORDER BY sequence DESC OFFSET 250)`
  return result
}
