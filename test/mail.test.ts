import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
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
