import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Config } from './config.js'
import { RequestError } from './http.js'
import { applyVerifiedWorkspaceInvites } from './workspaces.js'
import { requireWorkspaceBillingClosed } from './workspace-entitlements.js'

const minute = 60_000
const digest = (proof: string) => createHash('sha256').update(proof).digest('hex')
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')

export function createProfiles(database: DatabaseSync, config: Config, now = Date.now) {
  const pending = (id: string, proof: string | undefined) => proof
    ? database.prepare(`
      SELECT new_email FROM pending_email_changes WHERE account_id = ? AND token_digest = ? AND issued_at > ?
    `).get(id, digest(proof), now() - 30 * minute)?.new_email as string | undefined
    : undefined

  function requireAvailableEmail(email: string) {
    if (database.prepare('SELECT 1 FROM accounts WHERE email = ?').get(email)) {
      throw new RequestError(409, 'EMAIL_UNAVAILABLE', 'That email address is unavailable.')
    }
  }

  return {
    avatar(id: string) {
      return database.prepare('SELECT avatar FROM accounts WHERE id = ?').get(id)?.avatar as Uint8Array | null
    },

    updateName(id: string, value: unknown) {
      const name = typeof value === 'string' ? value.trim() : ''
      if (!name || name.length > 80) throw new RequestError(422, 'INVALID_NAME', 'Enter a name of 1–80 characters.')
      database.prepare('UPDATE accounts SET name = ? WHERE id = ?').run(name, id)
    },

    setAvatar(id: string, bytes: Buffer | null) {
      if (bytes) {
        if (bytes.length > 128 * 1024 || bytes.length < 45 || !bytes.subarray(0, 8).equals(pngSignature) ||
            bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
            bytes.readUInt32BE(16) < 1 || bytes.readUInt32BE(16) > 512 ||
            bytes.readUInt32BE(20) < 1 || bytes.readUInt32BE(20) > 512 ||
            bytes.subarray(-12).toString('hex') !== '0000000049454e44ae426082') {
          throw new RequestError(422, 'INVALID_AVATAR', 'Choose a PNG up to 128 KiB and 512 by 512 pixels.')
        }
      }
      database.prepare('UPDATE accounts SET avatar = ? WHERE id = ?').run(bytes, id)
    },

    issueEmailChange(id: string, value: unknown) {
      const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
      if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) {
        throw new RequestError(422, 'INVALID_EMAIL', 'Enter a valid email address.')
      }
      if (config.signupDomains.size && !config.signupDomains.has(email.split('@')[1] ?? '')) {
        throw new RequestError(403, 'SIGNUP_DOMAIN', 'This email domain is not eligible.')
      }
      requireAvailableEmail(email)
      const proof = randomBytes(32).toString('hex')
      const issued = now()
      const result = database.prepare(`
        INSERT INTO pending_email_changes VALUES (?, ?, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET new_email = excluded.new_email,
          token_digest = excluded.token_digest, issued_at = excluded.issued_at
        WHERE pending_email_changes.issued_at <= ?
      `).run(id, email, digest(proof), issued, issued - minute)
      if (!result.changes) throw new RequestError(429, 'EMAIL_CHANGE_LIMIT', 'Wait one minute before requesting another link.')
      return { email, proof }
    },

    pending,
    confirmEmailChange(id: string, proof: string | undefined) {
      database.exec('BEGIN IMMEDIATE')
      try {
        const email = pending(id, proof)
        if (!email) throw new RequestError(422, 'EMAIL_CHANGE_EXPIRED', 'This email change link is unavailable.')
        requireAvailableEmail(email)
        database.prepare('UPDATE accounts SET email = ?, email_verified_at = ? WHERE id = ?').run(email, now(), id)
        for (const table of ['pending_email_changes', 'password_resets', 'sessions', 'native_sessions', 'native_challenges', 'oidc_identities', 'oidc_flows']) {
          database.prepare(`DELETE FROM ${table} WHERE account_id = ?`).run(id)
        }
        applyVerifiedWorkspaceInvites(database, id, email)
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },

    delete(id: string) {
      database.exec('BEGIN IMMEDIATE')
      try {
        const ownedWorkspaces = database.prepare('SELECT id FROM workspaces WHERE owner_id = ? ORDER BY id').all(id)
        for (const workspace of ownedWorkspaces) {
          const successor = database.prepare(`
            SELECT account_id FROM workspace_members WHERE workspace_id = ? AND account_id <> ?
            ORDER BY (role = 'admin') DESC, account_id LIMIT 1
          `).get(workspace.id!, id)?.account_id
          if (successor) {
            database.prepare('UPDATE workspaces SET owner_id = ? WHERE id = ?').run(successor, workspace.id!)
            database.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND account_id = ?').run(workspace.id!, successor)
          } else {
            requireWorkspaceBillingClosed(database, String(workspace.id))
            database.prepare('DELETE FROM workspaces WHERE id = ?').run(workspace.id!)
          }
        }

        const ownedCanvases = database.prepare(`
          SELECT c.id, w.owner_id AS team_owner FROM canvases AS c
          LEFT JOIN workspaces AS w ON c.workspace_id = w.id WHERE c.owner_id = ?
        `).all(id)
        for (const canvas of ownedCanvases) {
          const collaborator = database.prepare(`
            SELECT account_id FROM canvas_members WHERE canvas_id = ? AND account_id <> ? AND role = 'edit'
            ORDER BY account_id LIMIT 1
          `).get(canvas.id!, id)?.account_id
          const successor = canvas.team_owner ?? collaborator
          if (successor) {
            database.prepare('UPDATE canvases SET owner_id = ? WHERE id = ?').run(successor, canvas.id!)
            database.prepare('DELETE FROM canvas_members WHERE canvas_id = ? AND account_id = ?').run(canvas.id!, successor)
            database.prepare('DELETE FROM canvas_share_links WHERE canvas_id = ?').run(canvas.id!)
            database.prepare('DELETE FROM gallery_listings WHERE canvas_id = ?').run(canvas.id!)
          } else {
            const shared = database.prepare('SELECT 1 FROM canvas_members WHERE canvas_id = ? AND account_id <> ?')
              .get(canvas.id!, id)
            if (shared) throw new RequestError(409, 'CANVAS_SUCCESSOR_REQUIRED', 'Give an eligible collaborator edit access to each shared canvas before deleting your account.')
            database.prepare('DELETE FROM canvases WHERE id = ?').run(canvas.id!)
          }
        }
        database.prepare('DELETE FROM accounts WHERE id = ?').run(id)
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
  }
}
