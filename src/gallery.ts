import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

export type Publication = { id: string, title: string }

export function createGallery(database: DatabaseSync) {
  return {
    list() {
      return database.prepare(`
        SELECT c.id, c.title FROM gallery_listings AS g
        JOIN canvases AS c ON c.id = g.canvas_id
        LEFT JOIN workspaces AS w ON w.id = c.workspace_id
        WHERE coalesce(w.allow_links, 1) = 1 ORDER BY g.published_at DESC, c.id LIMIT 100
      `).all() as Publication[]
    },
    isPublished(id: string) {
      return Boolean(database.prepare('SELECT 1 FROM gallery_listings WHERE canvas_id = ?').get(id))
    },
    change(owner: string, id: string, action: unknown) {
      if (action !== 'publish' && action !== 'unpublish') {
        throw new RequestError(422, 'INVALID_PUBLICATION', 'Choose whether to publish or unpublish this canvas.')
      }
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = database.prepare(`
          SELECT coalesce(w.allow_links, 1) AS allowed FROM canvases AS c
          LEFT JOIN workspaces AS w ON w.id = c.workspace_id
          WHERE c.id = ? AND c.owner_id = ?
        `).get(id, owner)
        if (!canvas) throw new RequestError(404, 'NOT_FOUND', 'This canvas is unavailable.')
        if (action === 'unpublish') {
          database.prepare('DELETE FROM gallery_listings WHERE canvas_id = ?').run(id)
        } else {
          if (!canvas.allowed) throw new RequestError(403, 'WORKSPACE_LINKS_DISABLED', 'This workspace disables public canvas listings.')
          database.prepare('INSERT INTO gallery_listings VALUES (?, ?) ON CONFLICT DO NOTHING').run(id, Date.now())
        }
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
  }
}
