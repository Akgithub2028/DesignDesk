import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import * as oidc from 'openid-client'
import type { Config } from './config.js'
import { RequestError } from './http.js'
import { applyVerifiedWorkspaceInvites } from './workspaces.js'

const lifetime = 5 * 60_000
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const secret = () => randomBytes(32).toString('hex')
type Flow = { binding: string, verifier: string, nonce: string, next: string, account_id: string | null, session_digest: string | null }
type Identity = { issuer: string, subject: string, email: string }

function unavailable() {
  return new RequestError(422, 'OIDC_IDENTITY_UNAVAILABLE', 'This provider identity could not be used. Sign in with your password to connect an eligible identity.')
}

export function createOidc(database: DatabaseSync, app: Config, now = Date.now, fetchProvider?: oidc.CustomFetch) {
  const settings = app.oidc
  if (!settings) return undefined
  const { issuer, clientId, clientSecret } = settings
  let connection: Promise<oidc.Configuration> | undefined
  function discover() {
    connection ??= oidc.discovery(issuer, clientId, clientSecret, undefined, {
      timeout: 5,
      [oidc.customFetch]: fetchProvider,
      execute: [oidc.enableNonRepudiationChecks],
    }).catch(error => {
      connection = undefined
      throw error
    })
    return connection
  }
  const callback = () => new URL('/auth/oidc/callback', app.origin)

  return {
    async start(next: string, session?: { id: string, token: string }) {
      const state = secret()
      const binding = secret()
      const verifier = oidc.randomPKCECodeVerifier()
      const nonce = oidc.randomNonce()
      let location: URL
      try {
        location = oidc.buildAuthorizationUrl(await discover(), {
          redirect_uri: callback().href, scope: 'openid email', state, nonce,
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
        })
      } catch {
        throw new RequestError(503, 'OIDC_UNAVAILABLE', 'The identity provider is temporarily unavailable.')
      }
      const issued = now()
      database.prepare('DELETE FROM oidc_flows WHERE expires_at <= ?').run(issued)
      const result = database.prepare(`
        INSERT INTO oidc_flows SELECT ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT count(*) FROM oidc_flows) < 1024
      `).run(hash(state), hash(binding), verifier, nonce, next, session?.id ?? null, session ? hash(session.token) : null, issued + lifetime)
      if (!result.changes) throw new RequestError(429, 'OIDC_BUSY', 'Too many sign-in attempts. Try again shortly.')
      return { location, binding }
    },

    async complete(query: string, binding: string | undefined, token: string | undefined) {
      const url = callback()
      url.search = query
      const state = url.searchParams.get('state')
      if (!state || !binding || !/^[a-f0-9]{64}$/.test(state)) throw unavailable()
      const flow = database.prepare(`
        DELETE FROM oidc_flows WHERE state_digest = ? AND binding = ? AND expires_at > ?
          AND (session_digest IS NULL OR session_digest = ?) RETURNING *
      `).get(hash(state), hash(binding), now(), token ? hash(token) : null) as Flow | undefined
      if (!flow) throw unavailable()

      let identity: Identity
      try {
        const tokens = await oidc.authorizationCodeGrant(await discover(), url, {
          pkceCodeVerifier: flow.verifier, expectedState: state, expectedNonce: flow.nonce, idTokenExpected: true,
        })
        const claims = tokens.claims()
        if (!claims || claims.email_verified !== true || typeof claims.email !== 'string') throw unavailable()
        const email = claims.email.trim().toLowerCase()
        if (email.length > 254 || !/^[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) throw unavailable()
        identity = { issuer: claims.iss, subject: claims.sub, email }
      } catch {
        throw unavailable()
      }
      database.exec('BEGIN IMMEDIATE')
      try {
        const linked = database.prepare(`
          SELECT a.id, a.email FROM oidc_identities AS i JOIN accounts AS a ON a.id = i.account_id
          WHERE i.issuer = ? AND i.subject = ?
        `).get(identity.issuer, identity.subject)
        if (flow.account_id) {
          const session = database.prepare(`
            SELECT a.email FROM sessions AS s JOIN accounts AS a ON a.id = s.account_id
            WHERE s.account_id = ? AND s.token_digest = ? AND s.expires_at > ?
          `).get(flow.account_id, flow.session_digest, Date.now())
          if (session?.email !== identity.email || (linked && linked.id !== flow.account_id)) throw unavailable()
          database.prepare('INSERT INTO oidc_identities (issuer, subject, account_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
            .run(identity.issuer, identity.subject, flow.account_id)
          database.prepare('UPDATE accounts SET email_verified_at = coalesce(email_verified_at, ?) WHERE id = ?')
            .run(now(), flow.account_id)
          applyVerifiedWorkspaceInvites(database, flow.account_id, identity.email)
        } else if (!linked || linked.email !== identity.email) {
          throw unavailable()
        }
        if (!flow.account_id) {
          database.prepare('UPDATE oidc_identities SET last_signin_at = ? WHERE issuer = ? AND subject = ?')
            .run(now(), identity.issuer, identity.subject)
        }
        const id = flow.account_id ?? String(linked!.id)
        database.exec('COMMIT')
        return { id, next: flow.next }
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
  }
}
