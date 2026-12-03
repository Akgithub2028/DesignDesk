import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

export type Canvas = { id: string, title: string, updated_at: number }
export type Page = { id: string, title: string }

export function createCanvases(database: DatabaseSync) {
  function get(owner: string, id: string) {
    const canvas = database.prepare('SELECT id, title, updated_at FROM canvases WHERE owner_id = ? AND id = ?')
      .get(owner, id) as Canvas | undefined
    if (!canvas) throw new RequestError(404, 'NOT_FOUND', 'This canvas is unavailable.')
    const pages = database.prepare('SELECT id, title FROM pages WHERE canvas_id = ? ORDER BY position')
      .all(id) as Page[]
    return { ...canvas, pages }
  }

  function title(value: unknown) {
    const clean = typeof value === 'string' ? value.trim() : ''
    if (!clean || clean.length > 120) throw new RequestError(422, 'INVALID_TITLE', 'Enter a title of 1–120 characters.')
    return clean
  }

  return {
    list(owner: string, query: string) {
      if (query.length > 120) throw new RequestError(422, 'INVALID_QUERY', 'Enter a shorter search term.')
      return database.prepare(`
        SELECT id, title, updated_at FROM canvases
        WHERE owner_id = ? AND instr(lower(title), lower(?)) > 0
        ORDER BY updated_at DESC, id LIMIT 100
      `).all(owner, query) as Canvas[]
    },
    get,
    create(owner: string, value: unknown) {
      const name = title(value)
      const id = randomUUID()
      database.exec('BEGIN IMMEDIATE')
      try {
        database.prepare('INSERT INTO canvases VALUES (?, ?, ?, ?)').run(id, owner, name, Date.now())
        database.prepare('INSERT INTO pages VALUES (?, ?, ?, 0)').run(randomUUID(), id, 'Page 1')
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
      return get(owner, id)
    },
    rename(owner: string, id: string, value: unknown) {
      const name = title(value)
      const result = database.prepare('UPDATE canvases SET title = ?, updated_at = ? WHERE owner_id = ? AND id = ?')
        .run(name, Date.now(), owner, id)
      if (!result.changes) throw new RequestError(404, 'NOT_FOUND', 'This canvas is unavailable.')
      return get(owner, id)
    },
  }
}
