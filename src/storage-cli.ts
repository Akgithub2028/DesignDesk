import { copyDatabase } from './storage.js'

const [operation, source, destination, ...extra] = process.argv.slice(2)
if ((operation !== 'backup' && operation !== 'restore') || !source || !destination || extra.length) {
  console.error('Usage: npm run storage -- <backup|restore> <source-file> <new-destination-file>')
  process.exitCode = 2
} else {
  process.umask(0o077)
  try {
    await copyDatabase(operation, source, destination)
    console.log(operation === 'backup' ? 'Database snapshot created.' : 'Database restored to a new file.')
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Database copy failed.')
    process.exitCode = 1
  }
}
