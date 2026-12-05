import { createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { RequestError } from './http.js'

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function readAccountEmail(value: unknown) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) {
    throw new RequestError(422, 'INVALID_EMAIL', 'Enter a valid email address.')
  }
  return email
}

export function credentials(fields: Record<string, unknown>) {
  const email = readAccountEmail(fields.email)
  const password = typeof fields.password === 'string' ? fields.password : ''
  if (!password || Buffer.byteLength(password) > 256) {
    throw new RequestError(422, 'INVALID_PASSWORD', 'Enter a password of at most 256 bytes.')
  }
  return { email, password }
}

export function createPasswordChecks() {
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

  async function passwordMatches(stored: { salt: string, password_hash: string } | undefined, password: string, address: string) {
    const key = await boundedDerive(password, stored?.salt ?? 'missing-account', address)
    return timingSafeEqual(key, stored ? Buffer.from(stored.password_hash, 'hex') : Buffer.alloc(64))
  }

  return { boundedDerive, countAttempt, passwordMatches }
}
