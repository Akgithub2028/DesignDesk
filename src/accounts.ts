import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Config } from './config.js'
import { RequestError } from './http.js'

const sessionAge = 7 * 24 * 60 * 60
type Account = { id: string, email: string, name: string }
type Credentials = Account & { salt: string, password_hash: string }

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

export function createAccounts(database: DatabaseSync, config: Config) {
  let activeChecks = 0
  const attempts = new Map<string, number>()
  let windowEndsAt = 0

  async function boundedDerive(password: string, salt: string, address: string) {
    if (Date.now() >= windowEndsAt) {
      attempts.clear()
      windowEndsAt = Date.now() + 60_000
    }
    const used = attempts.get(address) ?? 0
    if (activeChecks >= 4 || used >= 20 || (!used && attempts.size >= 4096)) {
      throw new RequestError(429, 'AUTH_BUSY', 'Too many attempts. Try again in a minute.')
    }
    attempts.set(address, used + 1)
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

  return {
    async register(fields: Record<string, unknown>, address: string) {
      if (!config.passwordSignup) {
        throw new RequestError(403, 'SIGNUP_DISABLED', 'Account creation is disabled.')
      }
      const { email, password } = credentials(fields)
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
      const result = database.prepare(`
        INSERT INTO accounts (id, email, name, salt, password_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING
      `).run(account.id, email, name, salt, hash.toString('hex'), Date.now())
      if (result.changes !== 1) {
        throw new RequestError(409, 'SIGNUP_UNAVAILABLE', 'Could not create an account with these details.')
      }
      return account
    },

    async signIn(fields: Record<string, unknown>, address: string) {
      const { email, password } = credentials(fields)
      const stored = database.prepare('SELECT * FROM accounts WHERE email = ?').get(email) as Credentials | undefined
      const key = await boundedDerive(password, stored?.salt ?? 'missing-account', address)
      const matches = timingSafeEqual(key, stored ? Buffer.from(stored.password_hash, 'hex') : Buffer.alloc(64))
      if (!stored || !matches) throw new RequestError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.')
      return { id: stored.id, email: stored.email, name: stored.name }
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
