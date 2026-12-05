import { randomUUID } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import type { Canvas } from '../canvases.js'
import type { Page } from '../pages.js'
import { RequestError } from '../http.js'
import { accessibleWorkspaces } from './workspaces.js'

type CanvasRow = Omit<Canvas, 'updated_at'> & { updated_at: string }
type DesignRow = CanvasRow & { pages: Page[], pageRevision: number, commentsRevision: number }

function accessibleCanvases(sql: Sql | TransactionSql, actor: string | null, linkDigest?: string) {
  return sql`
    SELECT c.id, c.title, c.updated_at, c.workspace_id, c.pages_revision, c.comments_revision,
      CASE WHEN c.owner_id = ${actor} THEN 'owner'
        WHEN w.owner_id = ${actor} OR wm.account_id IS NOT NULL THEN 'edit'
        WHEN ${actor}::uuid IS NULL THEN 'view' ELSE coalesce(cm.role, link.role) END AS role,
      coalesce(c.owner_id = ${actor} OR w.owner_id = ${actor} OR wm.role = 'admin', false)::integer AS manage_members
    FROM designdesk.canvases AS c
    LEFT JOIN designdesk.canvas_members AS cm ON cm.canvas_id = c.id AND cm.account_id = ${actor}
    LEFT JOIN designdesk.workspaces AS w ON w.id = c.workspace_id
    LEFT JOIN designdesk.workspace_members AS wm ON wm.workspace_id = w.id AND wm.account_id = ${actor}
    LEFT JOIN designdesk.canvas_share_links AS link ON link.canvas_id = c.id AND link.token_digest = ${linkDigest ?? null}
    WHERE ${linkDigest ?? null}::text IS NOT NULL AND link.canvas_id IS NOT NULL AND coalesce(w.allow_links, true)
      OR ${linkDigest ?? null}::text IS NULL AND
        (c.owner_id = ${actor} OR w.owner_id = ${actor} OR wm.account_id IS NOT NULL OR cm.account_id IS NOT NULL)
  `
}

export function canvasTitle(value: unknown) {
  const clean = typeof value === 'string' ? value.trim() : ''
  if (!clean || clean.length > 120) throw new RequestError(422, 'INVALID_TITLE', 'Enter a title of 1–120 characters.')
  return clean
}

function workspaceId(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)) {
    throw new RequestError(422, 'INVALID_WORKSPACE', 'Choose a valid workspace.')
  }
  return value
}

export async function getCanvas(sql: Sql | TransactionSql, actor: string | null, id: string | null, linkDigest?: string) {
  const [row] = await sql<DesignRow[]>`
    SELECT c.id, c.title, c.updated_at, c.workspace_id, c.role, c.manage_members,
      c.pages_revision AS "pageRevision", c.comments_revision AS "commentsRevision",
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title,
        'position', p.position, 'background', p.background) ORDER BY p.position), '[]'::jsonb)
        FROM designdesk.pages AS p WHERE p.canvas_id = c.id AND NOT p.archived) AS pages
    FROM (${accessibleCanvases(sql, actor, linkDigest)}) AS c
    WHERE ${id}::uuid IS NULL OR c.id = ${id}
  `
  if (!row) throw new RequestError(404, 'NOT_FOUND', 'This canvas is unavailable.')
  return { ...row, updated_at: Number(row.updated_at) }
}

export async function lockCanvasRow(transaction: TransactionSql, id: string) {
  const [locked] = await transaction<{ workspace_id: string | null }[]>`
    SELECT workspace_id FROM designdesk.canvases WHERE id = ${id} FOR UPDATE
  `
  if (locked?.workspace_id) {
    await transaction`SELECT id FROM designdesk.workspaces WHERE id = ${locked.workspace_id} FOR SHARE`
  }
}

export async function lockCanvas(transaction: TransactionSql, actor: string, id: string) {
  await lockCanvasRow(transaction, id)
  return getCanvas(transaction, actor, id)
}

export async function lockCanvasForEdit(transaction: TransactionSql, actor: string, id: string) {
  const canvas = await lockCanvas(transaction, actor, id)
  if (canvas.role !== 'owner' && canvas.role !== 'edit') {
    throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your canvas role cannot edit this design.')
  }
  return canvas
}

export function createPostgresCanvases(pool: Sql, now = Date.now) {
  return {
    get: (actor: string, id: string) => getCanvas(pool, actor, id),

    async list(actor: string, search: string, workspace: string | null = null) {
      if (search.length > 120) throw new RequestError(422, 'INVALID_QUERY', 'Enter a shorter search term.')
      const rows = await pool<(CanvasRow & { preview_frame: string | null })[]>`
        SELECT c.id, c.title, c.updated_at, c.workspace_id, c.role, c.manage_members,
          (SELECT f.id FROM designdesk.frames f
            JOIN designdesk.pages p ON p.canvas_id = f.canvas_id AND p.id = f.page_id
            WHERE f.canvas_id = c.id AND NOT f.hidden AND NOT f.archived AND NOT p.archived
            ORDER BY p.position, f.created_order LIMIT 1) AS preview_frame
        FROM (${accessibleCanvases(pool, actor)}) AS c
        WHERE strpos(lower(c.title), lower(${search})) > 0
          AND (${workspace}::uuid IS NULL OR c.workspace_id = ${workspace}::uuid)
        ORDER BY updated_at DESC, id LIMIT 100
      `
      return rows.map(row => ({ ...row, updated_at: Number(row.updated_at) }))
    },

    async create(actor: string, value: unknown, workspaceValue?: unknown) {
      const name = canvasTitle(value)
      const workspace = workspaceId(workspaceValue)
      const id = randomUUID()
      return pool.begin(async transaction => {
        if (workspace) await transaction`SELECT id FROM designdesk.workspaces WHERE id = ${workspace} FOR SHARE`
        const inserted = await transaction`
          INSERT INTO designdesk.canvases (id, owner_id, title, updated_at, workspace_id)
          SELECT ${id}::uuid, ${actor}::uuid, ${name}, ${now()}, ${workspace}::uuid
          WHERE ${workspace}::uuid IS NULL OR EXISTS (
            SELECT 1 FROM (${accessibleWorkspaces(transaction, actor)}) AS permitted WHERE id = ${workspace}::uuid
          )
          RETURNING id
        `
        if (!inserted.length) throw new RequestError(404, 'WORKSPACE_UNAVAILABLE', 'This workspace is unavailable.')
        await transaction`
          INSERT INTO designdesk.pages (id, canvas_id, title, position) VALUES (${randomUUID()}, ${id}, 'Page 1', 0)
        `
        return getCanvas(transaction, actor, id)
      })
    },

    async rename(actor: string, id: string, value: unknown) {
      const name = canvasTitle(value)
      return pool.begin(async transaction => {
        await lockCanvasForEdit(transaction, actor, id)
        await transaction`UPDATE designdesk.canvases SET title = ${name}, updated_at = ${now()} WHERE id = ${id}`
        return getCanvas(transaction, actor, id)
      })
    },
  }
}
