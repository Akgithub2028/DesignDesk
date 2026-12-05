import type { DatabaseSync } from 'node:sqlite'
import type { Canvas } from './canvases.js'
import { RequestError } from './http.js'
import { frameLayers, layerSelectionBounds, locateLayer } from './layers.js'

type CommentEntry = { id: number, body: string, author: string, mention: string | null, createdAt: number }
export type CanvasComment = CommentEntry & {
  replies: CommentEntry[], resolved: boolean, canResolve: boolean, anchor?: string, anchorMissing: boolean, pin?: { page: string, x: number, y: number },
}
type Row = CommentEntry & {
  authorId: string | null, parent: number | null, page: string | null, frame: string | null, layer: string | null, resolved: number, x: number | null, y: number | null,
}

export const canComment = (role: Canvas['role']) => role === 'owner' || role === 'edit' || role === 'comment'

export function mayResolve(role: Canvas['role'], viewer: string, author: unknown) {
  return role === 'owner' || role === 'edit' || role === 'comment' && author === viewer
}

export function threadId(value: unknown) {
  const id = typeof value === 'string' && /^\d+$/.test(value) || typeof value === 'number' ? Number(value) : NaN
  if (!Number.isSafeInteger(id) || id < 1) throw new RequestError(422, 'INVALID_THREAD', 'Choose a comment thread.')
  return id
}

export function taskComment(database: DatabaseSync, canvas: Canvas, value: unknown) {
  if (canvas.role !== 'owner' && canvas.role !== 'edit') {
    throw new RequestError(403, 'TASK_EDIT_REQUIRED', 'Only a canvas editor can start a design task from a comment.')
  }
  const comment = database.prepare(`
    SELECT message.id, message.body, thread.id AS thread, frame.id AS frame, page.id AS page
    FROM canvas_comments message
    JOIN canvas_comments thread ON thread.id = coalesce(message.parent_id, message.id) AND thread.canvas_id = message.canvas_id
    LEFT JOIN frames frame ON frame.id = thread.frame_id AND frame.canvas_id = thread.canvas_id
    LEFT JOIN pages page ON page.id = coalesce(frame.page_id, thread.page_id) AND page.canvas_id = thread.canvas_id AND page.archived = 0
    WHERE message.id = ? AND message.canvas_id = ?
  `).get(threadId(value), canvas.id) as { id: number, body: string, thread: number, frame: string | null, page: string | null } | undefined
  if (!comment) throw new RequestError(404, 'THREAD_UNAVAILABLE', 'This comment is unavailable.')
  return { ...comment, frame: comment.page ? comment.frame : null }
}

export function createComments(database: DatabaseSync, canReadCanvas: (actor: string, canvas: string) => boolean,
  enqueue?: (canvas: string, actor: string, comment: number) => void) {
  function anchor(canvas: Canvas, target: { page: unknown, frame: unknown, layer: unknown, x?: number | null, y?: number | null }) {
    const query = new URLSearchParams()
    let page = typeof target.page === 'string' ? target.page : ''
    let document: unknown
    let x = target.x ?? 20
    let y = target.y ?? 20
    if (target.frame) {
      if (typeof target.frame !== 'string') return
      const frame = database.prepare('SELECT page_id, hidden, layer_document, x, y FROM frames WHERE canvas_id = ? AND id = ?')
        .get(canvas.id, target.frame)
      if (!frame || frame.hidden && canvas.role !== 'owner' && canvas.role !== 'edit') return
      page = String(frame.page_id)
      query.set('frame', target.frame)
      document = frame.layer_document
      x = Number(frame.x)
      y = Number(frame.y)
    }
    const entry = database.prepare('SELECT layer_document FROM pages WHERE canvas_id = ? AND id = ? AND archived = 0')
      .get(canvas.id, page)
    if (!entry) return
    query.set('page', page)
    if (target.layer) {
      const layers = frameLayers(String(document ?? entry.layer_document))
      const location = typeof target.layer === 'string' ? locateLayer(layers, target.layer) : undefined
      if (!location || (location.layer.hidden || location.ancestors.some(parent => parent.hidden)) &&
          canvas.role !== 'owner' && canvas.role !== 'edit') return
      const [left, top] = layerSelectionBounds(layers)[location.layer.id] ?? [0, 0]
      x = target.frame ? x + left : left
      y = target.frame ? y + top : top
      query.set('element', String(target.layer))
    }
    return { href: '?' + query, pin: { page, x, y } }
  }

  function mention(canvas: Canvas, value: unknown) {
    if (!value) return null
    if (typeof value === 'string' && value.length <= 254) {
      const member = database.prepare('SELECT id FROM accounts WHERE email = ?').get(value.trim().toLowerCase())
      if (member && canReadCanvas(String(member.id), canvas.id)) return String(member.id)
    }
    throw new RequestError(422, 'MENTION_UNAVAILABLE', 'That collaborator cannot be mentioned here.')
  }

  return {
    revision(canvasId: string) {
      return Number(database.prepare('SELECT comments_revision FROM canvases WHERE id = ?').get(canvasId)?.comments_revision ?? 0)
    },
    list(canvas: Canvas, viewer: string) {
      const rows = database.prepare(`
        WITH roots AS (
          SELECT id FROM canvas_comments WHERE canvas_id = ? AND parent_id IS NULL ORDER BY id DESC LIMIT 100
        )
        SELECT c.id, c.body, coalesce(a.name, 'Deleted account') AS author, a.id AS authorId, m.name AS mention,
          c.created_at AS createdAt, c.parent_id AS parent, c.page_id AS page, c.frame_id AS frame, c.layer_id AS layer, c.resolved, c.anchor_x AS x, c.anchor_y AS y
        FROM canvas_comments c LEFT JOIN accounts a ON a.id = c.author_id LEFT JOIN accounts m ON m.id = c.mention_id
        WHERE c.canvas_id = ? AND (c.id IN roots OR c.parent_id IN roots)
        ORDER BY c.id DESC
      `).all(canvas.id, canvas.id) as Row[]
      const grouped = new Map<number, CommentEntry[]>()
      for (const row of rows) {
        if (row.parent === null) continue
        const { id, body, author, mention, createdAt } = row
        const replies = grouped.get(row.parent) ?? []
        replies.push({ id, body, author, mention, createdAt })
        grouped.set(row.parent, replies)
      }
      return rows.filter(row => row.parent === null).map((row): CanvasComment => {
        const { id, body, author, mention, createdAt } = row
        const target = row.page || row.frame ? anchor(canvas, row) : undefined
        return { id, body, author, mention, createdAt, resolved: Boolean(row.resolved), replies: grouped.get(id)?.reverse() ?? [],
          canResolve: mayResolve(canvas.role, viewer, row.authorId), anchor: target?.href, pin: target?.pin, anchorMissing: Boolean((row.page || row.frame) && !target) }
      })
    },
    change(canvas: Canvas, accountId: string, fields: Record<string, unknown>) {
      if (!canComment(canvas.role)) throw new RequestError(403, 'CANVAS_COMMENT_REQUIRED', 'Your canvas role cannot post comments.')
      const action = fields.action ?? 'add'
      const parent = action !== 'add' ? threadId(fields.thread) : null
      const thread = parent === null ? undefined : database.prepare(`
        SELECT author_id, resolved FROM canvas_comments WHERE id = ? AND canvas_id = ? AND parent_id IS NULL
      `).get(parent, canvas.id)
      if (parent !== null && !thread) throw new RequestError(404, 'THREAD_UNAVAILABLE', 'This thread is unavailable.')
      database.exec('BEGIN IMMEDIATE')
      try {
        let id = parent
        if (action === 'resolve' || action === 'reopen') {
          if (!mayResolve(canvas.role, accountId, thread?.author_id)) throw new RequestError(403, 'THREAD_MANAGE_REQUIRED', 'You cannot change this thread status.')
          database.prepare('UPDATE canvas_comments SET resolved = ? WHERE canvas_id = ? AND id = ?')
            .run(Number(action === 'resolve'), canvas.id, parent)
        } else {
          if (action !== 'add' && action !== 'reply') throw new RequestError(422, 'INVALID_THREAD_ACTION', 'Choose a thread action.')
          if (thread?.resolved) throw new RequestError(409, 'THREAD_RESOLVED', 'Reopen this thread before replying.')
          const body = typeof fields.body === 'string' ? fields.body.trim() : ''
          if (!body || body.length > 2000) throw new RequestError(422, 'INVALID_COMMENT', 'Enter a comment of 1–2,000 characters.')
          const target = parent === null ? { page: fields.page, frame: fields.frame, layer: fields.layer } : {}
          const coordinate = (value: unknown) => {
            if (value === undefined || value === '') return null
            const position = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
            if (!Number.isFinite(position) || Math.abs(position) > 16_384) {
              throw new RequestError(422, 'INVALID_COMMENT_PIN', 'Choose a position within the canvas limits.')
            }
            return position
          }
          const x = parent === null ? coordinate(fields.x) : null
          const y = parent === null ? coordinate(fields.y) : null
          if ((x === null) !== (y === null) || (x !== null && (!target.page || target.frame || target.layer))) {
            throw new RequestError(422, 'INVALID_COMMENT_PIN', 'Choose both coordinates on a page without a frame or layer anchor.')
          }
          if ((target.page || target.frame || target.layer) && !anchor(canvas, { page: target.page, frame: target.frame, layer: target.layer })) {
            throw new RequestError(422, 'ANCHOR_UNAVAILABLE', 'Choose a visible design target on this canvas.')
          }
          if (parent !== null && Number(database.prepare('SELECT count(*) AS total FROM canvas_comments WHERE parent_id = ?').get(parent)?.total) >= 30) {
            throw new RequestError(409, 'THREAD_CAPACITY', 'This thread has reached its reply limit.')
          }
          const result = database.prepare(`
            INSERT INTO canvas_comments (canvas_id, author_id, body, parent_id, page_id, frame_id, layer_id, mention_id, created_at, anchor_x, anchor_y)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(canvas.id, accountId, body, parent,
            typeof target.page === 'string' ? target.page : null, typeof target.frame === 'string' ? target.frame : null,
            typeof target.layer === 'string' ? target.layer : null, mention(canvas, fields.mention), Date.now(), x, y)
          id = Number(result.lastInsertRowid)
          enqueue?.(canvas.id, accountId, id)
        }
        database.prepare('UPDATE canvases SET comments_revision = comments_revision + 1 WHERE id = ?').run(canvas.id)
        database.exec('COMMIT')
        return { id, root: parent ?? id }
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
  }
}
