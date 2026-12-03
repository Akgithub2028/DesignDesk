import type { DatabaseSync } from 'node:sqlite'
import type { Canvas } from './canvases.js'
import { RequestError } from './http.js'

export type CanvasComment = { id: number, body: string, author: string }
export const canComment = (role: Canvas['role']) => role === 'owner' || role === 'edit' || role === 'comment'

export function createComments(database: DatabaseSync) {
  return {
    list(canvas: Canvas) {
      return database.prepare(`
        SELECT c.id, c.body, coalesce(a.name, 'Deleted account') AS author
        FROM canvas_comments AS c LEFT JOIN accounts AS a ON a.id = c.author_id
        WHERE canvas_id = ? ORDER BY c.id DESC LIMIT 100
      `).all(canvas.id) as CanvasComment[]
    },
    add(canvas: Canvas, accountId: string, value: unknown) {
      if (!canComment(canvas.role)) throw new RequestError(403, 'CANVAS_COMMENT_REQUIRED', 'Your canvas role cannot post comments.')
      const body = typeof value === 'string' ? value.trim() : ''
      if (!body || body.length > 2000) throw new RequestError(422, 'INVALID_COMMENT', 'Enter a comment of 1–2,000 characters.')
      const result = database.prepare('INSERT INTO canvas_comments (canvas_id, author_id, body) VALUES (?, ?, ?)')
        .run(canvas.id, accountId, body)
      return Number(result.lastInsertRowid)
    },
  }
}
