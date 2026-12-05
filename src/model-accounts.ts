import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

export const modelProviders = {
  openai: { label: 'OpenAI', models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini'], imageModels: ['gpt-image-1'] },
  anthropic: { label: 'Anthropic', models: ['claude-sonnet-4-20250514', 'claude-haiku-4-5-20251001'], imageModels: [] },
} as const
export type ModelProvider = keyof typeof modelProviders
export type ModelChoice = { connection: string, model: string }
export type ModelCredential = ModelChoice & { provider: ModelProvider, secret: string, label: string, revision: number }
type Keyring = { active: string, keys: Map<string, Buffer> }
type ModelRow = { id: string, provider: ModelProvider, label: string, revision: number, catalog: string,
  key_id: string, encrypted: Uint8Array | null, revoked_at: number | null }

export function readModelKeyring(value: string | undefined): Keyring | undefined {
  if (!value) return undefined
  try {
    const parsed = JSON.parse(value) as { active: unknown, keys: Record<string, unknown> }
    const keys = new Map(Object.entries(parsed.keys).map(([id, key]) => {
      if (!/^[a-z0-9_-]{1,24}$/.test(id) || typeof key !== 'string' || !/^[a-f0-9]{64}$/i.test(key)) throw new Error()
      return [id, Buffer.from(key, 'hex')]
    }))
    if (typeof parsed.active !== 'string' || !keys.has(parsed.active) || keys.size > 4) throw new Error()
    return { active: parsed.active, keys }
  } catch {
    throw new Error('MODEL_KEYRING requires an active key ID and up to four 32-byte hexadecimal keys.')
  }
}

function invalid(message: string) {
  return new RequestError(422, 'INVALID_MODEL_ACCOUNT', message)
}
function unavailable() {
  return new RequestError(409, 'MODEL_ACCOUNT_UNAVAILABLE', 'Connect an available model account or choose a local worker.')
}

function scope(account: string, connection: string, provider: ModelProvider, revision: number) {
  return Buffer.from(JSON.stringify([account, connection, provider, revision]))
}

export function createModelAccounts(database: DatabaseSync, keyring: Keyring | undefined) {
  const row = (account: string, id: unknown) => typeof id === 'string' ? database.prepare(`
    SELECT id, provider, label, revision, catalog, key_id, encrypted, revoked_at FROM model_accounts WHERE id = ? AND account_id = ?
  `).get(id, account) as ModelRow | undefined : undefined
  const defaultChoice = (account: string) => database.prepare(`
    SELECT connection_id AS connection, model FROM model_account_defaults WHERE account_id = ?
  `).get(account) as ModelChoice | undefined

  function list(account: string) {
    const accounts = database.prepare(`
      SELECT id, provider, label, revision, catalog, revoked_at FROM model_accounts WHERE account_id = ?
      ORDER BY label COLLATE NOCASE, id
    `).all(account) as Omit<ModelRow, 'key_id' | 'encrypted'>[]
    const usage = database.prepare(`
      SELECT provider, model, input_tokens, output_tokens, created_at FROM model_usage
      WHERE account_id = ? ORDER BY created_at DESC LIMIT 20
    `).all(account) as { provider: ModelProvider, model: string, input_tokens: number | null, output_tokens: number | null, created_at: number }[]
    return { enabled: Boolean(keyring), default: defaultChoice(account), accounts: accounts.map(({ catalog, ...entry }) => {
      const discovered = JSON.parse(catalog) as string[]
      const provider = modelProviders[entry.provider]
      return { ...entry, models: provider.models.filter(model => discovered.includes(model)),
        imageModels: provider.imageModels.filter(model => discovered.includes(model)) }
    }), usage }
  }

  function readKey(account: string, record: ModelRow) {
    if (!keyring || record.revoked_at !== null || !record.encrypted) throw unavailable()
    const key = keyring.keys.get(record.key_id)
    if (!key) throw unavailable()
    try {
      const encrypted = Buffer.from(record.encrypted)
      const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12))
      decipher.setAAD(scope(account, record.id, record.provider, record.revision))
      decipher.setAuthTag(encrypted.subarray(12, 28))
      return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString()
    } catch {
      throw unavailable()
    }
  }

  function credential(account: string, choice: ModelChoice): ModelCredential {
    const record = row(account, choice.connection)
    if (!record || !(JSON.parse(record.catalog) as string[]).includes(choice.model)) throw unavailable()
    return { ...choice, secret: readKey(account, record), provider: record.provider, label: record.label, revision: record.revision }
  }

  function catalogRefresh(account: string, connection: unknown, revision: unknown) {
    const record = row(account, connection)
    if (!record || String(record.revision) !== String(revision)) throw unavailable()
    return {
      provider: record.provider,
      secret: readKey(account, record),
      save(catalog: string[]) {
        const changed = database.prepare(`
          UPDATE model_accounts SET catalog = ?
          WHERE id = ? AND account_id = ? AND revision = ? AND revoked_at IS NULL AND catalog = ?
        `).run(JSON.stringify(catalog), record.id, account, record.revision, record.catalog)
        if (!changed.changes) throw unavailable()
        return { id: record.id, revision: record.revision }
      },
    }
  }

  function resolve(account: string, fields: { connection?: unknown, model?: unknown }): ModelChoice {
    if ((fields.connection !== undefined || fields.model !== undefined) &&
        (typeof fields.connection !== 'string' || typeof fields.model !== 'string')) {
      throw invalid('Choose both a provider connection and its model.')
    }
    const choice = typeof fields.connection === 'string' && typeof fields.model === 'string'
      ? { connection: fields.connection, model: fields.model } : defaultChoice(account)
    if (!choice) throw unavailable()
    const record = credential(account, choice)
    if (!(modelProviders[record.provider].models as readonly string[]).includes(choice.model)) throw unavailable()
    return choice
  }

  function connect(account: string, fields: { connection?: unknown, revision?: unknown, label?: unknown, provider: ModelProvider,
    secret: string, models: string[] }) {
    if (!keyring) throw unavailable()
    const label = typeof fields.label === 'string' ? fields.label.trim() : ''
    if (!label || label.length > 60 || !fields.models.length) throw invalid('Enter an account label and use a supported provider model.')
    const existing = row(account, fields.connection)
    if (fields.connection !== undefined && (!existing || existing.provider !== fields.provider ||
        String(existing.revision) !== String(fields.revision))) throw unavailable()
    const id = existing?.id ?? randomUUID()
    const revision = existing ? existing.revision + 1 : 0
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', keyring.keys.get(keyring.active)!, nonce)
    cipher.setAAD(scope(account, id, fields.provider, revision))
    const content = Buffer.concat([cipher.update(fields.secret), cipher.final()])
    const encrypted = Buffer.concat([nonce, cipher.getAuthTag(), content])
    const changed = database.prepare(`
      INSERT INTO model_accounts (id, account_id, provider, label, revision, catalog, key_id, encrypted)
      SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ? = 1 OR (SELECT count(*) FROM model_accounts WHERE account_id = ?) < 12
      ON CONFLICT(id) DO UPDATE SET label = excluded.label, revision = excluded.revision, catalog = excluded.catalog,
        key_id = excluded.key_id, encrypted = excluded.encrypted, revoked_at = NULL
    `).run(id, account, fields.provider, label, revision, JSON.stringify(fields.models), keyring.active, encrypted,
      Number(Boolean(existing)), account)
    if (!changed.changes) throw invalid('Keep at most 12 provider accounts. Reconnect an existing account to replace its key.')
    return { id, revision }
  }

  function change(account: string, fields: { action?: unknown, connection?: unknown, model?: unknown, revision?: unknown }, time: number) {
    if (fields.action === 'local-default') {
      database.prepare('DELETE FROM model_account_defaults WHERE account_id = ?').run(account)
      return { local: true }
    }
    if (typeof fields.connection !== 'string') throw invalid('Choose a provider account.')
    if (fields.action === 'disconnect') {
      const changed = database.prepare(`
        UPDATE model_accounts SET revoked_at = ?, encrypted = NULL, revision = revision + 1
        WHERE id = ? AND account_id = ? AND revoked_at IS NULL AND revision = ?
      `).run(time, fields.connection, account, Number(fields.revision))
      if (!changed.changes) throw unavailable()
      return { revoked: true }
    }
    if (fields.action === 'default' && typeof fields.model === 'string') {
      const choice = resolve(account, fields)
      database.prepare(`
        INSERT INTO model_account_defaults VALUES (?, ?, ?) ON CONFLICT(account_id)
        DO UPDATE SET connection_id = excluded.connection_id, model = excluded.model
      `).run(account, choice.connection, choice.model)
      return choice
    }
    throw invalid('Choose a model account action.')
  }

  return { enabled: Boolean(keyring), list, credential, resolve, connect, change, catalogRefresh }
}

export function modelProvider(value: unknown): ModelProvider {
  if (value === 'openai' || value === 'anthropic') return value
  throw invalid('Choose OpenAI or Anthropic.')
}

export function providerKey(value: unknown) {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{16,512}$/.test(value.trim())) throw invalid('Enter a valid provider API key.')
  return value.trim()
}
