import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

const historyLimit = 50

export function recordFrameVersion(database: DatabaseSync, frameId: string, actor: string | null, operation: string) {
  database.prepare(`
    INSERT INTO frame_versions (frame_id, revision, author_id, timestamp, operation, source, width, height, rotation, fill)
    SELECT id, revision, ?, ?, ?, source, width, height, rotation, fill FROM frames WHERE id = ?
  `).run(actor, Date.now(), operation, frameId)
  database.prepare(`
    DELETE FROM frame_versions WHERE frame_id = ? AND revision IN (
      SELECT v.revision FROM frame_versions AS v JOIN frames AS f ON f.id = v.frame_id
      WHERE v.frame_id = ? AND v.revision <> coalesce(f.approved_revision, -1)
      ORDER BY v.revision DESC LIMIT -1 OFFSET ?
    )
  `).run(frameId, frameId, historyLimit)
}

export function frameHistory(database: DatabaseSync, frameId: string) {
  return database.prepare(`
    SELECT v.revision, v.timestamp, v.operation, a.name AS author
    FROM frame_versions AS v LEFT JOIN accounts AS a ON a.id = v.author_id
    WHERE v.frame_id = ? ORDER BY v.revision DESC
  `).all(frameId) as { revision: number, timestamp: number, operation: string, author: string | null }[]
}

export function frameVersion(database: DatabaseSync, frameId: string, value: unknown) {
  const revision = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new RequestError(422, 'INVALID_FRAME_REVISION', 'Choose an available frame revision.')
  }
  const result = database.prepare(`
    SELECT revision, source, width, height, rotation, fill FROM frame_versions WHERE frame_id = ? AND revision = ?
  `).get(frameId, revision) as { revision: number, source: string, width: number, height: number, rotation: number, fill: string } | undefined
  if (!result) throw new RequestError(404, 'FRAME_VERSION_UNAVAILABLE', 'This frame revision is no longer available.')
  return result
}
