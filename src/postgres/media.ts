import { createHash, randomUUID } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import { fontUploadLimit, mediaUploadLimit, validateMediaUpload } from '../frame-media.js'
import { RequestError } from '../http.js'
import { getCanvas, lockCanvasForEdit } from './canvases.js'
import { isEditorId } from './editor-ids.js'

type Asset = { id: string, name: string, kind: string, width: number, height: number, mime: 'image/png' | 'image/svg+xml' | 'font/woff2' }

export async function reserveMediaStorage(sql: TransactionSql, bytes: number) {
  await sql`SELECT pg_advisory_xact_lock(1482534691, 8502)`
  const [quota] = await sql<{ full: boolean }[]>`SELECT coalesce(sum(octet_length(bytes)), 0) + ${bytes} > 134217728 AS full
    FROM designdesk.canvas_media`
  if (quota?.full) throw new RequestError(409, 'MEDIA_STORAGE_LIMIT', 'The instance has reached its media storage limit.')
}

export function createPostgresMedia(pool: Sql) {
  return {
    read(actor: string, canvas: string) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        await getCanvas(sql, actor, canvas)
        const rows = await sql<(Asset & { size: number })[]>`SELECT id, name, kind, width, height, mime, octet_length(bytes) AS size
          FROM designdesk.canvas_media WHERE canvas_id = ${canvas} ORDER BY name, id`
        return { media: [...rows] }
      })
    },
    download(actor: string, canvas: string, id: string) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        await getCanvas(sql, actor, canvas)
        const [asset] = await sql<(Asset & { bytes: Buffer })[]>`SELECT id, mime, bytes
          FROM designdesk.canvas_media WHERE canvas_id = ${canvas} AND id = ${id}`
        if (!asset) throw new RequestError(404, 'MEDIA_NOT_FOUND', 'This asset is unavailable.')
        return asset
      })
    },
    issueTicket(actor: string, canvas: string, fields: Record<string, unknown>) {
      const { kind, size } = fields
      if ((kind !== 'font' && kind !== 'image') || typeof size !== 'number' || !Number.isSafeInteger(size) ||
          size < 1 || size > (kind === 'font' ? fontUploadLimit : mediaUploadLimit)) {
        throw new RequestError(422, 'INVALID_CANVAS_MEDIA', 'Choose an allowed media type and declare its file size in bytes.')
      }
      return pool.begin(async sql => {
        await lockCanvasForEdit(sql, actor, canvas)
        await sql`SELECT pg_advisory_xact_lock(hashtextextended(${actor}, 8502))`
        const now = Date.now()
        await sql`DELETE FROM designdesk.canvas_media_tickets WHERE account_id = ${actor} AND expires_at <= ${now}`
        const [row] = await sql<{ full: boolean }[]>`SELECT count(*) >= 8 AS full
          FROM designdesk.canvas_media_tickets WHERE account_id = ${actor}`
        if (row?.full) throw new RequestError(429, 'MEDIA_TICKET_LIMIT', 'Finish an upload or wait for an open ticket to expire.')
        const ticket = randomUUID()
        const expiresAt = now + 5 * 60_000
        await sql`INSERT INTO designdesk.canvas_media_tickets VALUES (${ticket}, ${canvas}, ${actor}, ${kind}, ${size}, ${expiresAt})`
        return { ticket, expiresAt }
      })
    },
    upload(actor: string, canvas: string, form: FormData) {
      const file = form.get('file')
      const ticket = form.get('ticket')
      if (!(file instanceof File) || form.getAll('file').length !== 1 || !isEditorId(ticket) || form.getAll('ticket').length !== 1) {
        throw new RequestError(422, 'INVALID_UPLOAD', 'Choose one file and include its upload ticket.')
      }
      return pool.begin(async sql => {
        await lockCanvasForEdit(sql, actor, canvas)
        const [issued] = await sql<{ kind: string, size: number }[]>`DELETE FROM designdesk.canvas_media_tickets
          WHERE id = ${ticket} AND canvas_id = ${canvas} AND account_id = ${actor} AND expires_at > ${Date.now()}
          RETURNING kind, size`
        if (!issued) throw new RequestError(409, 'MEDIA_TICKET_UNAVAILABLE', 'Request a new upload ticket.')
        const kind = form.get('kind')
        if (file.size !== issued.size || kind !== issued.kind) {
          throw new RequestError(422, 'MEDIA_TICKET_MISMATCH', 'The media type or file size differs from the upload ticket.')
        }
        const asset = validateMediaUpload({ kind, name: form.get('name'), type: file.type, bytes: Buffer.from(await file.arrayBuffer()) })
        const checksum = createHash('sha256').update(asset.bytes).digest('hex')
        const [existing] = await sql<{ id: string }[]>`SELECT id FROM designdesk.canvas_media
          WHERE canvas_id = ${canvas} AND kind = ${asset.kind} AND checksum = ${checksum}`
        if (existing) return { id: existing.id }
        const [quota] = await sql<{ duplicate: boolean, full: boolean, font_full: boolean }[]>`
          SELECT coalesce(bool_or(kind = ${asset.kind} AND lower(name) = lower(${asset.name})), false) AS duplicate,
            count(*) >= 24 OR coalesce(sum(octet_length(bytes)), 0) + ${asset.bytes.length} > 16777216 AS full,
            count(*) FILTER (WHERE kind = 'font') >= 2 AS font_full
          FROM designdesk.canvas_media WHERE canvas_id = ${canvas}`
        if (quota?.duplicate) throw new RequestError(422, 'INVALID_CANVAS_MEDIA', 'Choose a unique asset name.')
        if (quota?.full || (asset.kind === 'font' && quota?.font_full)) {
          throw new RequestError(409, 'MEDIA_LIMIT', 'This canvas has reached its upload limit.')
        }
        await reserveMediaStorage(sql, asset.bytes.length)
        const id = randomUUID()
        await sql`INSERT INTO designdesk.canvas_media (id, canvas_id, name, kind, mime, width, height, bytes, checksum)
          VALUES (${id}, ${canvas}, ${asset.name}, ${asset.kind}, ${asset.mime}, ${asset.width}, ${asset.height}, ${asset.bytes}, ${checksum})`
        return { id }
      })
    },
    remove(actor: string, canvas: string, id: unknown) {
      if (!isEditorId(id)) throw new RequestError(422, 'INVALID_CANVAS_MEDIA', 'Choose media to delete.')
      return pool.begin(async sql => {
        await lockCanvasForEdit(sql, actor, canvas)
        if ((await sql`SELECT 1 FROM designdesk.frames f WHERE f.canvas_id = ${canvas}
          AND (f.media_document->>'font' = ${id} OR f.media_document->>'image' = ${id} OR EXISTS (
            SELECT 1 FROM designdesk.frame_versions v WHERE v.frame_id = f.id
              AND ((v.snapshot->>'media_document')::jsonb->>'font' = ${id} OR (v.snapshot->>'media_document')::jsonb->>'image' = ${id})
          )) LIMIT 1`).length) {
          throw new RequestError(409, 'MEDIA_IN_USE', 'This media is used by a saved frame revision.')
        }
        const deleted = await sql`DELETE FROM designdesk.canvas_media WHERE canvas_id = ${canvas} AND id = ${id} RETURNING id`
        if (!deleted.length) throw new RequestError(404, 'MEDIA_NOT_FOUND', 'This asset is unavailable.')
        return { ok: true }
      })
    },
  }
}
