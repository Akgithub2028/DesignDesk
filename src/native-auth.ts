import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

const challengeAge = 5 * 60_000
const tokenAge = 60 * 60_000
const pollDelay = 5000
const embedAge = 60_000
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const random = () => randomBytes(32).toString('hex')
type NativeScope = 'browse' | 'read' | 'edit'

function expired() {
  return new RequestError(422, 'HANDOFF_EXPIRED', 'This sign-in request is invalid, expired or already used.')
}

export function createNativeAuth(database: DatabaseSync, now = Date.now) {
  const attempts = new Map<string, number>()
  const previews = new Map<string, { session: string, origin: string, expires: number, canvas: string, frame: string, revision: number }>()
  let windowEnd = 0

  function limitRequests(address: string) {
    const time = now()
    if (time >= windowEnd) {
      windowEnd = time + 60_000
      attempts.clear()
    }
    const count = attempts.get(address) ?? 0
    if (count >= 10 || (!count && attempts.size >= 1024)) {
      throw new RequestError(429, 'HANDOFF_LIMIT', 'Too many sign-in requests. Try again in a minute.')
    }
    attempts.set(address, count + 1)
  }

  function accessToken(authorization: string | undefined) {
    return /^Bearer ([a-f0-9]{64})$/i.exec(authorization ?? '')?.[1]
  }

  function sessionAccount(session: string) {
    return database.prepare(`
      SELECT a.id, a.email, a.name, s.scope FROM native_sessions AS s JOIN accounts AS a ON a.id = s.account_id
      WHERE s.token_digest = ? AND s.expires_at > ?
    `).get(session, now()) as { id: string, email: string, name: string, scope: NativeScope } | undefined
  }

  function session(authorization: string | undefined) {
    const token = accessToken(authorization)
    if (!token) return undefined
    const sessionDigest = digest(token)
    const current = sessionAccount(sessionDigest)
    if (!current) return undefined
    const { scope, ...account } = current
    return { account, sessionDigest, scope }
  }

  return {
    start(address: string, scope: unknown = 'browse') {
      if (scope !== 'browse' && scope !== 'read' && scope !== 'edit') {
        throw new RequestError(422, 'INVALID_NATIVE_SCOPE', 'Choose browse, read or edit access.')
      }
      limitRequests(address)
      const time = now()
      database.prepare('DELETE FROM native_challenges WHERE expires_at <= ?').run(time)
      database.prepare('DELETE FROM native_sessions WHERE expires_at <= ?').run(time)
      const proof = random()
      const code = randomBytes(5).toString('hex').toUpperCase()
      const row = database.prepare(`
        INSERT OR IGNORE INTO native_challenges (proof_digest, code_digest, expires_at, scope)
        SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM native_challenges) < 256
      `).run(digest(proof), digest(code), time + challengeAge, scope)
      if (!row.changes) throw new RequestError(429, 'HANDOFF_LIMIT', 'Too many sign-in requests. Try again shortly.')
      return { proof, code, scope, expiresIn: challengeAge / 1000, interval: pollDelay / 1000 }
    },

    approve(id: string, value: unknown, approval: unknown) {
      const code = typeof value === 'string' ? value.trim().toUpperCase() : ''
      if (!/^[A-F0-9]{10}$/.test(code)) throw expired()
      const scope = approval === 'read' || approval === 'edit' ? approval : 'browse'
      const time = now()
      const approved = database.prepare(`
        UPDATE native_challenges SET account_id = ?
        WHERE code_digest = ? AND expires_at > ? AND account_id IS NULL
          AND (scope = 'browse' OR scope = ? OR (scope = 'read' AND ? = 'edit'))
      `).run(id, digest(code), time, scope, scope)
      if (!approved.changes) {
        const pending = database.prepare('SELECT scope FROM native_challenges WHERE code_digest = ? AND expires_at > ? AND account_id IS NULL')
          .get(digest(code), time)
        if (pending) throw new RequestError(422, 'HANDOFF_SCOPE_REQUIRED', 'Approve the access requested by the trusted client or start a request with less access.')
        throw expired()
      }
    },

    exchange(value: unknown) {
      if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw expired()
      const proof = digest(value)
      const time = now()
      database.exec('BEGIN IMMEDIATE')
      try {
        const pending = database.prepare(`
          SELECT account_id, last_polled_at, scope FROM native_challenges WHERE proof_digest = ? AND expires_at > ?
        `).get(proof, time)
        if (!pending) throw expired()
        if (typeof pending.last_polled_at === 'number' && time - pending.last_polled_at < pollDelay) {
          throw new RequestError(429, 'HANDOFF_SLOW_DOWN', 'Wait before checking this sign-in request again.')
        }
        if (typeof pending.account_id !== 'string') {
          database.prepare('UPDATE native_challenges SET last_polled_at = ? WHERE proof_digest = ?').run(time, proof)
          database.exec('COMMIT')
          return null
        }
        const token = random()
        const scope = pending.scope as NativeScope
        database.prepare('INSERT INTO native_sessions (token_digest, account_id, expires_at, scope) VALUES (?, ?, ?, ?)')
          .run(digest(token), pending.account_id, time + tokenAge, scope)
        database.prepare('DELETE FROM native_challenges WHERE proof_digest = ?').run(proof)
        database.exec('COMMIT')
        return { token, scope, expiresIn: tokenAge / 1000 }
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },

    find(authorization: string | undefined) {
      return session(authorization)?.account
    },
    session,

    restrictToRead(sessionDigest: string) {
      const downgraded = database.prepare("UPDATE native_sessions SET scope = 'read' WHERE token_digest = ? AND scope = 'edit'")
        .run(sessionDigest)
      return { scope: downgraded.changes ? 'read' : sessionAccount(sessionDigest)?.scope }
    },

    grantPreview(authorization: string | undefined, origin: string, canvas: string, frame: string, revision: number) {
      const token = accessToken(authorization)
      const session = token && digest(token)
      if (!session || !sessionAccount(session)) {
        throw new RequestError(401, 'NATIVE_SESSION_REQUIRED', 'Connect your native client to continue.')
      }
      const time = now()
      for (const [key, grant] of previews) {
        if (grant.expires <= time) previews.delete(key)
      }
      if (previews.size >= 256 || [...previews.values()].filter(grant => grant.session === session).length >= 8) {
        throw new RequestError(429, 'HANDOFF_LIMIT', 'Finish the existing previews or try again in a minute.')
      }
      const grant = random()
      previews.set(digest(grant), { session, origin, expires: time + embedAge, canvas, frame, revision })
      return { grant, expiresIn: embedAge / 1000 }
    },

    redeemPreview(value: unknown, origin: string) {
      if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw expired()
      const key = digest(value)
      const grant = previews.get(key)
      if (!grant || grant.origin !== origin) throw expired()
      previews.delete(key)
      const account = grant.expires > now() && sessionAccount(grant.session)
      if (!account) throw expired()
      return { actor: account.id, canvas: grant.canvas, frame: grant.frame, revision: grant.revision }
    },

    end(authorization: string | undefined) {
      const token = accessToken(authorization)
      if (token) database.prepare('DELETE FROM native_sessions WHERE token_digest = ?').run(digest(token))
    },
  }
}
