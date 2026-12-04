import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'
import type { Frame } from './frames.js'

export const frameSourceLimit = 24 * 1024

export function requireIdleFrame(database: DatabaseSync, frame: string) {
  if (database.prepare('SELECT 1 FROM frame_streams WHERE frame_id = ? AND expires_at > ?').get(frame, Date.now())) {
    throw new RequestError(409, 'FRAME_STREAMING', 'This frame has an active stream.')
  }
}

export function changeFrameStream(database: DatabaseSync, frame: Frame, actor: string, fields: Record<string, unknown>,
  commit: (source: string) => Frame) {
  const now = Date.now()
  database.prepare('DELETE FROM frame_streams WHERE frame_id = ? AND expires_at <= ?').run(frame.id, now)
  if (fields.action === 'stream-begin') {
    requireIdleFrame(database, frame.id)
    database.prepare('DELETE FROM frame_streams WHERE expires_at <= ?').run(now)
    const active = database.prepare('SELECT count(*) AS total FROM frame_streams').get()?.total
    if (Number(active) >= 64) throw new RequestError(503, 'STREAM_CAPACITY', 'Frame stream capacity is temporarily full.')
    const id = randomUUID()
    const expiresAt = now + 120_000
    database.prepare('INSERT INTO frame_streams VALUES (?, ?, ?, ?, ?, ?)')
      .run(frame.id, id, actor, frame.revision, '', expiresAt)
    return { frame, stream: { id, expiresAt, length: 0 } }
  }
  const lease = database.prepare(`
    SELECT id, source, expires_at FROM frame_streams
    WHERE frame_id = ? AND id = ? AND author_id = ? AND revision = ?
  `).get(frame.id, typeof fields.stream === 'string' ? fields.stream : '', actor, frame.revision) as
    { id: string, source: string, expires_at: number } | undefined
  if (!lease) throw new RequestError(409, 'STREAM_UNAVAILABLE', 'This stream has expired or belongs to another editor.')
  if (fields.action === 'stream-chunk') {
    const chunk = fields.chunk
    if (typeof chunk !== 'string' || !chunk || fields.offset !== lease.source.length) {
      throw new RequestError(409, 'STREAM_OFFSET', 'Send the next chunk at the acknowledged offset.')
    }
    const source = lease.source + chunk
    if (Buffer.byteLength(source) > frameSourceLimit) throw new RequestError(422, 'FRAME_CONTENT_LIMIT', 'Keep the frame source within 24 KiB.')
    database.prepare('UPDATE frame_streams SET source = ? WHERE frame_id = ?').run(source, frame.id)
    return { frame, stream: { id: lease.id, expiresAt: lease.expires_at, length: source.length } }
  }
  database.prepare('DELETE FROM frame_streams WHERE frame_id = ?').run(frame.id)
  return { frame: fields.action === 'stream-end' ? commit(lease.source) : frame }
}
