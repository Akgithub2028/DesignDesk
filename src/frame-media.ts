import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { crc32 } from 'node:zlib'
import type { Canvas } from './canvases.js'
import { getFrame } from './frames.js'
import { recordFrameVersion } from './frame-history.js'
import { requireIdleFrame } from './frame-streams.js'
import { RequestError } from './http.js'
import { normalizeVector } from './vector-media.js'

const KiB = 1024
const MiB = KiB * KiB
export const mediaUploadLimit = 5 * MiB
export const fontUploadLimit = 512 * KiB
const ticketLifetime = 5 * 60_000
type Attachment = { font: string | null, image: string | null, x: number, y: number, w: number, h: number }
type Kind = 'font' | 'image'
type MediaType = 'image/png' | 'image/svg+xml' | 'font/woff2'
export const mediaExtension = { 'image/png': 'png', 'image/svg+xml': 'svg', 'font/woff2': 'woff2' } as const
type Asset = { id: string, name: string, kind: Kind, width: number, height: number, mime: MediaType, bytes: Uint8Array, description: string | null }
type Ticket = { id: string, account: string, now: number }

function invalid(message: string) {
  return new RequestError(422, 'INVALID_CANVAS_MEDIA', message)
}

function requireEdit(canvas: Canvas) {
  if (canvas.role !== 'edit' && canvas.role !== 'owner') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot manage canvas media.')
}

export function listMedia(database: DatabaseSync, canvas: string) {
  return database.prepare(`SELECT m.id, m.name, m.kind, m.width, m.height, m.mime, length(o.bytes) AS size
    FROM canvas_media m JOIN media_objects o ON o.id = m.object_id WHERE m.canvas_id = ? ORDER BY m.name`)
    .all(canvas) as { id: string, name: string, kind: Kind, width: number, height: number, mime: MediaType, size: number }[]
}

const readMedia = `SELECT m.id, m.name, m.kind, m.width, m.height, m.mime, o.bytes, d.description
  FROM canvas_media m JOIN media_objects o ON o.id = m.object_id LEFT JOIN canvas_image_descriptions d ON d.asset_id = m.id
  WHERE m.canvas_id = ? AND m.id = ?`

export function getMedia(database: DatabaseSync, canvas: string, id: string) {
  const asset = database.prepare(readMedia).get(canvas, id) as Asset | undefined
  if (!asset) throw new RequestError(404, 'MEDIA_NOT_FOUND', 'This asset is unavailable.')
  return asset
}

export function issueMediaTicket(database: DatabaseSync, canvas: Canvas, account: string, kind: unknown, size: unknown, now: number) {
  requireEdit(canvas)
  if ((kind !== 'font' && kind !== 'image') || typeof size !== 'number' || !Number.isSafeInteger(size) ||
      size < 1 || size > (kind === 'font' ? fontUploadLimit : mediaUploadLimit)) {
    throw invalid('Choose an allowed media type and declare its file size in bytes.')
  }
  database.exec('BEGIN IMMEDIATE')
  try {
    database.prepare('DELETE FROM canvas_media_tickets WHERE expires_at <= ?').run(now)
    const open = database.prepare('SELECT count(*) AS total FROM canvas_media_tickets WHERE account_id = ?').get(account)
    if (Number(open?.total) >= 8) throw new RequestError(429, 'MEDIA_TICKET_LIMIT', 'Finish an upload or wait for an open ticket to expire.')
    const ticket = randomUUID()
    const expiresAt = now + ticketLifetime
    database.prepare('INSERT INTO canvas_media_tickets VALUES (?, ?, ?, ?, ?, ?)').run(ticket, canvas.id, account, kind, size, expiresAt)
    database.exec('COMMIT')
    return { ticket, expiresAt }
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

function consumeTicket(database: DatabaseSync, canvas: string, ticket: Ticket, kind: Kind, size: number) {
  const stored = database.prepare(`
    SELECT kind, size FROM canvas_media_tickets WHERE id = ? AND canvas_id = ? AND account_id = ? AND expires_at > ?
  `).get(ticket.id, canvas, ticket.account, ticket.now)
  if (!stored) throw new RequestError(409, 'MEDIA_TICKET_UNAVAILABLE', 'This upload ticket is expired, used, or unavailable. Request a new ticket.')
  if (stored.kind !== kind || stored.size !== size) {
    throw new RequestError(422, 'MEDIA_TICKET_MISMATCH', 'The media type or file size differs from the upload ticket.')
  }
  database.prepare('DELETE FROM canvas_media_tickets WHERE id = ?').run(ticket.id)
}

type Upload = { kind: unknown, name: unknown, type: string, bytes: Buffer }

export function validateMediaUpload(fields: Upload): { kind: Kind, name: string, mime: MediaType, width: number, height: number, bytes: Buffer } {
  const { kind } = fields
  let bytes = fields.bytes
  let mime: MediaType
  const name = typeof fields.name === 'string' ? fields.name.trim() : ''
  if (!name || name.length > 80) throw invalid('Enter an asset name up to 80 characters.')
  let width = 0, height = 0
  if (kind === 'font') {
    if (bytes.length < 49 || bytes.length > fontUploadLimit || bytes.toString('ascii', 0, 4) !== 'wOF2' ||
        bytes.readUInt32BE(8) !== bytes.length || bytes.readUInt16BE(12) === 0 || bytes.readUInt32BE(16) > 2 * MiB) {
      throw invalid('Choose a valid WOFF2 font under 512 KiB.')
    }
    mime = 'font/woff2'
    if (!['font/woff2', 'application/octet-stream', ''].includes(fields.type)) throw invalid('Choose a WOFF2 file.')
  } else if (kind === 'image' && fields.type === 'image/svg+xml') {
    mime = 'image/svg+xml'
    const vector = normalizeVector(bytes)
    bytes = vector.bytes
    width = vector.width
    height = vector.height
  } else if (kind === 'image') {
    mime = 'image/png'
    if (bytes.length < 45 || bytes.length > mediaUploadLimit || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
        bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
        bytes.toString('ascii', bytes.length - 8, bytes.length - 4) !== 'IEND' || !['image/png', 'application/octet-stream', ''].includes(fields.type)) {
      throw invalid('Choose a valid PNG image under 5 MiB.')
    }
    width = bytes.readUInt32BE(16)
    height = bytes.readUInt32BE(20)
    if (width < 1 || height < 1 || width > 4096 || height > 4096) throw invalid('Choose an image at most 4096 pixels on either side.')
    let imageData = false
    let imageEnd = false
    for (let offset = 8; offset <= bytes.length - 12;) {
      const length = bytes.readUInt32BE(offset)
      const type = bytes.toString('ascii', offset + 4, offset + 8)
      if (length > bytes.length - offset - 12) throw invalid('The PNG contains an incomplete chunk.')
      const checksumOffset = offset + length + 8
      if (crc32(bytes.subarray(offset + 4, checksumOffset)) !== bytes.readUInt32BE(checksumOffset)) {
        throw invalid('The PNG contains a corrupted chunk.')
      }
      if (type === 'IDAT' && length) imageData = true
      if (type === 'IEND') {
        if (length !== 0 || offset + 12 !== bytes.length) throw invalid('The PNG has invalid trailing data.')
        imageEnd = true
      }
      offset += length + 12
    }
    if (!imageData || !imageEnd) throw invalid('The PNG has incomplete image data.')
  } else {
    throw invalid('Choose a WOFF2 font or PNG image.')
  }
  return { kind, name, mime, width, height, bytes }
}

export function saveMedia(database: DatabaseSync, canvas: Canvas, fields: Upload, ticket?: Ticket) {
  requireEdit(canvas)
  const { kind, name, mime, width, height, bytes } = validateMediaUpload(fields)
  database.exec('SAVEPOINT save_media')
  try {
    if (ticket) consumeTicket(database, canvas.id, ticket, kind, fields.bytes.length)
    const hash = createHash('sha256').update(bytes).digest('hex')
    const existing = database.prepare('SELECT id FROM canvas_media WHERE canvas_id = ? AND kind = ? AND checksum = ?')
      .get(canvas.id, kind, hash)
    if (existing) {
      database.exec('RELEASE save_media')
      return String(existing.id)
    }
    const media = listMedia(database, canvas.id)
    if (media.some(item => item.kind === kind && item.name.toLowerCase() === name.toLowerCase())) throw invalid('Choose a unique asset name.')
    if (kind === 'font' && media.filter(item => item.kind === 'font').length >= 2) throw invalid('Free canvases support two uploaded font families.')
    if (media.length >= 24 || media.reduce((total, item) => total + item.size, 0) + bytes.length > 16 * MiB) {
      throw invalid('This canvas has reached its 24-asset or 16 MiB limit.')
    }
    const id = randomUUID()
    database.prepare('INSERT INTO media_objects (id, bytes) VALUES (?, ?)').run(id, bytes)
    database.prepare(`INSERT INTO canvas_media (id, canvas_id, name, kind, width, height, object_id, checksum, mime)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, canvas.id, name, kind, width, height, id, hash, mime)
    database.exec('RELEASE save_media')
    return id
  } catch (error) {
    database.exec('ROLLBACK TO save_media; RELEASE save_media')
    throw error
  }
}

export function readMediaAttachment(fields: Record<string, unknown>, font: string | null, image: string | null) {
  const crop = (value: unknown, fallback: number) => {
    const n = value === '' || value === undefined ? fallback :
      typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN
    if (!Number.isFinite(n) || n < 0 || n > 100) throw invalid('Choose crop values between 0 and 100 percent.')
    return n / 100
  }
  const media: Attachment = { font, image,
    x: crop(fields.x, 0), y: crop(fields.y, 0), w: crop(fields.w, 100), h: crop(fields.h, 100) }
  if (media.image && (media.w < 0.01 || media.h < 0.01 || media.x + media.w > 1.00001 || media.y + media.h > 1.00001)) {
    throw invalid('Keep the crop within the image, with positive width and height.')
  }
  if (!media.image) Object.assign(media, { x: 0, y: 0, w: 1, h: 1 })
  return media
}

export function setFrameMedia(database: DatabaseSync, canvas: Canvas, actor: string, fields: Record<string, unknown>) {
  requireEdit(canvas)
  if (typeof fields.frame !== 'string') throw invalid('Choose a frame.')
  const frame = getFrame(database, canvas.id, fields.frame)
  if (fields.revision !== frame.revision && fields.revision !== String(frame.revision)) {
    throw new RequestError(409, 'STALE_FRAME', 'The frame changed. Reload before applying media.')
  }
  requireIdleFrame(database, frame.id)
  if (frame.locked) throw new RequestError(409, 'FRAME_LOCKED', 'This frame is locked.')
  const select = (field: unknown, kind: Kind) => {
    if (!field) return null
    if (typeof field !== 'string' || !database.prepare('SELECT 1 FROM canvas_media WHERE canvas_id = ? AND id = ? AND kind = ?').get(canvas.id, field, kind)) {
      throw invalid('Choose a media file from this canvas.')
    }
    return field
  }
  const media = readMediaAttachment(fields, select(fields.font, 'font'), select(fields.image, 'image'))
  const encoded = JSON.stringify(media)
  database.exec('SAVEPOINT apply_media')
  try {
    database.prepare(`
      UPDATE frames SET media_document = ?, revision = revision + 1,
        approval = CASE WHEN approval = 'approved' THEN 'needs-review' ELSE approval END
      WHERE id = ?
    `).run(encoded, frame.id)
    recordFrameVersion(database, frame.id, actor, 'media')
    database.exec('RELEASE apply_media')
  } catch (error) {
    database.exec('ROLLBACK TO apply_media; RELEASE apply_media')
    throw error
  }
  return getFrame(database, canvas.id, frame.id)
}

export function removeMedia(database: DatabaseSync, canvas: Canvas, id: unknown) {
  requireEdit(canvas)
  if (typeof id !== 'string') throw invalid('Choose media to delete.')
  if (database.prepare(`
    SELECT 1 FROM frame_versions v JOIN frames f ON f.id = v.frame_id
    WHERE f.canvas_id = ? AND (json_extract(v.media_document, '$.font') = ? OR json_extract(v.media_document, '$.image') = ?)
    LIMIT 1
  `).get(canvas.id, id, id)) throw new RequestError(409, 'MEDIA_IN_USE', 'This media is used by a saved frame revision.')
  if (database.prepare(`
    SELECT 1 FROM design_tasks AS task, json_each(task.attachments) AS image
    WHERE task.canvas_id = ? AND task.state IN ('queued', 'running') AND image.value = ? LIMIT 1
  `).get(canvas.id, id)) throw new RequestError(409, 'MEDIA_IN_USE', 'This image is attached to an active design task.')
  database.prepare('DELETE FROM canvas_media WHERE canvas_id = ? AND id = ?').run(canvas.id, id)
}

export type PreviewMedia = { head: string, image: string }
export function renderMedia(database: DatabaseSync, canvas: string, document: string): PreviewMedia | undefined {
  const media = JSON.parse(document) as Attachment
  const load = (id: string | null, kind: Kind) => id ? database.prepare(
    readMedia + ' AND m.kind = ?',
  ).get(canvas, id, kind) as Asset | undefined : undefined
  const font = load(media.font, 'font')
  const image = load(media.image, 'image')
  if (!font && !image) return undefined
  const head = font ? '<style>@font-face{font-family:DesignDeskCustom;src:url(data:font/woff2;base64,' +
    Buffer.from(font.bytes).toString('base64') + ") format('woff2');font-display:swap}body,svg text{font-family:DesignDeskCustom,system-ui,sans-serif}</style>" : ''
  const data = image ? Buffer.from(image.bytes).toString('base64') : ''
  return { head, image: image ? `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true"
    style="position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none"
    viewBox="${media.x * image.width} ${media.y * image.height} ${media.w * image.width} ${media.h * image.height}" preserveAspectRatio="xMidYMid slice">
    <image href="data:${image.mime};base64,${data}" width="${image.width}" height="${image.height}"/></svg>` : '' }
}


export function copyMedia(database: DatabaseSync, source: string, destination: string, frames: Map<string, string>) {
  const assets = new Map<string, string>()
  for (const record of database.prepare('SELECT id FROM canvas_media WHERE canvas_id = ?').all(source)) {
    const id = randomUUID()
    const original = String(record.id)
    database.prepare(`
      INSERT INTO canvas_media (id, canvas_id, name, kind, width, height, object_id, checksum, mime)
      SELECT ?, ?, name, kind, width, height, object_id, checksum, mime FROM canvas_media WHERE canvas_id = ? AND id = ?
    `).run(id, destination, source, original)
    assets.set(original, id)
  }
  if (!assets.size) return
  for (const [original, copied] of frames) {
    const record = database.prepare('SELECT media_document FROM frames WHERE canvas_id = ? AND id = ?').get(source, original)
    if (!record) continue
    const media = JSON.parse(String(record.media_document)) as Attachment
    if (!media.font && !media.image) continue
    const data = JSON.stringify({ ...media, font: media.font ? assets.get(media.font) ?? null : null,
      image: media.image ? assets.get(media.image) ?? null : null })
    database.prepare('UPDATE frames SET media_document = ? WHERE canvas_id = ? AND id = ?').run(data, destination, copied)
    database.prepare('UPDATE frame_versions SET media_document = ? WHERE frame_id = ? AND revision = 0').run(data, copied)
  }
}
