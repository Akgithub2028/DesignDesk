import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas, createCanvases } from './canvases.js'
import { RequestError } from './http.js'

type Scope = 'view' | 'edit'
type Grant = { id: string, label: string, scope: Scope, expires_at: number, oauth_client: string | null }
type Credential = Grant & { account_id: string, canvas_id: string }
const grantLifetime = 24 * 60 * 60_000
const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex')
const canEdit = (canvas: Canvas) => canvas.role === 'edit' || canvas.role === 'owner'
const protocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26']
export const supportsAgentProtocol = (version: string | undefined) => version === undefined || protocolVersions.includes(version)
const frameProperty = { type: 'string', format: 'uuid' }
const tools = [{
  name: 'read_frame',
  description: 'Read a saved frame in the canvas authorized by this connection.',
  inputSchema: { type: 'object', properties: { frame: frameProperty }, required: ['frame'], additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, {
  name: 'replace_frame_source',
  description: 'Replace the editable markup of a frame at its current revision. The write fails if that revision changed.',
  inputSchema: { type: 'object', properties: {
    frame: frameProperty, revision: { type: 'integer', minimum: 0 }, source: { type: 'string', maxLength: 24576 },
  }, required: ['frame', 'revision', 'source'], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
}]

function object(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function invalidGrant(message: string) {
  return new RequestError(422, 'INVALID_AGENT_GRANT', message)
}

function requireScope(canvas: Canvas, scope: Scope) {
  if (scope === 'edit' && !canEdit(canvas)) {
    throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your current canvas role supports a view grant only.')
  }
}

export function createAgentTools(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>, now = Date.now) {
  function find(authorization: string | undefined) {
    const token = /^Bearer (dd_agent_[a-f0-9]{64})$/i.exec(authorization ?? '')?.[1]
    if (!token) return undefined
    return database.prepare(`
      SELECT g.id, g.label, g.scope, g.expires_at, g.account_id, g.canvas_id, r.client_id AS oauth_client
      FROM agent_grants g LEFT JOIN agent_oauth_refresh r ON r.grant_id = g.id
      WHERE g.token_digest = ? AND g.expires_at > ?
    `).get(tokenDigest(token), now()) as Credential | undefined
  }

  function list(account: string, canvas: string) {
    return database.prepare(`
      SELECT g.id, g.label, g.scope, coalesce(r.expires_at, g.expires_at) AS expires_at, r.client_id AS oauth_client
      FROM agent_grants g LEFT JOIN agent_oauth_refresh r ON r.grant_id = g.id
      WHERE g.account_id = ? AND g.canvas_id = ? AND coalesce(r.expires_at, g.expires_at) > ? ORDER BY g.label, g.id
    `).all(account, canvas, now()) as Grant[]
  }

  function manage(account: string, canvasId: string, fields: Record<string, unknown>) {
    const { action, id } = fields
    if (action === 'revoke' && typeof id === 'string') {
      const removed = database.prepare('DELETE FROM agent_grants WHERE id = ? AND canvas_id = ? AND account_id = ?')
        .run(id, canvasId, account)
      if (!removed.changes) throw new RequestError(404, 'AGENT_GRANT_UNAVAILABLE', 'This connection is unavailable.')
      return undefined
    }

    const canvas = canvases.getSummary(account, canvasId)
    const token = 'dd_agent_' + randomBytes(32).toString('hex')
    const time = now()
    const expiresAt = time + grantLifetime
    if (action === 'rotate' && typeof id === 'string') {
      const previous = list(account, canvasId).find(entry => entry.id === id)
      if (!previous) throw new RequestError(404, 'AGENT_GRANT_UNAVAILABLE', 'This connection is unavailable.')
      if (previous.oauth_client) throw invalidGrant('Reauthorize this connection in its OAuth client.')
      requireScope(canvas, previous.scope)
      database.prepare('UPDATE agent_grants SET token_digest = ?, expires_at = ? WHERE id = ?')
        .run(tokenDigest(token), expiresAt, id)
      return { id, token, expiresAt }
    }

    const label = typeof fields.label === 'string' ? fields.label.trim() : ''
    const scope = fields.scope
    if (action !== 'issue' || !label || label.length > 80 || /[\p{Cc}]/u.test(label) || (scope !== 'view' && scope !== 'edit')) {
      throw invalidGrant('Choose a connection label and an access scope.')
    }
    requireScope(canvas, scope)
    database.prepare(`
      DELETE FROM agent_grants WHERE account_id = ? AND expires_at <= ? AND NOT EXISTS (
        SELECT 1 FROM agent_oauth_refresh WHERE grant_id = agent_grants.id AND expires_at > ?
      )
    `).run(account, time, time)
    const grantId = randomUUID()
    const added = database.prepare(`
      INSERT INTO agent_grants SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT count(*) FROM agent_grants WHERE account_id = ?) < 20
    `).run(grantId, account, canvasId, label, scope, tokenDigest(token), expiresAt, account)
    if (!added.changes) throw new RequestError(429, 'AGENT_GRANT_LIMIT', 'Revoke an existing connection before adding another.')
    return { id: grantId, token, expiresAt }
  }

  function message(credential: Credential, body: Record<string, unknown>) {
    const { id, method } = body
    const response = { jsonrpc: '2.0', id: id ?? null }
    const error = (code: number, message: string) => ({ ...response, error: { code, message } })
    const result = (payload: object) => ({ ...response, result: payload })
    if (body.jsonrpc !== '2.0' || typeof method !== 'string' || (id !== undefined && typeof id !== 'string' && !Number.isSafeInteger(id))) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }
    }
    const canvas = canvases.getSummary(credential.account_id, credential.canvas_id)
    if (id === undefined) return undefined

    const params = object(body.params)
    if (method === 'initialize') {
      const version = params?.protocolVersion
      return result({ protocolVersion: typeof version === 'string' && protocolVersions.includes(version) ? version : protocolVersions[0],
        capabilities: { tools: {} }, serverInfo: { name: 'DesignDesk', version: '0.1.0' } })
    }
    if (method === 'ping') return result({})
    const writable = credential.scope === 'edit' && canEdit(canvas)
    if (method === 'tools/list') return result({ tools: writable ? tools : tools.slice(0, 1) })
    if (method !== 'tools/call') return error(-32601, 'Method not found')

    const name = params?.name
    if (name !== 'read_frame' && name !== 'replace_frame_source') return error(-32602, 'Unknown tool')
    const args = object(params?.arguments)
    const frame = args?.frame
    if (!args || typeof frame !== 'string' || !/^[a-f0-9-]{36}$/.test(frame)) return error(-32602, 'Choose a frame ID')
    const content = (payload: object, isError = false) => result({
      content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload, isError,
    })
    try {
      if (name === 'read_frame') {
        if (Object.keys(args).length !== 1) return error(-32602, 'Supply only the frame ID')
        const design = canvases.frame(credential.account_id, canvas.id, frame)
        if (design.hidden && credential.scope === 'view') {
          throw new RequestError(404, 'FRAME_UNAVAILABLE', 'This frame is unavailable.')
        }
        return content({ frame: { id: design.id, title: design.title, revision: design.revision, page: design.page_id,
          source: design.source, layers: JSON.parse(design.layer_document), width: design.width, height: design.height } })
      }
      if (!writable) throw new RequestError(403, 'AGENT_EDIT_REQUIRED', 'This connection cannot edit frames.')
      const { revision, source } = args
      if (Object.keys(args).length !== 3 || typeof revision !== 'number' || !Number.isSafeInteger(revision) ||
          revision < 0 || typeof source !== 'string') {
        return error(-32602, 'Supply the current revision and replacement source')
      }
      const changed = canvases.editFrame(credential.account_id, canvas.id, { action: 'edit', frame, revision, source }, credential)
      return content({ frame, revision: changed.frame?.revision })
    } catch (failure) {
      if (failure instanceof RequestError) return content({ code: failure.code, message: failure.message }, true)
      throw failure
    }
  }

  return { find, list, manage, message }
}
