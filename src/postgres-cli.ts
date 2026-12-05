import { createPostgresPool } from './postgres/connection.js'
import { migratePostgres } from './postgres/migrations.js'

async function main() {
  const command = process.argv.slice(2)
  if (command.length !== 1 || (command[0] !== 'probe' && command[0] !== 'migrate')) {
    throw new Error('Use npm run postgres -- probe or npm run postgres -- migrate.')
  }

  const pool = createPostgresPool(process.env.DATABASE_URL)
  try {
    if (command[0] === 'probe') {
      await pool`SELECT 1`
      console.log(JSON.stringify({ status: 'ok', database: 'postgresql' }))
    } else {
      console.log(JSON.stringify({ status: 'ok', ...(await migratePostgres(pool)) }))
    }
  } finally {
    await pool.end({ timeout: 5 })
  }
}

void main().catch(error => {
  // Driver errors can contain connection details or SQL values.
  const code = typeof error === 'object' && error !== null && 'code' in error &&
    typeof error.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : undefined
  console.error(JSON.stringify({ status: 'failed', code, message: 'PostgreSQL operation failed. Check the command, connection settings and schema history.' }))
  process.exitCode = 1
})
