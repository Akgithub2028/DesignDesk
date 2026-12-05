import { createPostgresAccounts } from './postgres/accounts.js'
import { createPostgresPool } from './postgres/connection.js'
import { migratePostgres } from './postgres/migrations.js'

async function main() {
  const [command, email, ...extra] = process.argv.slice(2)
  if (extra.length || (command === 'invite' ? !email : email !== undefined || (command !== 'probe' && command !== 'migrate'))) {
    console.error('Usage: npm run postgres -- <probe|migrate|invite recipient-email>')
    process.exitCode = 2
    return
  }

  const pool = createPostgresPool(process.env.DATABASE_URL)
  try {
    if (command === 'probe') {
      await pool`SELECT 1`
      console.log(JSON.stringify({ status: 'ok', database: 'postgresql' }))
    } else if (command === 'migrate') {
      console.log(JSON.stringify({ status: 'ok', ...(await migratePostgres(pool)) }))
    } else if (email) {
      console.log(await createPostgresAccounts(pool).issueInvitation(email))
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
