import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas } from './canvases.js'
import type { PreviewMedia } from './frame-media.js'
import { getFrame } from './frames.js'
import { RequestError } from './http.js'
import { frameLayers, layerOverlay, layerSelectionBounds } from './layers.js'

const linkLifetime = 7 * 24 * 60 * 60 * 1000
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

const previewCacheLifetime = 60_000
const previewCacheLimit = 16 * 1024 * 1024
const previewCacheEntries = 8

export function frameImageSnapshotKey(frame: { id: string, revision: number, width: number, height: number }, html: string) {
  return createHash('sha256').update(JSON.stringify([frame.id, frame.revision, frame.width, frame.height]))
    .update(html).digest('hex')
}

export function createFrameImageCache(now = Date.now) {
  const entries = new Map<string, { bytes: Buffer, expires: number }>()
  let size = 0
  function remove(key: string) {
    const entry = entries.get(key)
    if (!entry) return
    size -= entry.bytes.length
    entries.delete(key)
  }

  return {
    get(key: string) {
      const entry = entries.get(key)
      if (!entry) return
      if (entry.expires <= now()) {
        remove(key)
        return
      }
      entries.delete(key)
      entries.set(key, entry)
      return entry.bytes
    },
    set(key: string, bytes: Buffer) {
      if (bytes.length > previewCacheLimit) return
      remove(key)
      while (entries.size >= previewCacheEntries || size + bytes.length > previewCacheLimit) {
        remove(entries.keys().next().value!)
      }
      entries.set(key, { bytes, expires: now() + previewCacheLifetime })
      size += bytes.length
    },
  }
}

export function layerExport(document: string, layer: string, frame?: { width: number, height: number }, media?: PreviewMedia) {
  // Frame layers retain their exact position and viewport for compositing over the exported frame.
  // A standalone page layer uses its laid-out bounds because a page has no fixed viewport.
  const bounds = frame ? [0, 0, frame.width, frame.height] : layerSelectionBounds(frameLayers(document))[layer]
  if (!bounds) throw new RequestError(404, 'LAYER_UNAVAILABLE', 'This layer is unavailable.')
  const [left, top, right, bottom] = bounds as [number, number, number, number]
  const x = Math.floor(left)
  const y = Math.floor(top)
  const width = Math.max(1, Math.ceil(right) - x)
  const height = Math.max(1, Math.ceil(bottom) - y)
  const artwork = layerOverlay(document, false, layer, [x, y, width, height].join(' '))
  return { width, height, html: `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'">
    <style>html,body{margin:0;background:transparent}</style>${media?.head ?? ''}${artwork}` }
}

function unavailable() {
  return new RequestError(404, 'IMAGE_LINK_UNAVAILABLE', 'This live image link is unavailable.')
}

export function createImageLinks(database: DatabaseSync, now = Date.now) {
  function policyAllows(canvas: string) {
    return database.prepare(`
      SELECT coalesce(w.allow_links, 1) AS allowed FROM canvases c LEFT JOIN workspaces w ON w.id = c.workspace_id
      WHERE c.id = ?
    `).get(canvas)?.allowed === 1
  }

  return {
    info(canvas: Canvas, frame: string) {
      if (canvas.role !== 'owner') return undefined
      const expires = database.prepare('SELECT expires_at FROM frame_image_links WHERE frame_id = ? AND expires_at > ?')
        .get(frame, now())?.expires_at
      return { expiresAt: typeof expires === 'number' ? expires : null, allowed: policyAllows(canvas.id) }
    },
    manage(canvas: Canvas, frameId: string, action: unknown) {
      if (canvas.role !== 'owner') throw new RequestError(403, 'CANVAS_OWNER_REQUIRED', 'Only the canvas owner can manage live image links.')
      const frame = getFrame(database, canvas.id, frameId)
      if (action === 'revoke') {
        database.prepare('DELETE FROM frame_image_links WHERE frame_id = ?').run(frame.id)
        return null
      }
      if (action !== 'create') throw new RequestError(422, 'INVALID_IMAGE_LINK', 'Choose whether to create or revoke the live image link.')
      if (frame.hidden || !policyAllows(canvas.id)) {
        throw new RequestError(403, 'IMAGE_LINK_DISABLED', 'Make the frame visible and enable workspace links before sharing its image.')
      }
      const token = randomBytes(32).toString('hex')
      const expiresAt = now() + linkLifetime
      database.prepare(`
        INSERT INTO frame_image_links VALUES (?, ?, ?) ON CONFLICT(frame_id) DO UPDATE SET
          token_digest = excluded.token_digest, expires_at = excluded.expires_at
      `).run(frame.id, digest(token), expiresAt)
      return { path: '/frame-image/' + token + '.png', expiresAt }
    },
    current(token: string) {
      const grant = database.prepare(`
        SELECT f.canvas_id, f.id FROM frame_image_links l JOIN frames f ON f.id = l.frame_id
        WHERE token_digest = ? AND expires_at > ? AND f.hidden = 0
      `).get(digest(token), now()) as { canvas_id: string, id: string } | undefined
      if (!grant || !policyAllows(grant.canvas_id)) throw unavailable()
      return { ...getFrame(database, grant.canvas_id, grant.id), canvas_id: grant.canvas_id }
    },
  }
}
