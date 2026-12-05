import { randomUUID } from 'node:crypto'
import type { TransactionSql } from 'postgres'
import { frameSourceLimit } from '../frame-streams.js'
import type { Frame } from '../frames.js'
import { RequestError } from '../http.js'
import { isEditorId } from './editor-ids.js'

export async function requireIdleFrame(sql: TransactionSql, frame: string) {
  if ((await sql`SELECT 1 FROM designdesk.frame_streams WHERE frame_id = ${frame} AND expires_at > ${Date.now()}`).length) {
    throw new RequestError(409, 'FRAME_STREAMING', 'This frame has an active stream.')
  }
}

// Called with the same canvas lock used for ordinary frame changes and approvals.
export async function changeFrameStream(sql: TransactionSql, frame: Frame, actor: string,
  action: 'stream-begin' | 'stream-chunk' | 'stream-end' | 'stream-cancel', fields: Record<string, unknown>,
  commit: (source: string, offsets: number[]) => Promise<Frame>) {
  const now = Date.now()
  if (action === 'stream-begin') {
    await sql`SELECT pg_advisory_xact_lock(1482534691, 8504)`
    await sql`DELETE FROM designdesk.frame_streams WHERE expires_at <= ${now}`
    await requireIdleFrame(sql, frame.id)
    const [capacity] = await sql<{ full: boolean }[]>`SELECT count(*) >= 64 AS full FROM designdesk.frame_streams`
    if (capacity?.full) throw new RequestError(503, 'STREAM_CAPACITY', 'Frame stream capacity is temporarily full.')
    const id = randomUUID()
    const expiresAt = now + 120_000
    await sql`INSERT INTO designdesk.frame_streams (frame_id, id, author_id, revision, expires_at)
      VALUES (${frame.id}, ${id}, ${actor}, ${frame.revision}, ${expiresAt})`
    return { frame, page: frame.page_id, stream: { id, expiresAt, length: 0 } }
  }
  const id = isEditorId(fields.stream) ? fields.stream : null
  const [lease] = await sql<{ source: string, offsets: number[], expires_at: string }[]>`
    SELECT source, offsets, expires_at FROM designdesk.frame_streams
    WHERE frame_id = ${frame.id} AND id = ${id} AND author_id = ${actor} AND revision = ${frame.revision}
      AND expires_at > ${now}`
  if (!lease) throw new RequestError(409, 'STREAM_UNAVAILABLE', 'This stream has expired or belongs to another editor.')
  if (action === 'stream-chunk') {
    if (typeof fields.chunk !== 'string' || !fields.chunk || fields.offset !== lease.source.length) {
      throw new RequestError(409, 'STREAM_OFFSET', 'Send the next chunk at the acknowledged offset.')
    }
    const source = lease.source + fields.chunk
    if (Buffer.byteLength(source) > frameSourceLimit) throw new RequestError(422, 'FRAME_CONTENT_LIMIT', 'Keep the frame source within 24 KiB.')
    if (lease.offsets.length >= 64) throw new RequestError(409, 'STREAM_CHUNK_LIMIT', 'Finish the stream before sending more chunks.')
    await sql`UPDATE designdesk.frame_streams SET source = ${source}, offsets = ${sql.json([...lease.offsets, source.length])}
      WHERE frame_id = ${frame.id}`
    return { frame, page: frame.page_id, stream: { id, expiresAt: Number(lease.expires_at), length: source.length } }
  }
  await sql`DELETE FROM designdesk.frame_streams WHERE frame_id = ${frame.id}`
  return { frame: action === 'stream-end' ? await commit(lease.source, lease.offsets) : frame, page: frame.page_id }
}
