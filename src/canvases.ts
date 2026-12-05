import { listedDesign } from './gallery.js'
import { requireIdleFrame } from './frame-streams.js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { frameHistory, frameVersion, reversalAvailability } from './frame-history.js'
import { changeFrame, getFrame, listFrames } from './frames.js'
import type { DiscoveryView } from './discovery.js'
import { pageGuides } from './guides.js'
import { RequestError } from './http.js'
import { canvasPageRevision, changePages, copyPages, listPages } from './pages.js'
export type { Page } from './pages.js'
import { createWorkspaces } from './workspaces.js'
import { withSaveReceipt } from './save-receipts.js'
import { writeTransaction } from './database.js'
import { requireWorkspaceGrowth } from './workspace-entitlements.js'

export type MemberRole = 'view' | 'comment' | 'edit'
export type CanvasRole = 'owner' | MemberRole
export type Canvas = {
  id: string, title: string, updated_at: number, role: CanvasRole,
  workspace_id: string | null, manage_members: number,
}
export type CanvasMember = { id: string, name: string, email: string, role: MemberRole }

function isMemberRole(value: unknown): value is MemberRole {
  return value === 'view' || value === 'comment' || value === 'edit'
}

function shareDigest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function createCanvases(database: DatabaseSync) {
  const workspaces = createWorkspaces(database)
  const permissionJoins = `
    LEFT JOIN canvas_members AS m ON m.canvas_id = c.id AND m.account_id = @viewer
    LEFT JOIN workspaces AS w ON w.id = c.workspace_id
    LEFT JOIN workspace_members AS wm ON wm.workspace_id = w.id AND wm.account_id = @viewer
  `
  const canvasRole = `CASE WHEN c.owner_id = @viewer THEN 'owner'
    WHEN w.owner_id = @viewer OR wm.role IS NOT NULL THEN 'edit' ELSE m.role END`
  const accessibleCanvases = `
    SELECT c.id, c.title, c.updated_at, c.workspace_id, ${canvasRole} AS role,
      coalesce(c.owner_id = @viewer OR w.owner_id = @viewer OR wm.role = 'admin', 0) AS manage_members
    FROM canvases AS c ${permissionJoins}
    WHERE (${canvasRole}) IS NOT NULL
  `

  function getSummary(accountId: string, id: string) {
    const canvas = database.prepare(accessibleCanvases + ' AND c.id = @canvas')
      .get({ viewer: accountId, canvas: id }) as Canvas | undefined
    if (!canvas) throw new RequestError(404, 'NOT_FOUND', 'This canvas is unavailable.')
    return canvas
  }

  function get(accountId: string, id: string) {
    const canvas = getSummary(accountId, id)
    return { ...canvas, pages: listPages(database, id), pageRevision: canvasPageRevision(database, id) }
  }

  function requireOwner(accountId: string, canvasId: string) {
    const canvas = get(accountId, canvasId)
    if (canvas.role !== 'owner') {
      throw new RequestError(403, 'CANVAS_OWNER_REQUIRED', 'Only the canvas owner can make this change.')
    }
    return canvas
  }

  function requireManager(accountId: string, canvasId: string) {
    if (!get(accountId, canvasId).manage_members) {
      throw new RequestError(403, 'CANVAS_MANAGE_REQUIRED', 'Your role cannot manage canvas access.')
    }
  }

  function listMembers(accountId: string, canvasId: string) {
    requireManager(accountId, canvasId)
    return database.prepare(`
      SELECT a.id, a.name, a.email, m.role FROM canvas_members AS m
      JOIN accounts AS a ON a.id = m.account_id
      WHERE m.canvas_id = ? ORDER BY a.email
    `).all(canvasId) as CanvasMember[]
  }

  function getShareRole(accountId: string, canvasId: string) {
    requireOwner(accountId, canvasId)
    const link = database.prepare('SELECT role FROM canvas_share_links WHERE canvas_id = ?')
      .get(canvasId) as { role: MemberRole } | undefined
    return link?.role ?? null
  }

  function getSharedSummary(token: string, accountId: string | undefined) {
    const canvas = database.prepare(`
      SELECT c.id, c.title, c.updated_at, c.workspace_id, 0 AS manage_members,
        CASE WHEN @viewer IS NULL THEN 'view' ELSE coalesce((${canvasRole}), l.role) END AS role
      FROM canvas_share_links AS l JOIN canvases AS c ON c.id = l.canvas_id
      ${permissionJoins}
      WHERE l.token_digest = @token AND coalesce(w.allow_links, 1) = 1
    `).get({ viewer: accountId ?? null, token: shareDigest(token) }) as Canvas | undefined
    if (!canvas) throw new RequestError(404, 'SHARE_UNAVAILABLE', 'This canvas link is unavailable.')
    return canvas
  }

  function getShared(token: string, accountId: string | undefined) {
    const canvas = getSharedSummary(token, accountId)
    return { ...canvas, pages: listPages(database, canvas.id) }
  }

  function readableFrame(accountId: string, canvasId: string, frameId: string) {
    const canvas = getSummary(accountId, canvasId)
    const frame = getFrame(database, canvasId, frameId)
    if (frame.hidden && canvas.role !== 'owner' && canvas.role !== 'edit') {
      throw new RequestError(404, 'FRAME_UNAVAILABLE', 'This frame is unavailable.')
    }
    return frame
  }

  function resolveWorkspace(accountId: string, value: unknown) {
    if (value === undefined || value === null || value === '') return null
    if (typeof value !== 'string' || value.length !== 36) {
      throw new RequestError(422, 'INVALID_WORKSPACE', 'Choose a valid workspace.')
    }
    return workspaces.get(accountId, value)
  }

  function title(value: unknown) {
    const clean = typeof value === 'string' ? value.trim() : ''
    if (!clean || clean.length > 120) throw new RequestError(422, 'INVALID_TITLE', 'Enter a title of 1–120 characters.')
    return clean
  }

  return {
    getSummary, getSharedSummary,
    list(accountId: string, query: string, workspaceId: string | null = null,
      options?: Pick<DiscoveryView, 'ownership' | 'sort'> & { personal: boolean }) {
      if (query.length > 120) throw new RequestError(422, 'INVALID_QUERY', 'Enter a shorter search term.')
      return database.prepare(accessibleCanvases + `
        AND instr(lower(c.title), lower(@query)) > 0
        AND (@workspace IS NULL OR c.workspace_id = @workspace)
        AND (@personal = 0 OR c.workspace_id IS NULL)
        AND (@ownership <> 'owned' OR c.owner_id = @viewer)
        AND (@ownership <> 'shared' OR c.owner_id <> @viewer)
        ORDER BY ${options?.sort === 'title' ? 'c.title COLLATE NOCASE' : 'c.updated_at DESC'}, c.id LIMIT 100
      `).all({
        viewer: accountId, query, workspace: workspaceId,
        personal: Number(options?.personal ?? false), ownership: options?.ownership ?? 'all',
      }) as Canvas[]
    },
    get,
    listMembers,
    getShareRole,
    getShared,
    changeShare(accountId: string, canvasId: string, fields: Record<string, unknown>) {
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = requireOwner(accountId, canvasId)
        if (fields.action === 'revoke') {
          database.prepare('DELETE FROM canvas_share_links WHERE canvas_id = ?').run(canvasId)
          database.exec('COMMIT')
          return null
        }
        if (fields.action !== 'generate' || !isMemberRole(fields.role)) {
          throw new RequestError(422, 'INVALID_SHARE_ROLE', 'Choose a valid link role.')
        }
        if (canvas.workspace_id && database.prepare('SELECT allow_links FROM workspaces WHERE id = ?')
          .get(canvas.workspace_id)?.allow_links === 0) {
          throw new RequestError(403, 'WORKSPACE_LINKS_DISABLED', 'Link sharing is disabled for this workspace.')
        }
        const token = randomBytes(32).toString('hex')
        database.prepare(`
          INSERT INTO canvas_share_links (canvas_id, token_digest, role) VALUES (?, ?, ?)
          ON CONFLICT(canvas_id) DO UPDATE SET token_digest = excluded.token_digest, role = excluded.role
        `).run(canvasId, shareDigest(token), fields.role)
        database.exec('COMMIT')
        return { token, role: fields.role }
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    renameShared(token: string, accountId: string, value: unknown) {
      // Recheck the link and direct membership in the same write transaction.
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = getShared(token, accountId)
        if (canvas.role !== 'owner' && canvas.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your canvas role cannot edit the title.')
        }
        database.prepare('UPDATE canvases SET title = ?, updated_at = ? WHERE id = ?')
          .run(title(value), Date.now(), canvas.id)
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    changeAccess(accountId: string, canvasId: string, fields: Record<string, unknown>) {
      database.exec('BEGIN IMMEDIATE')
      try {
        requireManager(accountId, canvasId)
        if (fields.action === 'grant') {
          const email = typeof fields.email === 'string' ? fields.email.trim().toLowerCase() : ''
          const role = fields.role
          if (!email || email.length > 254 || !isMemberRole(role)) {
            throw new RequestError(422, 'INVALID_GRANT', 'Enter an account email and choose a role.')
          }
          const change = database.prepare(`
            INSERT INTO canvas_members (canvas_id, account_id, role)
            SELECT ?, a.id, ? FROM accounts AS a WHERE a.email = ? AND a.id <> ?
              AND NOT EXISTS (SELECT 1 FROM pending_email_verification WHERE account_id = a.id)
            ON CONFLICT(canvas_id, account_id) DO UPDATE SET role = excluded.role
          `).run(canvasId, role, email, accountId)
          if (!change.changes) {
            throw new RequestError(422, 'MEMBER_UNAVAILABLE', 'Choose an active account other than the owner.')
          }
        } else if (fields.action === 'revoke' && typeof fields.member === 'string') {
          const removed = database.prepare('DELETE FROM canvas_members WHERE canvas_id = ? AND account_id = ?')
            .run(canvasId, fields.member)
          if (!removed.changes) throw new RequestError(404, 'MEMBER_NOT_FOUND', 'This canvas grant is unavailable.')
        } else {
          throw new RequestError(422, 'INVALID_GRANT', 'Choose a valid access action.')
        }
        const members = listMembers(accountId, canvasId)
        database.exec('COMMIT')
        return members
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    create(owner: string, value: unknown, workspaceInput?: unknown) {
      const name = title(value)
      const id = randomUUID()
      writeTransaction(database, () => {
        const workspace = resolveWorkspace(owner, workspaceInput)
        if (workspace) requireWorkspaceGrowth(database, workspace.id)
        database.prepare('INSERT INTO canvases (id, owner_id, title, updated_at, workspace_id) VALUES (?, ?, ?, ?, ?)')
          .run(id, owner, name, Date.now(), workspace?.id ?? null)
        database.prepare('INSERT INTO pages (id, canvas_id, title, position) VALUES (?, ?, ?, 0)').run(randomUUID(), id, 'Page 1')
      })
      return get(owner, id)
    },
    copy(accountId: string, sourceId: string, gallery = false) {
      const id = randomUUID()
      database.exec('BEGIN IMMEDIATE')
      try {
        const source = gallery ? listedDesign(database, sourceId) : getSummary(accountId, sourceId)
        database.prepare('INSERT INTO canvases (id, owner_id, title, updated_at) VALUES (?, ?, ?, ?)')
          .run(id, accountId, source.title.slice(0, 113) + ' (copy)', Date.now())
        copyPages(database, sourceId, id, gallery)
        const result = get(accountId, id)
        database.exec('COMMIT')
        return result
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    delete(accountId: string, id: string) {
      database.exec('BEGIN IMMEDIATE')
      try {
        requireOwner(accountId, id)
        database.prepare('DELETE FROM canvases WHERE id = ?').run(id)
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    frames(accountId: string, id: string, page: string) {
      const canvas = getSummary(accountId, id)
      const frames = listFrames(database, id, page)
      return canvas.role === 'owner' || canvas.role === 'edit' ? frames : frames.filter(frame => !frame.hidden)
    },
    frame: readableFrame,
    guides(accountId: string, canvasId: string, pageId: string) {
      getSummary(accountId, canvasId)
      return pageGuides(database, canvasId, pageId)
    },
    history(accountId: string, canvasId: string, frameId: string) {
      const frame = readableFrame(accountId, canvasId, frameId)
      return frameHistory(database, frame.id)
    },
    reversals(accountId: string, canvasId: string, frameId: string) {
      const frame = readableFrame(accountId, canvasId, frameId)
      return frame.locked ? { undo: false, redo: false } : reversalAvailability(database, frame.id, frame.revision, accountId)
    },
    version(accountId: string, canvasId: string, frameId: string, version: unknown) {
      const frame = readableFrame(accountId, canvasId, frameId)
      return frameVersion(database, frame.id, version)
    },
    reviewFrames(accountId: string, canvasId: string, action: unknown, frames: unknown) {
      if (action !== 'approve' && action !== 'revoke-approval' || !Array.isArray(frames) || !frames.length || frames.length > 25) {
        throw new RequestError(422, 'INVALID_FRAME_REVIEW', 'Choose up to 25 frames and a review action.')
      }
      const ids = new Set<string>()
      for (const item of frames as unknown[]) {
        const entry = item as { frame?: unknown, revision?: unknown } | null
        if (!entry || typeof entry.frame !== 'string' || ids.has(entry.frame)) {
          throw new RequestError(422, 'INVALID_FRAME_REVIEW', 'Choose each frame once.')
        }
        ids.add(entry.frame)
      }
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = getSummary(accountId, canvasId)
        if (canvas.role !== 'owner' && canvas.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot review frames.')
        }
        const reviewed = (frames as { frame: string, revision: unknown }[]).map(({ frame, revision }) =>
          changeFrame(database, canvasId, accountId, canvas.role === 'owner', { frame, revision, action }).frame)
        database.prepare('UPDATE canvases SET updated_at = ? WHERE id = ?').run(Date.now(), canvasId)
        database.exec('COMMIT')
        return reviewed
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    approvedVersion(accountId: string, canvasId: string, frameId: string, revision: string) {
      const frame = readableFrame(accountId, canvasId, frameId)
      requireIdleFrame(database, frame.id)
      if (frame.approval !== 'approved' || String(frame.approved_revision) !== revision) {
        throw new RequestError(409, 'APPROVAL_STALE', 'This revision is no longer approved for handoff.')
      }
      return frameVersion(database, frame.id, revision)
    },
    editFrame(accountId: string, id: string, fields: Record<string, unknown>, agent?: { id: string, label: string }) {
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = getSummary(accountId, id)
        if (canvas.role !== 'owner' && canvas.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot make changes to frames.')
        }
        const result = withSaveReceipt(database, id, accountId, 'frame', fields, () => {
          const changed = changeFrame(database, id, accountId, canvas.role === 'owner', fields)
          if (agent && changed.frame) {
            database.prepare('UPDATE frame_versions SET agent_grant_id = ?, agent_label = ? WHERE frame_id = ? AND revision = ?')
              .run(agent.id, agent.label, changed.frame.id, changed.frame.revision)
          }
          database.prepare('UPDATE canvases SET updated_at = ? WHERE id = ?').run(Date.now(), id)
          return changed
        })
        database.exec('COMMIT')
        return result
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    editPages(accountId: string, id: string, fields: Record<string, unknown>) {
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = getSummary(accountId, id)
        if (canvas.role !== 'owner' && canvas.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot make changes to pages.')
        }
        const result = withSaveReceipt(database, id, accountId, 'page', fields, () => changePages(database, id, fields, accountId))
        database.exec('COMMIT')
        return result
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    move(accountId: string, id: string, workspaceInput: unknown) {
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = requireOwner(accountId, id)
        const workspace = resolveWorkspace(accountId, workspaceInput)
        if (workspace && workspace.id !== canvas.workspace_id) requireWorkspaceGrowth(database, workspace.id)
        if (workspace?.allow_links === 0) {
          database.prepare('DELETE FROM canvas_share_links WHERE canvas_id = ?').run(id)
          database.prepare('DELETE FROM gallery_listings WHERE canvas_id = ?').run(id)
        }
        database.prepare('UPDATE canvases SET workspace_id = ?, updated_at = ? WHERE id = ?')
          .run(workspace?.id ?? null, Date.now(), id)
        const result = get(accountId, id)
        database.exec('COMMIT')
        return result
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    rename(accountId: string, id: string, value: unknown) {
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = get(accountId, id)
        if (canvas.role !== 'owner' && canvas.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your canvas role cannot edit the title.')
        }
        database.prepare('UPDATE canvases SET title = ?, updated_at = ? WHERE id = ?')
          .run(title(value), Date.now(), id)
        const result = get(accountId, id)
        database.exec('COMMIT')
        return result
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
  }
}
