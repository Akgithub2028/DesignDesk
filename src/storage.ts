import { chmodSync, linkSync, lstatSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { openDatabase, verifyWritable } from './database.js'

function ensureDestinationIsUnused(destination: string) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      lstatSync(destination + suffix)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    throw new Error('Use a new destination without SQLite sidecar files.')
  }
}

/** Create a consistent database file at a new path. Restore upgrades only the copy. */
export async function copyDatabase(operation: 'backup' | 'restore', sourcePath: string, destination: string) {
  if (sourcePath === ':memory:' || destination === ':memory:') {
    throw new Error('Backup and restore require database files.')
  }
  ensureDestinationIsUnused(destination)

  // Use the destination filesystem so publishing the completed file is atomic.
  const stagingDirectory = mkdtempSync(join(dirname(destination), '.designdesk-copy-'))
  const snapshot = join(stagingDirectory, 'snapshot.sqlite')
  try {
    const source = new DatabaseSync(sourcePath, { readOnly: true })
    try {
      // SQLite captures committed pages from the live database, including its WAL.
      await backup(source, snapshot)
    } finally {
      source.close()
    }

    const validation = operation === 'restore'
      ? openDatabase(snapshot)
      : new DatabaseSync(snapshot, { readOnly: true })
    try {
      validation.prepare('SELECT key, value FROM instance_metadata LIMIT 1').get()
      const integrity = validation.prepare('PRAGMA quick_check').get()
      if (integrity?.quick_check !== 'ok' || validation.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('The database failed its integrity check.')
      }
      if (operation === 'restore') verifyWritable(validation)
    } finally {
      validation.close()
    }

    chmodSync(snapshot, 0o600)
    ensureDestinationIsUnused(destination)
    // Unlike rename(), an atomic link fails if another process created the destination.
    linkSync(snapshot, destination)
  } finally {
    rmSync(stagingDirectory, { recursive: true, force: true })
  }
}
