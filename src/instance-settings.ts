import type { DatabaseSync } from 'node:sqlite'
import type { Config } from './config.js'
import { RequestError } from './http.js'
import { writeTransaction } from './database.js'
import { requireWorkspaceGrowth } from './workspace-entitlements.js'

function toggle(value: unknown) {
  if (value === true || value === 'on') return true
  if (value === false || value === 'off') return false
  throw new RequestError(422, 'INVALID_INSTANCE_SETTING', 'Choose on or off for each sign-in setting.')
}

export function createInstanceSettings(database: DatabaseSync, config: Config) {
  function hasOidcAdmin() {
    if (!config.oidc || !config.adminEmails.size) return false
    const signedIn = database.prepare(`
      SELECT i.issuer, a.email FROM oidc_identities AS i JOIN accounts AS a ON a.id = i.account_id
      WHERE i.last_signin_at IS NOT NULL AND a.email_verified_at IS NOT NULL
    `)
    for (const record of signedIn.iterate()) {
      if (typeof record.email === 'string' && config.adminEmails.has(record.email) &&
        typeof record.issuer === 'string' && URL.parse(record.issuer)?.href === config.oidc.issuer.href) return true
    }
    return false
  }

  function current() {
    const row = database.prepare('SELECT * FROM instance_settings WHERE id = 1').get()
    return {
      passwordSignup: row ? row.password_signup === 1 && (!config.production || Boolean(config.mail)) : config.passwordSignup,
      automaticOidc: row?.automatic_oidc === 1 && hasOidcAdmin(),
      defaultWorkspace: config.mail && typeof row?.default_workspace === 'string' ? row.default_workspace : null,
    }
  }

  function change(fields: Record<string, unknown>, audit: (detail: string) => void) {
    return writeTransaction(database, () => {
      if (fields.action === 'reset' && Object.keys(fields).length === 1) {
        database.prepare('DELETE FROM instance_settings WHERE id = 1').run()
        audit('defaults restored')
        return current()
      }
      const keys = ['action', 'passwordSignup', 'automaticOidc', 'defaultWorkspace']
      if (fields.action !== 'save' || Object.keys(fields).some(key => !keys.includes(key))) {
        throw new RequestError(422, 'INVALID_INSTANCE_SETTING', 'Choose a supported instance settings operation.')
      }
      const passwordSignup = toggle(fields.passwordSignup)
      const automaticOidc = toggle(fields.automaticOidc)
      const workspace = fields.defaultWorkspace === '' || fields.defaultWorkspace === null ? null : fields.defaultWorkspace
      if (workspace !== null && (typeof workspace !== 'string' || !/^[a-f0-9-]{36}$/.test(workspace) ||
        !database.prepare('SELECT 1 FROM workspaces WHERE id = ?').get(workspace))) {
        throw new RequestError(422, 'DEFAULT_WORKSPACE_UNAVAILABLE', 'Choose an existing workspace.')
      }
      if ((workspace !== null || (passwordSignup && config.production)) && !config.mail) {
        throw new RequestError(422, 'INSTANCE_MAIL_REQUIRED', 'Configure verification mail before enabling this signup policy.')
      }
      if (automaticOidc && !hasOidcAdmin()) {
        throw new RequestError(422, 'OIDC_ADMIN_SIGNIN_REQUIRED', 'A verified administrator must sign in through the configured provider first.')
      }
      database.prepare(`
        INSERT INTO instance_settings VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
          password_signup = excluded.password_signup, automatic_oidc = excluded.automatic_oidc,
          default_workspace = excluded.default_workspace
      `).run(Number(passwordSignup), Number(automaticOidc), workspace)
      const policy = current()
      audit(JSON.stringify(policy))
      return policy
    })
  }

  function enrollVerified(accountId: string) {
    const workspace = current().defaultWorkspace
    if (!workspace) return
    const team = database.prepare('SELECT owner_id FROM workspaces WHERE id = ?').get(workspace)
    if (!team || team.owner_id === accountId || database.prepare(
      'SELECT 1 FROM workspace_members WHERE workspace_id = ? AND account_id = ?').get(workspace, accountId)) return
    try {
      requireWorkspaceGrowth(database, workspace, 1)
    } catch (error) {
      if (error instanceof RequestError && error.status === 409) return
      throw error
    }
    database.prepare("INSERT INTO workspace_members VALUES (?, ?, 'member')").run(workspace, accountId)
  }

  return { current, change, enrollVerified }
}

export type InstancePolicy = ReturnType<ReturnType<typeof createInstanceSettings>['current']>
