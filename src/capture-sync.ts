import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { createCanvases } from './canvases.js'
import { getMedia, setFrameMedia } from './frame-media.js'
import { frameSourceLimit } from './frame-streams.js'
import { changeFrame, getFrame, listFrames } from './frames.js'
import { staticFrameMarkup } from './frame-preview.js'
import { RequestError } from './http.js'
import { syncCapturedNavigation } from './prototypes.js'

const keyLifetime = 30 * 24 * 60 * 60_000
const rateWindow = 60_000
const requestLimit = 12
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

type Key = { id: string, canvas_id: string, page_id: string, account_id: string, label: string }
type Captured = { frame_id: string | null, revision: number, digest: string }

function invalid(message: string): never {
  throw new RequestError(422, 'INVALID_CAPTURE', message)
}

function denied(): never {
  throw new RequestError(401, 'CAPTURE_KEY_REQUIRED', 'Supply a current capture key for an active destination page.')
}

function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Submit capture objects.')
  return value as Record<string, unknown>
}

function selection(value: unknown, max: number, message: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\p{Cc}]/u.test(value)) return invalid(message)
  return value.trim()
}

function route(value: unknown) {
  const path = selection(value, 256, 'Supply a route path up to 256 characters.')
  if (!path.startsWith('/') || path.startsWith('//') || /[?#\\\s]/u.test(path)) {
    return invalid('Use route paths beginning with /, without a hostname, query or fragment.')
  }
  const canonical = new URL(path, 'https://route.invalid').pathname
  if (canonical.length > 256 || canonical.startsWith('//')) return invalid('Use a canonical route path within 256 characters.')
  return canonical
}

function dimension(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 1600) {
    return invalid('Supply whole viewport dimensions from 1 to 1600 pixels.')
  }
  return value
}

function uuid(value: unknown) {
  return typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value)
}

export function createCaptureSync(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>, now = Date.now) {
  function owner(account: string, id: string) {
    const canvas = canvases.getSummary(account, id)
    if (canvas.role !== 'owner' || !database.prepare('SELECT 1 FROM canvases WHERE id = ? AND owner_id = ?').get(id, account)) {
      throw new RequestError(403, 'CANVAS_OWNER_REQUIRED', 'Only the canvas owner can manage capture keys.')
    }
    return canvas
  }

  function list(account: string, canvas: string) {
    owner(account, canvas)
    return database.prepare(`SELECT id, label, page_id, expires_at FROM capture_keys
      WHERE canvas_id = ? AND expires_at > ? ORDER BY label, id`).all(canvas, now()) as
      { id: string, label: string, page_id: string, expires_at: number }[]
  }

  function manage(account: string, canvas: string, input: Record<string, unknown>) {
    owner(account, canvas)
    if (input.action === 'revoke' && typeof input.id === 'string') {
      database.prepare('DELETE FROM capture_keys WHERE canvas_id = ? AND id = ?').run(canvas, input.id)
      return null
    }
    if (input.action !== 'issue' || typeof input.page !== 'string') return invalid('Choose a destination page and an action.')
    const label = selection(input.label, 80, 'Enter a capture connection label up to 80 characters.')
    const page = database.prepare('SELECT id FROM pages WHERE canvas_id = ? AND id = ? AND archived = 0').get(canvas, input.page)
    if (!page) throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This destination page is unavailable.')
    const time = now(), id = randomUUID(), expiresAt = time + keyLifetime
    const token = 'dd_capture_' + randomBytes(32).toString('hex')
    database.prepare('DELETE FROM capture_keys WHERE canvas_id = ? AND expires_at <= ?').run(canvas, time)
    const added = database.prepare(`INSERT INTO capture_keys (id, canvas_id, page_id, account_id, label, digest, expires_at)
      SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM capture_keys WHERE canvas_id = ?) < 8`)
      .run(id, canvas, input.page, account, label, digest(token), expiresAt, canvas)
    if (!added.changes) throw new RequestError(429, 'CAPTURE_KEY_LIMIT', 'Revoke an existing capture key before issuing another.')
    return { id, label, page: input.page, token, expiresAt }
  }

  function authorize(authorization: string | undefined) {
    const token = /^Bearer (dd_capture_[a-f0-9]{64})$/i.exec(authorization ?? '')?.[1]
    if (!token) return denied()
    const key = database.prepare(`SELECT k.id, k.canvas_id, k.page_id, k.account_id, k.label FROM capture_keys k
      JOIN pages p ON p.canvas_id = k.canvas_id AND p.id = k.page_id JOIN canvases c ON c.id = k.canvas_id
      WHERE k.digest = ? AND k.expires_at > ? AND p.archived = 0 AND c.owner_id = k.account_id`)
      .get(digest(token), now()) as Key | undefined
    if (!key) return denied()
    return key
  }

  function admit(authorization: string | undefined) {
    const key = authorize(authorization)
    const time = now(), cutoff = time - rateWindow
    const admitted = database.prepare(`UPDATE capture_keys SET
      requests = CASE WHEN window_start <= ? THEN 1 ELSE requests + 1 END,
      window_start = CASE WHEN window_start <= ? THEN ? ELSE window_start END
      WHERE id = ? AND (window_start <= ? OR requests < ?)`)
      .run(cutoff, cutoff, time, key.id, cutoff, requestLimit)
    if (!admitted.changes) throw new RequestError(429, 'CAPTURE_RATE_LIMIT', 'Wait a minute before sending another capture.')
  }

  function sync(authorization: string | undefined, input: Record<string, unknown>) {
    if (!Array.isArray(input.screens) || !input.screens.length || input.screens.length > 4) return invalid('Send one to four screens.')
    const batch = new Set<string>()
    const screens = input.screens.map(value => {
      const fields = record(value)
      const path = route(fields.route)
      if (batch.has(path)) return invalid('Send each route once per capture.')
      batch.add(path)
      const { image } = fields
      if (image !== undefined && !uuid(image)) return invalid('Use a canvas image asset ID.')
      if (typeof fields.source !== 'string' || Buffer.byteLength(fields.source) > frameSourceLimit) return invalid('Keep screen HTML within 24 KiB.')
      const source = staticFrameMarkup(fields.source)
      if ((!source.trim() && !image) || Buffer.byteLength(source) > frameSourceLimit) return invalid('Provide supported static markup or an image asset.')
      return { route: path, title: selection(fields.title, 120, 'Enter a screen title up to 120 characters.'), source,
        width: dimension(fields.width), height: dimension(fields.height), image: typeof image === 'string' ? image : null }
    })
    if (input.links !== undefined && (!Array.isArray(input.links) || input.links.length > 20)) return invalid('Send at most 20 navigation links.')
    const links = Array.isArray(input.links) ? input.links.map(value => {
      const fields = record(value)
      return { from: route(fields.from), to: route(fields.to), label: selection(fields.label, 80, 'Enter a navigation label up to 80 characters.') }
    }) : undefined

    database.exec('BEGIN IMMEDIATE')
    try {
      const key = authorize(authorization)
      const canvas = owner(key.account_id, key.canvas_id)
      const match = database.prepare('SELECT frame_id, revision, digest FROM capture_screens WHERE page_id = ? AND route = ?')
      const existing = listFrames(database, canvas.id, key.page_id)
      const y = existing.reduce((bottom, frame) => Math.max(bottom, frame.y + frame.height + 24), 24)
      let x = 24
      const results = screens.map(screen => {
        const prior = match.get(key.page_id, screen.route) as Captured | undefined
        if (prior && prior.frame_id === null) return { route: screen.route, status: 'skipped', reason: 'FRAME_REMOVED' }
        if (prior?.frame_id && !database.prepare('SELECT 1 FROM frames WHERE id = ? AND page_id = ?').get(prior.frame_id, key.page_id)) {
          return { route: screen.route, status: 'skipped', reason: 'FRAME_MOVED' }
        }
        const frame = prior?.frame_id ? getFrame(database, canvas.id, prior.frame_id) : undefined
        if (frame && (frame.revision !== prior?.revision || frame.page_id !== key.page_id)) {
          return { route: screen.route, frame: frame.id, revision: frame.revision, status: 'skipped', reason: 'LOCAL_CHANGE' }
        }
        const signature = digest(JSON.stringify(screen))
        if (frame && prior?.digest === signature) {
          return { route: screen.route, frame: frame.id, revision: frame.revision, status: 'unchanged' }
        }
        if (screen.image && getMedia(database, canvas.id, screen.image).kind !== 'image') return invalid('Choose an image from this canvas.')
        if (!frame && y > 8192) return invalid('Choose a destination page with room for more screens.')
        let saved
        try {
          saved = changeFrame(database, canvas.id, key.account_id, true, { ...screen,
            ...(frame ? { action: 'edit', frame: frame.id, revision: frame.revision } : { action: 'create', page: key.page_id, x, y }),
          }).frame!
        } catch (failure) {
          if (frame && failure instanceof RequestError && ['FRAME_LOCKED', 'FRAME_STREAMING'].includes(failure.code)) {
            return { route: screen.route, frame: frame.id, revision: frame.revision, status: 'skipped', reason: failure.code }
          }
          throw failure
        }
        if (!frame) x += screen.width + 24
        if ((JSON.parse(saved.media_document).image ?? null) !== screen.image) {
          saved = setFrameMedia(database, canvas, key.account_id, { frame: saved.id, revision: saved.revision, image: screen.image })
        }
        database.prepare('UPDATE frame_versions SET agent_grant_id = ?, agent_label = ? WHERE frame_id = ? AND revision >= ?')
          .run(key.id, key.label, saved.id, frame ? frame.revision + 1 : 0)
        database.prepare(`INSERT INTO capture_screens (page_id, route, frame_id, revision, digest) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(page_id, route) DO UPDATE SET revision = excluded.revision, digest = excluded.digest`)
          .run(key.page_id, screen.route, saved.id, saved.revision, signature)
        return { route: screen.route, frame: saved.id, revision: saved.revision, status: frame ? 'updated' : 'created' }
      })

      let navigation
      if (links) {
        const desired = new Map<string, { frame: string, target: string, label: string }>()
        let unavailable = 0
        for (const link of links) {
          const from = match.get(key.page_id, link.from) as Captured | undefined
          const to = match.get(key.page_id, link.to) as Captured | undefined
          if (!from || !to) return invalid('Navigation must refer to previously captured routes on this page.')
          const visible = database.prepare('SELECT id FROM frames WHERE id = ? AND page_id = ? AND hidden = 0')
          if (!visible.get(from.frame_id, key.page_id) || !visible.get(to.frame_id, key.page_id)) {
            unavailable++
            continue
          }
          desired.set(JSON.stringify([link.from, link.to, link.label]), { frame: from.frame_id!, target: to.frame_id!, label: link.label })
        }
        navigation = { ...syncCapturedNavigation(database, canvas.id, key.page_id, desired), unavailable }
      }
      if (navigation?.changed || results.some(item => item.status === 'created' || item.status === 'updated')) {
        database.prepare('UPDATE canvases SET updated_at = ? WHERE id = ?').run(now(), canvas.id)
      }
      database.exec('COMMIT')
      return { canvas: canvas.id, page: key.page_id, screens: results, ...(navigation ? { navigation } : {}) }
    } catch (failure) {
      database.exec('ROLLBACK')
      throw failure
    }
  }

  return { list, manage, admit, sync }
}
