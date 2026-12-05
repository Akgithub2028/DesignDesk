import { applyWorkspaceInvites, lockWorkspaceRecipient } from './workspaces.js'
import { randomBytes, randomUUID } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import { RequestError } from '../http.js'
import { sessionLifetimeMs, sessionTokenPattern } from '../session-cookies.js'
import { createPasswordChecks, credentials, digest, readAccountEmail } from '../passwords.js'

type Account = { id: string, email: string, name: string }
type StoredAccount = Account & { salt: string, password_hash: string }
const invitationAge = 48 * 60 * 60_000

export function createPostgresAccounts(pool: Sql, now = Date.now) {
  const { boundedDerive, passwordMatches } = createPasswordChecks()

  async function begin(transaction: TransactionSql, accountId: string, previousToken?: string) {
    const token = randomBytes(32).toString('hex')
    const time = now()
    const previous = previousToken && sessionTokenPattern.test(previousToken) ? digest(previousToken) : ''
    await transaction`
      DELETE FROM designdesk.sessions WHERE expires_at <= ${time} OR token_digest = ${previous}
    `
    await transaction`
      INSERT INTO designdesk.sessions (token_digest, account_id, expires_at)
      VALUES (${digest(token)}, ${accountId}, ${time + sessionLifetimeMs})
    `
    return token
  }

  return {
    async issueInvitation(recipient: string) {
      // Use the same email normalization and validation as the registration form.
      const email = readAccountEmail(recipient)
      const token = randomBytes(32).toString('hex')
      const issuedAt = now()
      await pool.begin(async transaction => {
        await transaction`DELETE FROM designdesk.signup_invitations WHERE expires_at <= ${issuedAt}`
        const rows = await transaction`
          INSERT INTO designdesk.signup_invitations (email, token_digest, expires_at)
          SELECT ${email}::text, ${digest(token)}, ${issuedAt + invitationAge}
          WHERE NOT EXISTS (SELECT 1 FROM designdesk.accounts WHERE email = ${email})
          ON CONFLICT (email) DO UPDATE SET token_digest = excluded.token_digest, expires_at = excluded.expires_at
          RETURNING email
        `
        if (!rows.length) throw new RequestError(409, 'INVITATION_UNAVAILABLE', 'The recipient already has an account.')
      })
      return token
    },

    async register(fields: Record<string, unknown>, address: string, previousToken?: string) {
      const { email, password } = credentials(fields)
      const name = typeof fields.name === 'string' ? fields.name.trim() : ''
      if (!name || name.length > 80 || password.length < 12) {
        throw new RequestError(422, 'INVALID_SIGNUP', 'Enter a name and a password of at least 12 characters.')
      }
      const invitation = typeof fields.invitation === 'string' ? fields.invitation.trim() : ''
      const salt = randomBytes(24).toString('hex')
      const hash = (await boundedDerive(password, salt, address)).toString('hex')
      const account = { id: randomUUID(), email, name }
      return pool.begin(async transaction => {
        await lockWorkspaceRecipient(transaction, email)
        const rows = sessionTokenPattern.test(invitation) ? await transaction`
          DELETE FROM designdesk.signup_invitations
          WHERE email = ${email} AND token_digest = ${digest(invitation)} AND expires_at > ${now()}
          RETURNING email
        ` : []
        if (!rows.length) {
          throw new RequestError(403, 'INVITATION_REQUIRED', 'Enter a valid invitation code for this email address.')
        }
        const inserted = await transaction`
          INSERT INTO designdesk.accounts (id, email, name, salt, password_hash, created_at)
          VALUES (${account.id}, ${email}, ${name}, ${salt}, ${hash}, ${now()})
          ON CONFLICT (email) DO NOTHING RETURNING id
        `
        if (!inserted.length) {
          throw new RequestError(409, 'SIGNUP_UNAVAILABLE', 'Could not create an account with these details.')
        }
        await applyWorkspaceInvites(transaction, account.id, email)
        return { account, token: await begin(transaction, account.id, previousToken) }
      })
    },

    async signIn(fields: Record<string, unknown>, address: string, previousToken?: string) {
      const { email, password } = credentials(fields)
      const [stored] = await pool<StoredAccount[]>`
        SELECT id, email, name, salt, password_hash FROM designdesk.accounts WHERE email = ${email}
      `
      const matches = await passwordMatches(stored, password, address)
      if (!stored || !matches) throw new RequestError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.')
      return pool.begin(async transaction => {
        const [account] = await transaction<Account[]>`
          SELECT id, email, name FROM designdesk.accounts AS a
          WHERE id = ${stored.id} AND password_hash = ${stored.password_hash}
            AND NOT EXISTS (SELECT 1 FROM designdesk.pending_email_verification WHERE account_id = a.id)
          FOR UPDATE
        `
        if (!account) throw new RequestError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.')
        return { account, token: await begin(transaction, account.id, previousToken) }
      })
    },

    async find(token: string | undefined) {
      if (!token || !sessionTokenPattern.test(token)) return undefined
      const [account] = await pool<Account[]>`
        SELECT a.id, a.email, a.name FROM designdesk.sessions AS s
        JOIN designdesk.accounts AS a ON a.id = s.account_id
        WHERE s.token_digest = ${digest(token)} AND s.expires_at > ${now()}
          AND NOT EXISTS (SELECT 1 FROM designdesk.pending_email_verification WHERE account_id = a.id)
      `
      return account
    },

    async signOut(token: string | undefined) {
      if (token && sessionTokenPattern.test(token)) {
        await pool`DELETE FROM designdesk.sessions WHERE token_digest = ${digest(token)}`
      }
    },
  }
}
