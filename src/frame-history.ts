import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

const historyLimit = 50

export function recordFrameVersion(database: DatabaseSync, frameId: string, actor: string | null, operation: string) {
  database.prepare(`
    INSERT INTO frame_versions (frame_id, revision, author_id, timestamp, operation, source, width, height, rotation, fill, title, x, y, layer_document, page_id, media_document)
    SELECT id, revision, ?, ?, ?, source, width, height, rotation, fill, title, x, y, layer_document, page_id, media_document FROM frames WHERE id = ?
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
    SELECT v.revision, v.timestamp, v.operation, a.name AS author, v.agent_label AS agent, json_array_length(v.stream_offsets) AS steps
    FROM frame_versions AS v LEFT JOIN accounts AS a ON a.id = v.author_id
    WHERE v.frame_id = ? ORDER BY v.revision DESC
  `).all(frameId) as { revision: number, timestamp: number, operation: string, author: string | null, agent: string | null, steps: number }[]
}

export function frameVersion(database: DatabaseSync, frameId: string, value: unknown) {
  const revision = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new RequestError(422, 'INVALID_FRAME_REVISION', 'Choose an available frame revision.')
  }
  const result = database.prepare(`
    SELECT revision, source, width, height, rotation, fill, layer_document, stream_offsets, media_document FROM frame_versions WHERE frame_id = ? AND revision = ?
  `).get(frameId, revision) as { revision: number, source: string, width: number, height: number, rotation: number, fill: string, layer_document: string, stream_offsets: string, media_document: string } | undefined
  if (!result) throw new RequestError(404, 'FRAME_VERSION_UNAVAILABLE', 'This frame revision is no longer available.')
  return result
}

export function reversalAvailability(database: DatabaseSync, frameId: string, revision: number, actor: string) {
  const current = database.prepare(
    'SELECT author_id, operation FROM frame_versions WHERE frame_id = ? AND revision = ?',
  ).get(frameId, revision)
  const previous = database.prepare(
    'SELECT page_id FROM frame_versions WHERE frame_id = ? AND revision = ? AND title IS NOT NULL AND x IS NOT NULL AND y IS NOT NULL',
  ).get(frameId, revision - 1)
  const personal = current?.author_id === actor && Boolean(previous)
  return {
    undo: personal && (current?.operation === 'edit' || current?.operation === 'layer' || current?.operation === 'restore' ||
      current?.operation === 'redo' || current?.operation === 'stream-end' || current?.operation === 'media' || current?.operation === 'transfer' && typeof previous?.page_id === 'string'),
    redo: personal && current?.operation === 'undo',
  }
}

export function reversalVersion(database: DatabaseSync, frameId: string, revision: number, actor: string, intent: 'undo' | 'redo') {
  if (!reversalAvailability(database, frameId, revision, actor)[intent]) {
    throw new RequestError(409, 'FRAME_REVERSAL_CONFLICT', 'The latest frame change cannot be reversed by this account.')
  }
  const version = frameVersion(database, frameId, revision - 1)
  const placement = database.prepare('SELECT title, x, y, page_id FROM frame_versions WHERE frame_id = ? AND revision = ?')
    .get(frameId, version.revision) as { title: string, x: number, y: number, page_id: string | null }
  return { ...version, ...placement }
}
