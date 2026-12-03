import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const migrations = [
  `CREATE TABLE instance_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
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
