import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas, createCanvases } from './canvases.js'
import { RequestError } from './http.js'

const pendingLifetime = 5 * 60_000
const accessLifetime = 60 * 60_000
const consentLifetime = 24 * 60 * 60_000

type Scope = 'view' | 'edit'
type Client = { id: string, label: string, redirectUri: string }
type Consent = { id: string, client_id: string, redirect_uri: string, state: string,
  challenge: string, scope: Scope, account_id: string, expires_at: number }
type Code = Omit<Consent, 'id' | 'state'> & { canvas_id: string }
type Refresh = { grant_id: string, account_id: string, canvas_id: string, scope: Scope, expires_at: number }

const sha = (value: string) => createHash('sha256').update(value)
const secret = () => randomBytes(32).toString('base64url')
const isProof = (value: unknown): value is string => typeof value === 'string' && /^[\w~.-]{43,128}$/.test(value)

export function readAgentOAuthClients(value?: string) {
  const clients = new Map<string, Client>()
  if (!value) return clients
  try {
    const input: unknown = JSON.parse(value)
    if (!Array.isArray(input) || !input.length || input.length > 20) throw new Error()
    for (const entry of input) {
      const { id, label, redirectUri } = entry as Partial<Client>
      if (typeof id !== 'string' || !/^[\w.-]{1,80}$/.test(id) || clients.has(id) ||
          typeof label !== 'string' || !label.trim() || label.length > 80 || typeof redirectUri !== 'string' ||
          redirectUri.length > 512) throw new Error()
      const parsed = new URL(redirectUri)
      const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]'
      if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) ||
          parsed.username || parsed.password || parsed.hash || parsed.search) throw new Error()
      clients.set(id, { id, label, redirectUri })
    }
    return clients
  } catch {
    throw new Error('AGENT_OAUTH_CLIENTS requires unique client IDs, labels and exact HTTPS or loopback callback URLs.')
  }
}

function reject(code: string, message: string) {
  return new RequestError(400, code, message)
}

function verifyScope(canvas: Canvas, scope: Scope) {
  if (scope === 'edit' && canvas.role !== 'owner' && canvas.role !== 'edit') {
    throw new RequestError(403, 'AGENT_SCOPE_DENIED', 'Choose a canvas where you can edit.')
  }
}

export function createAgentOAuth(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>, origin: () => URL,
  clients: Map<string, Client>, now = Date.now) {
  const resource = () => new URL('/api/v1/mcp', origin()).href
  const protectedResourcePath = '/.well-known/oauth-protected-resource/api/v1/mcp'
  const authorizationEndpoint = '/oauth/agent/authorize'
  const tokenEndpoint = '/oauth/agent/token'

  function requireClient(id: unknown) {
    const client = typeof id === 'string' ? clients.get(id) : undefined
    if (!client) throw reject('invalid_client', 'This OAuth client has not been registered.')
    return client
  }

  function checkResource(value: unknown) {
    if (value !== undefined && value !== null && value !== resource()) {
      throw reject('invalid_target', 'The requested OAuth resource is unavailable.')
    }
  }

  function transaction<T>(operation: () => T) {
    database.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      database.exec('COMMIT')
      return result
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }

  function begin(query: URLSearchParams, account: string | undefined) {
    const client = requireClient(query.get('client_id'))
    const scope = query.get('scope') ?? 'view'
    const challenge = query.get('code_challenge')
    const state = query.get('state') ?? ''
    checkResource(query.get('resource'))
    if (query.get('redirect_uri') !== client.redirectUri || query.get('response_type') !== 'code' ||
        query.get('code_challenge_method') !== 'S256' || !challenge || !/^[\w-]{43}$/.test(challenge) ||
        (scope !== 'view' && scope !== 'edit') || state.length > 512) {
      throw reject('invalid_request', 'Provide a registered redirect and a valid S256 authorization request.')
    }
    const time = now()
    const id = secret()
    database.prepare('DELETE FROM agent_oauth_requests WHERE expires_at <= ?').run(time)
    const request = database.prepare(`
      INSERT INTO agent_oauth_requests SELECT ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT count(*) FROM agent_oauth_requests) < 256
    `).run(id, client.id, client.redirectUri, state, challenge, scope, account ?? null, time + pendingLifetime)
    if (!request.changes) throw new RequestError(429, 'AGENT_OAUTH_LIMIT', 'Try the authorization request again in a few minutes.')
    return id
  }

  function consent(id: unknown, account: string) {
    if (typeof id !== 'string') throw reject('invalid_request', 'This authorization request is unavailable.')
    const request = database.prepare(`
      SELECT * FROM agent_oauth_requests WHERE id = ? AND expires_at > ? AND (account_id IS NULL OR account_id = ?)
    `).get(id, now(), account) as Consent | undefined
    if (!request) throw reject('invalid_request', 'This authorization request has expired or belongs to another account.')
    const client = requireClient(request.client_id)
    if (client.redirectUri !== request.redirect_uri) throw reject('invalid_request', 'The client redirect has changed.')
    return { request, client }
  }

  function bind(id: unknown, account: string) {
    return transaction(() => {
      const pending = consent(id, account)
      database.prepare('UPDATE agent_oauth_requests SET account_id = ? WHERE id = ? AND account_id IS NULL')
        .run(account, pending.request.id)
      return pending
    })
  }

  function decide(account: string, fields: Record<string, unknown>) {
    return transaction(() => {
      const { request } = consent(fields.request, account)
      if (request.account_id !== account) throw reject('invalid_request', 'Open the consent page before deciding.')
      const callback = new URL(request.redirect_uri)
      if (request.state) callback.searchParams.set('state', request.state)
      if (fields.decision === 'deny') callback.searchParams.set('error', 'access_denied')
      else if (fields.decision === 'approve' && typeof fields.canvas === 'string') {
        const canvas = canvases.getSummary(account, fields.canvas)
        verifyScope(canvas, request.scope)
        const code = secret()
        const time = now()
        database.prepare('DELETE FROM agent_oauth_codes WHERE expires_at <= ?').run(time)
        const stored = database.prepare(`
          INSERT INTO agent_oauth_codes SELECT ?, ?, ?, ?, ?, ?, ?, ?
          WHERE (SELECT count(*) FROM agent_oauth_codes) < 256
        `).run(sha(code).digest('hex'), request.client_id, request.redirect_uri, request.challenge,
          request.scope, account, canvas.id, time + pendingLifetime)
        if (!stored.changes) throw new RequestError(429, 'AGENT_OAUTH_LIMIT', 'Try authorizing the client again in a few minutes.')
        callback.searchParams.set('code', code)
      } else throw reject('invalid_request', 'Select a canvas and confirm your choice.')
      database.prepare('DELETE FROM agent_oauth_requests WHERE id = ?').run(request.id)
      return callback.href
    })
  }

  function issue(fields: Record<string, unknown>) {
    const client = requireClient(fields.client_id)
    checkResource(fields.resource)
    const time = now()
    const token = 'dd_agent_' + randomBytes(32).toString('hex')
    const refresh = secret()
    const invalid = () => reject('invalid_grant', 'This authorization code or refresh token is invalid, expired or revoked.')
    const digest = sha(token).digest('hex')
    const issued = transaction(() => {
      if (fields.grant_type === 'authorization_code') {
        if (!isProof(fields.code) || !isProof(fields.code_verifier) || fields.redirect_uri !== client.redirectUri) throw invalid()
        const codeDigest = sha(fields.code).digest('hex')
        const code = database.prepare(`
          SELECT * FROM agent_oauth_codes WHERE digest = ? AND client_id = ? AND redirect_uri = ? AND expires_at > ?
        `).get(codeDigest, client.id, client.redirectUri, time) as Code | undefined
        if (!code || sha(fields.code_verifier).digest('base64url') !== code.challenge) throw invalid()
        checkCurrentScope(code.account_id, code.canvas_id, code.scope)
        database.prepare(`
          DELETE FROM agent_grants WHERE account_id = ? AND expires_at <= ? AND NOT EXISTS (
            SELECT 1 FROM agent_oauth_refresh WHERE grant_id = agent_grants.id AND expires_at > ?
          )
        `).run(code.account_id, time, time)
        const id = randomUUID()
        const added = database.prepare(`
          INSERT INTO agent_grants (id, account_id, canvas_id, label, scope, token_digest, expires_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE (
            SELECT count(*) FROM agent_grants g LEFT JOIN agent_oauth_refresh r ON r.grant_id = g.id
            WHERE g.account_id = ? AND coalesce(r.expires_at, g.expires_at) > ?
          ) < 20
        `).run(id, code.account_id, code.canvas_id, client.label, code.scope, digest, time + accessLifetime, code.account_id, time)
        if (!added.changes) throw new RequestError(429, 'AGENT_GRANT_LIMIT', 'Revoke an existing connection before adding another.')
        database.prepare('INSERT INTO agent_oauth_refresh VALUES (?, ?, ?, ?)')
          .run(id, sha(refresh).digest('hex'), client.id, time + consentLifetime)
        database.prepare('DELETE FROM agent_oauth_codes WHERE digest = ?').run(codeDigest)
        return credentials(code.scope, accessLifetime)
      }
      if (fields.grant_type === 'refresh_token') {
        if (!isProof(fields.refresh_token)) throw invalid()
        const digestOfPrior = sha(fields.refresh_token).digest('hex')
        const prior = database.prepare(`
          SELECT r.grant_id, r.expires_at, g.account_id, g.canvas_id, g.scope
          FROM agent_oauth_refresh r JOIN agent_grants g ON g.id = r.grant_id
          WHERE r.digest = ? AND r.client_id = ? AND r.expires_at > ?
        `).get(digestOfPrior, client.id, time) as Refresh | undefined
        if (!prior) {
          const replay = database.prepare(`
            SELECT r.grant_id FROM agent_oauth_used_refresh u JOIN agent_oauth_refresh r ON r.grant_id = u.grant_id
            WHERE u.digest = ? AND r.client_id = ? AND r.expires_at > ?
          `).get(digestOfPrior, client.id, time)
          if (replay) database.prepare('DELETE FROM agent_grants WHERE id = ?').run(replay.grant_id!)
          return undefined
        }
        checkCurrentScope(prior.account_id, prior.canvas_id, prior.scope)
        const stored = database.prepare(`
          INSERT INTO agent_oauth_used_refresh SELECT ?, ?
          WHERE (SELECT count(*) FROM agent_oauth_used_refresh WHERE grant_id = ?) < 64
        `).run(digestOfPrior, prior.grant_id, prior.grant_id)
        if (!stored.changes) {
          database.prepare('DELETE FROM agent_grants WHERE id = ?').run(prior.grant_id)
          return undefined
        }
        const lifetime = Math.min(accessLifetime, prior.expires_at - time)
        database.prepare('UPDATE agent_grants SET token_digest = ?, expires_at = ? WHERE id = ?')
          .run(digest, time + lifetime, prior.grant_id)
        database.prepare('UPDATE agent_oauth_refresh SET digest = ? WHERE grant_id = ?')
          .run(sha(refresh).digest('hex'), prior.grant_id)
        return credentials(prior.scope, lifetime)
      }
      throw reject('unsupported_grant_type', 'Use an authorization code or refresh token.')
    })
    if (!issued) throw invalid()
    return issued

    function checkCurrentScope(account: string, canvas: string, scope: Scope) {
      try {
        verifyScope(canvases.getSummary(account, canvas), scope)
      } catch (error) {
        if (error instanceof RequestError) throw reject('invalid_grant', 'This consent no longer has access to the selected canvas.')
        throw error
      }
    }

    function credentials(scope: Scope, lifetime: number) {
      return { access_token: token, token_type: 'Bearer', refresh_token: refresh, expires_in: Math.floor(lifetime / 1000), scope }
    }
  }

  return { begin, bind, decide, issue, resource, protectedResourcePath, authorizationEndpoint, tokenEndpoint }
}
