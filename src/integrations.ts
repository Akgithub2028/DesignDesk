import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { writeTransaction } from './database.js'
import { RequestError } from './http.js'

const providers = {
  github: { label: 'GitHub', consent: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', scope: 'read:user' },
  linear: { label: 'Linear', consent: 'https://linear.app/oauth/authorize', token: 'https://api.linear.app/oauth/token', scope: 'read' },
} as const
type Provider = keyof typeof providers
type Client = { id: string, secret: string }
type Profile = { id: string, name: string, workspace?: string }
type Connection = { id: string, remote_id: string, display_name: string, workspace: string | null, credential: Uint8Array, expires_at: number | null }
type Session = { account: string, token: string }
const providerIDs = Object.keys(providers) as Provider[]
const lifetime = 300_000
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

export function readIntegrationConfig(values: NodeJS.ProcessEnv) {
  const clients = new Map<Provider, Client>()
  for (const provider of providerIDs) {
    const prefix = `INTEGRATION_${provider.toUpperCase()}_`
    const id = values[prefix + 'CLIENT_ID']?.trim(), secret = values[prefix + 'CLIENT_SECRET']?.trim()
    if (!id && !secret) continue
    if (!id || !secret) throw new Error(`${prefix}CLIENT_ID and ${prefix}CLIENT_SECRET are required together.`)
    clients.set(provider, { id, secret })
  }
  const key = values.INTEGRATION_KEY
  if ((key || clients.size) && !/^[0-9a-f]{64}$/i.test(key ?? '')) {
    throw new Error('INTEGRATION_KEY must contain 32 hexadecimal bytes.')
  }
  const linearWebhookSecret = values.INTEGRATION_LINEAR_WEBHOOK_SECRET?.trim() || undefined
  if (linearWebhookSecret && (!clients.has('linear') || linearWebhookSecret.length < 24 || linearWebhookSecret.length > 256)) {
    throw new Error('A Linear webhook secret must contain 24–256 characters and requires a Linear OAuth client.')
  }
  const linearAppToken = values.INTEGRATION_LINEAR_APP_TOKEN?.trim() || undefined
  if (linearAppToken && (!linearWebhookSecret || !/^[!\x23-\x7e]{1,4096}$/.test(linearAppToken))) {
    throw new Error('A Linear app token requires configured webhook verification and must use a valid Bearer token format.')
  }
  return { clients, key: key ? Buffer.from(key, 'hex') : undefined, linearWebhookSecret, linearAppToken }
}

function providerID(value: unknown) {
  const provider = providerIDs.find(id => value === id)
  if (!provider) throw new RequestError(404, 'INTEGRATION_UNAVAILABLE', 'This provider is unavailable.')
  return provider
}

function invalidCallback() {
  return new RequestError(400, 'INTEGRATION_CALLBACK_INVALID', 'Start provider consent again from your current DesignDesk session.')
}

function unavailable() {
  return new RequestError(502, 'INTEGRATION_PROVIDER_UNAVAILABLE', 'The provider did not return a usable response. Try connecting again.')
}

export function createIntegrations(database: DatabaseSync, config: ReturnType<typeof readIntegrationConfig>,
  origin: () => URL, fetchProvider = fetch, now = Date.now) {
  let activeRequests = 0
  const connection = (account: string, provider: Provider) => database.prepare(`SELECT id, remote_id, display_name, workspace, credential, expires_at
    FROM integration_connections WHERE account_id = ? AND provider = ?`).get(account, provider) as Connection | undefined
  const binding = (session: Session) => digest(JSON.stringify([session.token, origin().origin]))
  const callback = (provider: Provider) => new URL(`/auth/integrations/${provider}/callback`, origin()).href

  async function providerJson(endpoint: string, options: RequestInit) {
    if (activeRequests >= 6) throw new RequestError(503, 'INTEGRATION_BUSY', 'Provider connections are busy. Try again shortly.')
    activeRequests++
    try {
      const reply = await fetchProvider(endpoint, { ...options, redirect: 'error', signal: AbortSignal.timeout(8_000) })
      if (!reply.ok || !reply.body) {
        await reply.body?.cancel()
        throw unavailable()
      }
      const chunks: Uint8Array[] = []
      let bytes = 0
      for await (const chunk of reply.body) {
        bytes += chunk.length
        if (bytes > 64 * 1024) throw unavailable()
        chunks.push(chunk)
      }
      return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'))
    } catch {
      throw unavailable()
    } finally {
      activeRequests--
    }
  }

  function keyContext(account: string, provider: Provider, id: string) {
    return Buffer.from(JSON.stringify(['integration', account, provider, id]))
  }

  function encrypt(account: string, provider: Provider, id: string, token: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', config.key!, iv).setAAD(keyContext(account, provider, id))
    const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
  }

  function decrypt(account: string, provider: Provider, row: Connection) {
    const encrypted = Buffer.from(row.credential)
    try {
      const decipher = createDecipheriv('aes-256-gcm', config.key!, encrypted.subarray(0, 12))
        .setAAD(keyContext(account, provider, row.id)).setAuthTag(encrypted.subarray(12, 28))
      return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8')
    } catch {
      throw new RequestError(409, 'INTEGRATION_RECONNECT_REQUIRED', 'Reconnect this provider account.')
    }
  }

  async function readProfile(provider: Provider, token: string): Promise<Profile> {
    const headers = { accept: 'application/json', authorization: `Bearer ${token}` }
    if (provider === 'github') {
      const user = await providerJson('https://api.github.com/user', { headers: {
        ...headers, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'DesignDesk',
      } })
      if (!Number.isSafeInteger(user?.id) || typeof user?.login !== 'string' || !user.login || user.login.length > 120) throw unavailable()
      return { id: String(user.id), name: user.login }
    }
    const response = await providerJson('https://api.linear.app/graphql', {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'query DesignDeskProfile { viewer { id name organization { name } } }' }),
    })
    const user = response?.data?.viewer
    if (response?.errors || typeof user?.id !== 'string' || !user.id || user.id.length > 120 ||
        typeof user.name !== 'string' || !user.name || user.name.length > 120) throw unavailable()
    const workspace = user.organization?.name
    return { id: user.id, name: user.name, workspace: typeof workspace === 'string' ? workspace.slice(0, 120) : undefined }
  }

  function list(account: string) {
    return providerIDs.map(provider => {
      const row = connection(account, provider)
      const enabled = config.clients.has(provider)
      const connected = enabled && Boolean(row && (row.expires_at === null || row.expires_at > now()))
      return { provider, label: providers[provider].label, enabled, connected,
        account: row ? { id: row.remote_id, name: row.display_name, workspace: row.workspace } : null,
        actions: connected ? ['profile'] : [] }
    })
  }

  function start(session: Session, value: unknown) {
    const provider = providerID(value), client = config.clients.get(provider)
    if (!client) throw new RequestError(503, 'INTEGRATION_DISABLED', 'This provider is not configured.')
    const state = randomBytes(32).toString('base64url'), verifier = randomBytes(32).toString('base64url')
    writeTransaction(database, () => {
      database.prepare('DELETE FROM integration_attempts WHERE expires_at <= ? OR (account_id = ? AND provider = ?)')
        .run(now(), session.account, provider)
      database.prepare(`INSERT INTO integration_attempts (state, account_id, provider, binding, verifier, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(digest(state), session.account, provider, binding(session), verifier, now() + lifetime)
    })
    const destination = new URL(providers[provider].consent)
    destination.search = new URLSearchParams({ client_id: client.id, response_type: 'code', redirect_uri: callback(provider),
      scope: providers[provider].scope, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256' }).toString()
    return destination.href
  }

  async function complete(session: Session, value: unknown, params: URLSearchParams, currentSession: () => boolean) {
    const provider = providerID(value), client = config.clients.get(provider)
    const state = params.get('state'), code = params.get('code')
    if (!client || !state || !/^[\w-]{43}$/.test(state) || params.getAll('state').length !== 1) throw invalidCallback()
    const hash = digest(state)
    const request = database.prepare(`UPDATE integration_attempts SET claimed = 1 WHERE state = ? AND account_id = ?
      AND provider = ? AND binding = ? AND expires_at > ? AND claimed = 0 RETURNING verifier`)
      .get(hash, session.account, provider, binding(session), now())
    if (!request || typeof request.verifier !== 'string') throw invalidCallback()
    try {
      if (params.has('error') || !code || code.length > 2048 || params.getAll('code').length !== 1) throw invalidCallback()
      const token = await providerJson(providers[provider].token, { method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callback(provider),
          client_id: client.id, client_secret: client.secret, code_verifier: request.verifier }) })
      if (typeof token?.access_token !== 'string' || !/^[!\x23-\x7e]{1,4096}$/.test(token.access_token) ||
          typeof token.token_type !== 'string' || token.token_type.toLowerCase() !== 'bearer') throw unavailable()
      const profile = await readProfile(provider, token.access_token)
      const expires = token.expires_in === undefined ? null : Number(token.expires_in)
      if (expires !== null && (!Number.isSafeInteger(expires) || expires < 1 || expires > 31_536_000)) throw unavailable()
      writeTransaction(database, () => {
        if (!currentSession() || !database.prepare('SELECT 1 FROM integration_attempts WHERE state = ? AND expires_at > ?').get(hash, now())) {
          throw invalidCallback()
        }
        const id = randomUUID()
        if (provider === 'linear') database.prepare('DELETE FROM linear_team_access WHERE account_id = ?').run(session.account)
        database.prepare(`INSERT INTO integration_connections VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(account_id, provider) DO UPDATE SET id = excluded.id, remote_id = excluded.remote_id,
          display_name = excluded.display_name, workspace = excluded.workspace, credential = excluded.credential, expires_at = excluded.expires_at`)
          .run(id, session.account, provider, profile.id, profile.name, profile.workspace ?? null,
            encrypt(session.account, provider, id, token.access_token), expires === null ? null : now() + expires * 1000)
      })
    } finally {
      database.prepare('DELETE FROM integration_attempts WHERE state = ?').run(hash)
    }
  }

  function disconnect(account: string, value: unknown) {
    const provider = providerID(value)
    writeTransaction(database, () => {
      database.prepare('DELETE FROM integration_attempts WHERE account_id = ? AND provider = ?').run(account, provider)
      database.prepare('DELETE FROM integration_connections WHERE account_id = ? AND provider = ?').run(account, provider)
    })
  }

  async function profile(account: string, value: unknown, currentSession: () => boolean) {
    const provider = providerID(value), row = connection(account, provider)
    if (!config.clients.has(provider) || !row || row.expires_at !== null && row.expires_at <= now()) {
      throw new RequestError(409, 'INTEGRATION_RECONNECT_REQUIRED', 'Connect this provider before using its actions.')
    }
    const result = await readProfile(provider, decrypt(account, provider, row))
    if (!currentSession() || connection(account, provider)?.id !== row.id) throw invalidCallback()
    return result
  }

  function linearConnection(account: string) {
    const row = connection(account, 'linear')
    if (!config.clients.has('linear') || !row || row.expires_at !== null && row.expires_at <= now()) return undefined
    return { id: row.id, actor: row.remote_id }
  }

  async function linearContext(account: string, selection: { issue: string } | { team: string }, current: () => boolean) {
    const active = linearConnection(account)
    const row = connection(account, 'linear')
    if (!active || !row) throw new RequestError(409, 'INTEGRATION_RECONNECT_REQUIRED', 'Connect Linear before using this action.')
    const issue = 'issue' in selection
    const response = await providerJson('https://api.linear.app/graphql', {
      method: 'POST', headers: { authorization: `Bearer ${decrypt(account, 'linear', row)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: issue
        ? 'query DesignDeskIssue($id: String!) { viewer { id organization { id } } issue(id: $id) { id title identifier description url team { id } } }'
        : 'query DesignDeskTeam($id: String!) { viewer { id organization { id } } team(id: $id) { id name } }',
      variables: { id: issue ? selection.issue : selection.team } }),
    })
    if (!current() || linearConnection(account)?.id !== active.id) throw invalidCallback()
    const data = response?.data
    if (response?.errors || data?.viewer?.id !== active.actor || typeof data.viewer.organization?.id !== 'string') {
      throw new RequestError(404, 'LINEAR_CONTEXT_UNAVAILABLE', 'Linear could not confirm access to this issue or team.')
    }
    return { connection: active.id, actor: active.actor, organization: data.viewer.organization.id as string,
      issue: data.issue, team: data.team }
  }

  async function linearActivity(scope: { organization: string, app: string, session: string, issue: string, activity: string },
    write: { content: { type: 'thought' | 'response' | 'error', body: string }, reserve: () => boolean } | undefined,
    current: () => boolean) {
    const token = config.linearAppToken
    if (!token) return false
    const request = (query: string, variables: Record<string, unknown>) => providerJson('https://api.linear.app/graphql', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }),
    })
    const check = await request('query DesignDeskSession($id: String!) { viewer { id organization { id } } agentSession(id: $id) { id appUser { id } issue { id } } }',
      { id: scope.session })
    const view = check?.data?.viewer, session = check?.data?.agentSession
    if (check?.errors || !current() || view?.id !== scope.app || view.organization?.id !== scope.organization ||
        session?.id !== scope.session || session.appUser?.id !== scope.app || session.issue?.id !== scope.issue) return false
    if (!write) {
      const result = await request('query DesignDeskActivity($id: String!) { agentActivity(id: $id) { id agentSession { id } } }', { id: scope.activity })
      return !result?.errors && result?.data?.agentActivity?.id === scope.activity &&
        result.data.agentActivity.agentSession?.id === scope.session
    }
    if (!write.reserve()) return false
    const result = await request('mutation DesignDeskActivity($input: AgentActivityCreateInput!) { agentActivityCreate(input: $input) { success agentActivity { id } } }',
      { input: { id: scope.activity, agentSessionId: scope.session, content: write.content } })
    return !result?.errors && result?.data?.agentActivityCreate?.success === true && result.data.agentActivityCreate.agentActivity?.id === scope.activity
  }

  return { list, start, complete, disconnect, profile, linearConnection, linearContext, linearActivity }
}
