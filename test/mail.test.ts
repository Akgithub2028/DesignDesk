import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { createAccounts } from '../src/accounts.js'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createMailer } from '../src/mail.js'

test('verification mail uses the configured SMTP envelope and delivers the proof', async () => {
  const received: string[] = []
  const smtp = createServer(socket => {
    socket.write('220 localhost SMTP test\r\n')
    let readingMessage = false
    createInterface({ input: socket }).on('line', line => {
      received.push(line)
      if (readingMessage) {
        if (line === '.') {
          readingMessage = false
          socket.write('250 accepted\r\n')
        }
      } else if (line === 'DATA') {
        readingMessage = true
        socket.write('354 end with dot\r\n')
      } else if (line === 'QUIT') {
        socket.end('221 bye\r\n')
      } else {
        socket.write('250 OK\r\n')
      }
    })
  })
  smtp.listen(0, '127.0.0.1')
  await once(smtp, 'listening')
  const port = (smtp.address() as AddressInfo).port
  const cfg = readConfig({
    SMTP_URL: `smtp://localhost:${port}`,
    SMTP_LOCAL_PLAINTEXT: 'true',
    EMAIL_FROM: 'sender@example.test',
  })
  try {
    const send = createMailer(cfg.mail)
    assert.ok(send)
    await send('reader@example.test', new URL('http://localhost/verify-email?proof=fixture'))
    assert.ok(received.includes('MAIL FROM:<sender@example.test>'))
    assert.ok(received.includes('RCPT TO:<reader@example.test>'))
    assert.ok(received.some(line => line.includes('/verify-email?proof')))
    assert.ok(received.some(line => line.includes('fixture')))
    received.length = 0
    await send('reader@example.test', new URL('http://localhost/reset-password?proof=fixture'), 'reset')
    assert.ok(received.includes('Subject: Reset your DesignDesk password'))
    const headerEnd = received.indexOf('', received.indexOf('DATA'))
    const messageBody = received.slice(headerEnd + 1, received.indexOf('.')).join('\n')
    const body = received.includes('Content-Transfer-Encoding: base64')
      ? Buffer.from(messageBody, 'base64').toString('utf8')
      : messageBody.replace(/=\n/g, '').replaceAll('=3D', '=')
    assert.ok(body.includes('/reset-password?proof=fixture'))
  } finally {
    await new Promise<void>((resolve, reject) => smtp.close(error => error ? reject(error) : resolve()))
  }
})

test('production password signup requires mail and production ignores local plaintext opt-in', () => {
  const production = {
    NODE_ENV: 'production', APP_ORIGIN: 'https://example.test', DATABASE_PATH: './data/test.sqlite',
    PASSWORD_SIGNUP: 'true',
  }
  assert.throws(() => readConfig(production), /requires SMTP/)
  const config = readConfig({
    ...production, SMTP_URL: 'smtp://localhost:587', EMAIL_FROM: 'sender@example.test', SMTP_LOCAL_PLAINTEXT: 'true',
  })
  assert.equal(config.mail?.cleartext, false)
  assert.throws(() => readConfig({
    SMTP_URL: 'smtp://user:secret@localhost:587',
    EMAIL_FROM: 'sender@example.test',
    SMTP_LOCAL_PLAINTEXT: 'true',
  }), /plain SMTP/)
})

test('a durable password reset can be consumed by only one concurrent request', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'designdesk-reset-'))
  const path = join(directory, 'recovery.sqlite')
  const config = readConfig({})
  let database: ReturnType<typeof openDatabase> | undefined = openDatabase(path)
  try {
    const accounts = createAccounts(database, config)
    const account = await accounts.register({
      name: 'Reset fixture', email: 'recovery@example.test', password: 'existing fixture password',
    }, 'fixture', '/')
    const verification = accounts.issueVerification(account.id)
    await accounts.verify(verification, 'existing fixture password', 'fixture')
    const reset = accounts.issuePasswordReset(account.email, 'fixture')
    assert.ok(reset)
    assert.notEqual(database.prepare('SELECT token_digest FROM password_resets').get()?.token_digest, reset.proof)
    database.close()
    database = undefined
    database = openDatabase(path)

    const reopened = createAccounts(database, config)
    const outcomes = await Promise.allSettled([
      reopened.resetPassword(reset.proof, 'first fixture password', 'fixture'),
      reopened.resetPassword(reset.proof, 'second fixture password', 'fixture'),
    ])
    const [succeeded] = outcomes.filter(result => result.status === 'fulfilled')
    const [failed] = outcomes.filter(result => result.status === 'rejected')
    assert.ok(succeeded)
    assert.equal(failed?.reason.code, 'RESET_EXPIRED')
    assert.equal(reopened.hasPasswordReset(reset.proof), false)
  } finally {
    database?.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
