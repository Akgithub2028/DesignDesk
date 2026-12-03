import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const migrations = [
  `CREATE TABLE instance_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;`,
  `CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE sessions (
    token_digest TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_expiry ON sessions(expires_at);
  CREATE TABLE canvases (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX canvases_owner ON canvases(owner_id, updated_at DESC, id);
  CREATE TABLE pages (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    position INTEGER NOT NULL CHECK(position >= 0),
    UNIQUE(canvas_id, position)
  ) STRICT;`,
  `ALTER TABLE accounts ADD COLUMN email_verified_at INTEGER;
  CREATE TABLE pending_email_verification (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    return_path TEXT NOT NULL,
    token_digest TEXT UNIQUE,
    issued_at INTEGER
  ) STRICT;`,
  `CREATE TABLE canvas_members (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('view', 'comment', 'edit')),
    PRIMARY KEY (canvas_id, account_id)
  ) STRICT;
  CREATE INDEX canvas_members_account ON canvas_members(account_id, canvas_id);`,
  `CREATE TABLE canvas_share_links (
    canvas_id TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,
    token_digest TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK(role IN ('view', 'comment', 'edit'))
  ) STRICT;`,
]

export function openDatabase(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const database = new DatabaseSync(path, { enableForeignKeyConstraints: true })
  try {
    database.exec('PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL;')
    database.exec('BEGIN IMMEDIATE')
    const version = Number(database.prepare('PRAGMA user_version').get()?.user_version)
    if (!Number.isInteger(version) || version < 0 || version > migrations.length) {
      throw new Error('Unsupported database schema version')
    }
    for (const [index, migration] of migrations.entries()) {
      if (index >= version) {
        database.exec(migration)
        database.exec(`PRAGMA user_version = ${index + 1}`)
      }
    }
    database.exec('COMMIT')
    return database
  } catch (error) {
    // Closing releases locks and rolls back any open transaction.
    database.close()
    throw error
  }
}

export function verifyWritable(database: DatabaseSync) {
  database.exec('BEGIN IMMEDIATE')
  try {
    database.prepare('INSERT OR REPLACE INTO instance_metadata VALUES (?, ?)').run('readiness', 'ok')
  } finally {
    database.exec('ROLLBACK')
  }
}
