import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Config } from './config.js'
import { RequestError } from './http.js'
import { applyVerifiedWorkspaceInvites } from './workspaces.js'

const sessionAge = 7 * 24 * 60 * 60
type Account = { id: string, email: string, name: string }
type Credentials = Account & { salt: string, password_hash: string }
const verificationLifetime = 30 * 60_000
const resetLifetime = 30 * 60_000
const resendDelay = 60_000
const mailbox = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

function credentials(fields: Record<string, unknown>) {
  const email = typeof fields.email === 'string' ? fields.email.trim().toLowerCase() : ''
  const password = typeof fields.password === 'string' ? fields.password : ''
  if (email.length > 254 || !/^[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) {
    throw new RequestError(422, 'INVALID_EMAIL', 'Enter a valid email address.')
  }
  if (!password || Buffer.byteLength(password) > 256) {
    throw new RequestError(422, 'INVALID_PASSWORD', 'Enter a password of at most 256 bytes.')
  }
  return { email, password }
}

export function createAccounts(database: DatabaseSync, config: Config, now = Date.now,
  signupEnabled = () => config.passwordSignup, enrollVerified?: (actor: string) => void) {
  let activeChecks = 0
  const attempts = new Map<string, number>()
  let windowEndsAt = 0

  function countAttempt(address: string) {
    if (Date.now() >= windowEndsAt) {
      attempts.clear()
      windowEndsAt = Date.now() + 60_000
    }
    const used = attempts.get(address) ?? 0
    if (activeChecks >= 4 || used >= 20 || (!used && attempts.size >= 4096)) {
      throw new RequestError(429, 'AUTH_BUSY', 'Too many attempts. Try again in a minute.')
    }
    attempts.set(address, used + 1)
  }

  async function boundedDerive(password: string, salt: string, address: string) {
    countAttempt(address)
    activeChecks++
    try {
      return await derive(password, salt)
    } finally {
      activeChecks--
    }
  }

  const cookieName = config.origin.protocol === 'https:' ? '__Host-designdesk' : 'designdesk'
  function sessionCookie(token: string, maxAge: number) {
    const secure = config.origin.protocol === 'https:' ? '; Secure' : ''
    return `${cookieName}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`
  }

  async function passwordMatches(stored: Credentials | undefined, password: string, address: string) {
    const key = await boundedDerive(password, stored?.salt ?? 'missing-account', address)
    return timingSafeEqual(key, stored ? Buffer.from(stored.password_hash, 'hex') : Buffer.alloc(64))
  }

  function expiredVerification() {
    return new RequestError(422, 'VERIFICATION_EXPIRED', 'This verification link is expired or has already been used.')
  }

  function hasPasswordReset(proof: string | undefined) {
    return Boolean(proof && database.prepare(`
      SELECT 1 FROM password_resets WHERE token_digest = ? AND issued_at > ?
    `).get(digest(proof), now() - resetLifetime))
  }

  function expiredReset() {
    return new RequestError(422, 'RESET_EXPIRED', 'This reset link has expired or already been used.')
  }

  return {
    issuePasswordReset(value: unknown, address: string) {
      countAttempt(address)
      const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
      if (email.length > 254 || !mailbox.test(email)) return undefined
      const issued = now()
      const proof = randomBytes(32).toString('hex')
      const reset = database.prepare(`
        INSERT INTO password_resets (account_id, token_digest, issued_at)
        SELECT id, ?, ? FROM accounts WHERE email = ? AND email_verified_at IS NOT NULL
        ON CONFLICT(account_id) DO UPDATE SET token_digest = excluded.token_digest, issued_at = excluded.issued_at
        WHERE password_resets.issued_at <= ?
        RETURNING account_id
      `).get(digest(proof), issued, email, issued - resendDelay)
      return reset ? { email, proof } : undefined
    },

    hasPasswordReset,

    async resetPassword(proof: string | undefined, value: unknown, address: string) {
      if (!proof || !hasPasswordReset(proof)) throw expiredReset()
      if (typeof value !== 'string' || value.length < 12 || Buffer.byteLength(value) > 256) {
        throw new RequestError(422, 'INVALID_PASSWORD', 'Use at least 12 characters and at most 256 bytes.')
      }
      const salt = randomBytes(24).toString('hex')
      const hash = await boundedDerive(value, salt, address)
      database.exec('BEGIN IMMEDIATE')
      try {
        const reset = database.prepare(`
          DELETE FROM password_resets WHERE token_digest = ? AND issued_at > ? RETURNING account_id
        `).get(digest(proof), now() - resetLifetime) as { account_id: string } | undefined
        if (!reset) throw expiredReset()
        database.prepare('UPDATE accounts SET salt = ?, password_hash = ? WHERE id = ?')
          .run(salt, hash.toString('hex'), reset.account_id)
        for (const table of ['sessions', 'native_sessions', 'native_challenges']) {
          database.prepare(`DELETE FROM ${table} WHERE account_id = ?`).run(reset.account_id)
        }
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },

    issueVerification(accountId: string) {
      const issued = now()
      const proof = randomBytes(32).toString('hex')
      const pending = database.prepare(`
        UPDATE pending_email_verification SET token_digest = ?, issued_at = ?
        WHERE account_id = ? AND (issued_at IS NULL OR issued_at <= ?) RETURNING account_id
      `).get(digest(proof), issued, accountId, issued - resendDelay)
      return pending ? proof : undefined
    },

    hasVerification(proof: string | undefined) {
      if (!proof) return false
      return Boolean(database.prepare(`
        SELECT 1 FROM pending_email_verification WHERE token_digest = ? AND issued_at > ?
      `).get(digest(proof), now() - verificationLifetime))
    },

    async verify(proof: string | undefined, password: unknown, address: string) {
      if (!proof) throw expiredVerification()
      if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 256) {
        throw new RequestError(422, 'INVALID_PASSWORD', 'Enter your account password.')
      }
      const tokenDigest = digest(proof)
      const pending = database.prepare(`
        SELECT a.id, a.email, a.name, a.salt, a.password_hash, p.return_path
        FROM pending_email_verification AS p JOIN accounts AS a ON a.id = p.account_id
        WHERE p.token_digest = ? AND p.issued_at > ?
      `).get(tokenDigest, now() - verificationLifetime) as (Credentials & { return_path: string }) | undefined
      if (!pending) throw expiredVerification()
      if (!await passwordMatches(pending, password, address)) {
        throw new RequestError(401, 'INVALID_CREDENTIALS', 'Password is incorrect.')
      }

      const verifiedAt = now()
      database.exec('BEGIN IMMEDIATE')
      try {
        const result = database.prepare(`
          DELETE FROM pending_email_verification WHERE token_digest = ? AND issued_at > ?
        `).run(tokenDigest, verifiedAt - verificationLifetime)
        if (!result.changes) throw expiredVerification()
        database.prepare('UPDATE accounts SET email_verified_at = ? WHERE id = ?').run(verifiedAt, pending.id)
        applyVerifiedWorkspaceInvites(database, pending.id, pending.email)
        enrollVerified?.(pending.id)
        database.exec('COMMIT')
        return { id: pending.id, next: pending.return_path }
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },

    async register(fields: Record<string, unknown>, address: string, verificationNext?: string) {
      if (!signupEnabled()) {
        throw new RequestError(403, 'SIGNUP_DISABLED', 'Account creation is disabled.')
      }
      const { email, password } = credentials(fields)
      if (verificationNext !== undefined && !mailbox.test(email)) {
        throw new RequestError(422, 'INVALID_EMAIL', 'Enter a single email address.')
      }
      const name = typeof fields.name === 'string' ? fields.name.trim() : ''
      if (name.length < 1 || name.length > 80 || password.length < 12) {
        throw new RequestError(422, 'INVALID_SIGNUP', 'Enter a name and a password of at least 12 characters.')
      }
      if (config.signupDomains.size && !config.signupDomains.has(email.split('@')[1] ?? '')) {
        throw new RequestError(403, 'SIGNUP_DOMAIN', 'This email domain is not eligible.')
      }
      const salt = randomBytes(24).toString('hex')
      const hash = await boundedDerive(password, salt, address)
      const account = { id: randomUUID(), email, name }
      database.exec('BEGIN IMMEDIATE')
      try {
        if (!signupEnabled()) throw new RequestError(403, 'SIGNUP_DISABLED', 'Account creation is disabled.')
        const result = database.prepare(`
          INSERT INTO accounts (id, email, name, salt, password_hash, created_at)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING
        `).run(account.id, email, name, salt, hash.toString('hex'), Date.now())
        if (result.changes !== 1) {
          throw new RequestError(409, 'SIGNUP_UNAVAILABLE', 'Could not create an account with these details.')
        }
        if (verificationNext !== undefined) {
          database.prepare('INSERT INTO pending_email_verification (account_id, return_path) VALUES (?, ?)')
            .run(account.id, verificationNext)
        }
        database.exec('COMMIT')
        return { ...account, verificationNext }
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },

    async signIn(fields: Record<string, unknown>, address: string) {
      const { email, password } = credentials(fields)
      const stored = database.prepare(`
        SELECT a.id, a.email, a.name, a.salt, a.password_hash
        FROM accounts AS a
        WHERE a.email = ?
      `).get(email) as Credentials | undefined
      const matches = await passwordMatches(stored, password, address)
      // Password recovery can rotate the credential while scrypt is running.
      if (!stored || !matches || !database.prepare('SELECT 1 FROM accounts WHERE id = ? AND password_hash = ?')
        .get(stored.id, stored.password_hash)) {
        throw new RequestError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.')
      }
      // Look up pending state after the asynchronous password check, in case a concurrent request verified it.
      const pending = database.prepare('SELECT return_path FROM pending_email_verification WHERE account_id = ?')
        .get(stored.id)
      return {
        id: stored.id, email: stored.email, name: stored.name,
        verificationNext: typeof pending?.return_path === 'string' ? pending.return_path : undefined,
      }
    },

    token(cookie: string | undefined) {
      const value = cookie?.split(';').map(part => part.trim())
        .find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
      return value && /^[a-f0-9]{64}$/.test(value) ? value : undefined
    },

    find(token: string | undefined) {
      if (!token) return undefined
      return database.prepare(`
        SELECT a.id, a.email, a.name FROM sessions AS s
        JOIN accounts AS a ON a.id = s.account_id
        WHERE s.token_digest = ? AND s.expires_at > ?
          AND NOT EXISTS (SELECT 1 FROM pending_email_verification WHERE account_id = a.id)
      `).get(digest(token), Date.now()) as Account | undefined
    },

    begin(accountId: string, previousToken: string | undefined) {
      const token = randomBytes(32).toString('hex')
      const now = Date.now()
      database.exec('BEGIN IMMEDIATE')
      try {
        database.prepare('DELETE FROM sessions WHERE expires_at <= ? OR token_digest = ?')
          .run(now, previousToken ? digest(previousToken) : '')
        database.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), accountId, now + sessionAge * 1000)
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
      return sessionCookie(token, sessionAge)
    },

    end(token: string | undefined) {
      if (token) database.prepare('DELETE FROM sessions WHERE token_digest = ?').run(digest(token))
      return sessionCookie('', 0)
    },
  }
}
