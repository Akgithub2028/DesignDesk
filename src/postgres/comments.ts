import type { Sql, TransactionSql } from 'postgres'
import type { Canvas } from '../canvases.js'
import type { CanvasComment } from '../comments.js'
import { canComment, mayResolve, threadId } from '../comments.js'
import { RequestError } from '../http.js'
import { frameLayers, layerSelectionBounds, locateLayer } from '../layers.js'
import { getCanvas, lockCanvas } from './canvases.js'
import type { createPostgresNotifications } from './notifications.js'
import { isEditorId } from './editor-ids.js'
import { lockSharedCanvas } from './sharing.js'

type Target = { page: string | null, frame: string | null, layer: string | null, x: number | null, y: number | null }
type AnchorRow = { live_page: string | null, layers: string | null, frame_hidden: boolean | null, frame_x: number | null, frame_y: number | null }
type Entry = { id: number, body: string, author: string, mention: string | null, createdAt: number }
type Row = Omit<Entry, 'createdAt'> & Target & AnchorRow & {
  created_at: string, author_id: string | null, parent_id: number | null, resolved: boolean,
}
type Discussion = { canvas: string } | { token: string }

function anchor(canvas: Canvas, target: Target, row: AnchorRow) {
  if (!row.live_page || (target.frame && row.frame_hidden === null)) return undefined
  const editor = canvas.role === 'owner' || canvas.role === 'edit'
  if (row.frame_hidden && !editor) return undefined
  const query = new URLSearchParams({ page: row.live_page })
  if (target.frame) query.set('frame', target.frame)
  let x = row.frame_x ?? target.x ?? 20
  let y = row.frame_y ?? target.y ?? 20
  if (target.layer) {
    const layers = frameLayers(row.layers ?? '[]')
    const location = locateLayer(layers, target.layer)
    if (!location || !editor && (location.layer.hidden || location.ancestors.some(parent => parent.hidden))) return undefined
    const [left, top] = layerSelectionBounds(layers)[target.layer] ?? [0, 0]
    x = (row.frame_x ?? 0) + left
    y = (row.frame_y ?? 0) + top
    query.set('element', target.layer)
  }
  return { href: '?' + query, pin: { page: row.live_page, x, y } }
}

function pin(value: unknown) {
  if (value === undefined || value === '') return null
  const position = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  if (!Number.isFinite(position) || Math.abs(position) > 16_384) {
    throw new RequestError(422, 'INVALID_COMMENT_PIN', 'Choose a position within the canvas limits.')
  }
  return position
}

function targetId(value: unknown) {
  if (value === undefined || value === '') return null
  if (!isEditorId(value)) throw new RequestError(422, 'ANCHOR_UNAVAILABLE', 'Choose a visible design target on this canvas.')
  return value
}

function publicEntry(row: Row): Entry {
  return { id: row.id, body: row.body, author: row.author, mention: row.mention, createdAt: Number(row.created_at) }
}

async function readThreadList(sql: TransactionSql, canvas: Canvas, actor: string) {
  const rows = await sql<Row[]>`
    WITH roots AS (
      SELECT id FROM designdesk.canvas_comments WHERE canvas_id = ${canvas.id} AND parent_id IS NULL ORDER BY id DESC LIMIT 100
    )
    SELECT c.id, c.body, coalesce(a.name, 'Deleted account') AS author, m.name AS mention, c.author_id, c.parent_id,
      c.created_at, c.resolved, c.page_id AS page, c.frame_id AS frame, c.layer_id AS layer, c.anchor_x AS x, c.anchor_y AS y,
      p.id AS live_page, coalesce(f.layer_document, p.layer_document)::text AS layers,
      f.hidden AS frame_hidden, f.x AS frame_x, f.y AS frame_y
    FROM designdesk.canvas_comments c
    LEFT JOIN designdesk.accounts a ON a.id = c.author_id
    LEFT JOIN designdesk.accounts m ON m.id = c.mention_id
    LEFT JOIN designdesk.frames f ON f.canvas_id = c.canvas_id AND f.id = c.frame_id AND NOT f.archived
    LEFT JOIN designdesk.pages p ON p.canvas_id = c.canvas_id AND p.id = coalesce(f.page_id, c.page_id) AND NOT p.archived
    WHERE c.canvas_id = ${canvas.id} AND (c.id IN (SELECT id FROM roots) OR c.parent_id IN (SELECT id FROM roots))
    ORDER BY c.id DESC`
  const grouped = new Map<number, Entry[]>()
  for (const row of rows) {
    if (row.parent_id === null) continue
    const replies = grouped.get(row.parent_id) ?? []
    replies.push(publicEntry(row))
    grouped.set(row.parent_id, replies)
  }
  return rows.filter(row => row.parent_id === null).map((row): CanvasComment => {
    const location = anchor(canvas, row, row)
    return { ...publicEntry(row), resolved: row.resolved, replies: grouped.get(row.id)?.reverse() ?? [],
      canResolve: mayResolve(canvas.role, actor, row.author_id), anchor: location?.href, pin: location?.pin,
      anchorMissing: Boolean((row.page || row.frame) && !location) }
  })
}

async function mention(sql: TransactionSql, canvas: string, email: unknown) {
  if (!email) return null
  if (typeof email === 'string' && email.length <= 254) {
    const [account] = await sql<{ id: string }[]>`SELECT id FROM designdesk.accounts WHERE email = ${email.trim().toLowerCase()}`
    if (account) {
      try {
        await getCanvas(sql, account.id, canvas)
        return account.id
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 404) throw error
      }
    }
  }
  throw new RequestError(422, 'MENTION_UNAVAILABLE', 'That collaborator cannot be mentioned here.')
}

async function insertComment(sql: TransactionSql, canvas: Canvas, actor: string,
  parent: number | null, fields: Record<string, unknown>) {
  const body = typeof fields.body === 'string' ? fields.body.trim() : ''
  if (!body || body.length > 2000) throw new RequestError(422, 'INVALID_COMMENT', 'Enter a comment of 1–2,000 characters.')
  const root = parent === null
  const target = { page: root ? targetId(fields.page) : null, frame: root ? targetId(fields.frame) : null,
    layer: root ? targetId(fields.layer) : null, x: root ? pin(fields.x) : null, y: root ? pin(fields.y) : null }
  if ((target.x === null) !== (target.y === null) || (target.x !== null && (!target.page || target.frame || target.layer))) {
    throw new RequestError(422, 'INVALID_COMMENT_PIN', 'Choose both coordinates on a page without a frame or layer anchor.')
  }
  if (target.page || target.frame || target.layer) {
    const [row] = await sql<AnchorRow[]>`
      SELECT p.id AS live_page, coalesce(f.layer_document, p.layer_document)::text AS layers,
        f.hidden AS frame_hidden, f.x AS frame_x, f.y AS frame_y
      FROM designdesk.canvases c
      LEFT JOIN designdesk.frames f ON f.canvas_id = c.id AND f.id = ${target.frame} AND NOT f.archived
      LEFT JOIN designdesk.pages p ON p.canvas_id = c.id AND p.id = coalesce(f.page_id, ${target.page}::uuid) AND NOT p.archived
      WHERE c.id = ${canvas.id}`
    if (!row || !anchor(canvas, target, row)) {
      throw new RequestError(422, 'ANCHOR_UNAVAILABLE', 'Choose a visible design target on this canvas.')
    }
  }
  const [limit] = await sql<{ full: boolean }[]>`SELECT count(*) >= ${root ? 100 : 30} AS full
    FROM designdesk.canvas_comments WHERE canvas_id = ${canvas.id} AND parent_id IS NOT DISTINCT FROM ${parent}::integer`
  if (limit?.full) throw new RequestError(409, 'THREAD_CAPACITY', 'This discussion has reached its limit.')
  const [inserted] = await sql<{ id: number }[]>`
    INSERT INTO designdesk.canvas_comments (canvas_id, author_id, body, parent_id, page_id, frame_id, layer_id, mention_id,
      created_at, anchor_x, anchor_y)
    VALUES (${canvas.id}, ${actor}, ${body}, ${parent}, ${target.page}, ${target.frame}, ${target.layer},
      ${await mention(sql, canvas.id, fields.mention)}, ${Date.now()}, ${target.x}, ${target.y}) RETURNING id`
  return inserted!.id
}

export function createPostgresComments(pool: Sql, notifications: ReturnType<typeof createPostgresNotifications>) {
  return {
    list(actor: string, target: Discussion) {
      return pool.begin(async sql => {
        const canvas = 'token' in target ? await lockSharedCanvas(sql, target.token, actor) : await lockCanvas(sql, actor, target.canvas)
        await notifications.seen(sql, actor, canvas.id)
        return readThreadList(sql, canvas, actor)
      })
    },
    change(actor: string, target: Discussion, fields: Record<string, unknown>) {
      return pool.begin(async sql => {
        const canvas = 'token' in target ? await lockSharedCanvas(sql, target.token, actor) : await lockCanvas(sql, actor, target.canvas)
        if (!canComment(canvas.role)) throw new RequestError(403, 'CANVAS_COMMENT_REQUIRED', 'Your canvas role cannot post comments.')
        const action = fields.action ?? 'add'
        if (action !== 'add' && action !== 'reply' && action !== 'resolve' && action !== 'reopen') {
          throw new RequestError(422, 'INVALID_THREAD_ACTION', 'Choose a thread action.')
        }
        const parent = action === 'add' ? null : threadId(fields.thread)
        const [root] = parent === null ? [] : await sql<{ author_id: string, resolved: boolean }[]>`
          SELECT author_id, resolved FROM designdesk.canvas_comments WHERE canvas_id = ${canvas.id} AND id = ${parent} AND parent_id IS NULL`
        if (parent !== null && !root) throw new RequestError(404, 'THREAD_UNAVAILABLE', 'This thread is unavailable.')
        let id: number
        if (action === 'resolve' || action === 'reopen') {
          if (!mayResolve(canvas.role, actor, root?.author_id)) throw new RequestError(403, 'THREAD_MANAGE_REQUIRED', 'You cannot change this thread status.')
          id = parent!
          await sql`UPDATE designdesk.canvas_comments SET resolved = ${action === 'resolve'} WHERE canvas_id = ${canvas.id} AND id = ${id}`
        } else {
          if (root?.resolved) throw new RequestError(409, 'THREAD_RESOLVED', 'Reopen this thread before replying.')
          id = await insertComment(sql, canvas, actor, parent, fields)
          await notifications.enqueue(sql, canvas.id, actor, id)
        }
        await sql`UPDATE designdesk.canvases SET comments_revision = comments_revision + 1 WHERE id = ${canvas.id}`
        return { id, root: parent ?? id }
      })
    },
  }
}
