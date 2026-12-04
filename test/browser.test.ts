import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('mobile browser signs up, creates and revisits a private canvas', { timeout: 30_000 }, async () => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)

  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
      page.setDefaultTimeout(5000)
      await page.goto(origin)
      await page.getByRole('link', { name: 'Create an account' }).click()
      await page.getByLabel('Name', { exact: true }).fill('Browser fixture')
      await page.getByLabel('Email', { exact: true }).fill('browser@example.test')
      await page.getByLabel('Password', { exact: true }).fill('browser password fixture')
      await page.getByRole('button', { name: 'Create your account' }).click()
      await page.getByRole('heading', { name: 'All canvases' }).waitFor()
      await page.getByLabel('New canvas title').fill('Mobile sketch')
      await page.getByRole('button', { name: 'New canvas' }).click()
      await page.getByRole('heading', { name: 'Mobile sketch' }).waitFor()
      const canvas = page.url()
      await page.getByLabel('Canvas title', { exact: true }).fill('Revised mobile sketch')
      await page.getByRole('button', { name: 'Save title' }).press('Enter')
      await page.getByRole('heading', { name: 'Revised mobile sketch' }).waitFor()
      assert.ok(await page.getByRole('listitem').getByText('Page 1').isVisible())
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      assert.equal(overflow, false)

      await page.getByRole('button', { name: 'Sign out' }).click()
      await page.goto(canvas)
      assert.equal(new URL(page.url()).pathname, '/signin')
      await page.getByLabel('Email', { exact: true }).fill('browser@example.test')
      await page.getByLabel('Password', { exact: true }).fill('browser password fixture')
      await page.getByRole('button', { name: 'Sign in' }).click()
      await page.getByRole('heading', { name: 'Revised mobile sketch' }).waitFor()
      assert.equal(page.url(), canvas)
    } finally {
      await browser.close()
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  }
})

test('email proof expires, resends, resumes a private destination and cannot be replayed', { timeout: 30_000 }, async () => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const messages: URL[] = []
  let deliveryUnavailable = false
  let clock = Date.now()
  const server = createApp(database, config, {
    now: () => clock,
    sendVerification: async (_recipient, link) => {
      if (deliveryUnavailable) throw new Error('Synthetic relay failure')
      messages.push(link)
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)

  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    try {
      const page = await browser.newPage()
      page.setDefaultTimeout(5000)
      const canvasId = 'a'.repeat(36)
      const destination = `/canvas/${canvasId}`
      const email = 'proof@example.test'
      const password = 'fixture registration password'
      await page.goto(origin + destination)
      await page.getByRole('link', { name: 'Create an account' }).click()
      await page.getByLabel('Name', { exact: true }).fill('Verification fixture')
      await page.getByLabel('Email', { exact: true }).fill(email)
      await page.getByLabel('Password', { exact: true }).fill(password)
      await page.getByRole('button', { name: 'Create your account' }).click()
      await page.getByRole('heading', { name: 'Check your email' }).waitFor()
      assert.equal(messages.length, 1)
      assert.equal((await page.request.get(origin + '/api/v1/session')).status(), 401)

      // Provision a synthetic owned resource to prove the saved return target is also authorized.
      const account = database.prepare('SELECT id FROM accounts WHERE email = ?').get(email)
      assert.equal(typeof account?.id, 'string')
      database.prepare('INSERT INTO canvases (id, owner_id, title, updated_at) VALUES (?, ?, ?, ?)').run(canvasId, account!.id!, 'Pending destination', clock)
      clock += 30 * 60_000
      await page.goto(messages[0]!.href)
      await page.getByRole('heading', { name: 'Verification link unavailable' }).waitFor()
      assert.equal(page.url(), origin + '/verify-email')

      deliveryUnavailable = true
      const failedDelivery = await page.request.post(origin + '/signin', {
        headers: { origin }, form: { email, password },
      })
      assert.equal(failedDelivery.status(), 503)
      assert.equal(messages.length, 1)
      assert.equal((await page.request.get(origin + '/api/v1/session')).status(), 401)
      deliveryUnavailable = false
      clock += 60_000

      await page.getByRole('link', { name: 'Sign in to request another link' }).click()
      await page.getByLabel('Email', { exact: true }).fill(email)
      await page.getByLabel('Password', { exact: true }).fill(password)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await page.getByRole('heading', { name: 'Check your email' }).waitFor()
      assert.equal(messages.length, 2)
      assert.equal((await page.request.get(origin + '/api/v1/session')).status(), 401)

      const retry = await page.request.post(origin + '/signin', {
        headers: { origin }, form: { email, password },
      })
      assert.equal(retry.status(), 200)
      assert.equal(messages.length, 2)

      await page.goto(messages[1]!.href)
      assert.equal(page.url(), origin + '/verify-email')
      assert.equal((await page.request.get(origin + '/api/v1/session')).status(), 401)
      const denied = await page.request.post(origin + '/verify-email', {
        headers: { origin: 'http://unrelated.example.test' }, form: { password },
      })
      assert.equal(denied.status(), 403)
      await page.getByLabel('Password', { exact: true }).fill('wrong password')
      await page.getByRole('button', { name: 'Verify email' }).click()
      await page.getByRole('alert').getByText('Password is incorrect.').waitFor()
      await page.getByLabel('Password', { exact: true }).fill(password)
      await page.getByRole('button', { name: 'Verify email' }).click()
      await page.getByRole('heading', { name: 'Pending destination' }).waitFor()
      assert.equal(page.url(), origin + destination)
      assert.equal(database.prepare('SELECT email_verified_at FROM accounts WHERE email = ?').get(email)?.email_verified_at, clock)

      await page.getByRole('button', { name: 'Sign out' }).click()
      await page.goto(messages[1]!.href)
      await page.getByRole('heading', { name: 'Verification link unavailable' }).waitFor()
      assert.equal((await page.request.get(origin + '/api/v1/session')).status(), 401)
    } finally {
      await browser.close()
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  }
})

test('password recovery rejects expired and replayed proofs and revokes other sessions', { timeout: 30_000 }, async () => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const verifications: URL[] = []
  const resets: URL[] = []
  let clock = Date.now()
  const server = createApp(database, config, {
    now: () => clock,
    sendVerification: async (_recipient, link) => { verifications.push(link) },
    sendPasswordReset: async (_recipient, link) => { resets.push(link) },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)

  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    try {
      const priorSession = await browser.newPage()
      const recovery = await browser.newPage()
      recovery.setDefaultTimeout(5000)
      const email = 'recovery@example.test'
      const password = 'previous fixture password'
      const replacement = 'replacement fixture password'
      const signup = await priorSession.request.post(origin + '/register', {
        headers: { origin }, form: { name: 'Recovery fixture', email, password },
      })
      assert.equal(signup.status(), 200)
      const requestReset = (target: string) => recovery.request.post(origin + '/forgot-password', {
        headers: { origin }, form: { email: target },
      })
      const missing = await requestReset('missing@example.test')
      const pending = await requestReset(email)
      assert.equal(missing.status(), 202)
      assert.equal(pending.status(), 202)
      assert.equal(await missing.text(), await pending.text())
      assert.equal(resets.length, 0)
      await priorSession.goto(verifications[0]!.href)
      await priorSession.getByLabel('Password', { exact: true }).fill(password)
      await priorSession.getByRole('button', { name: 'Verify email' }).click()
      assert.equal((await priorSession.request.get(origin + '/api/v1/session')).status(), 200)

      await recovery.goto(origin + '/signin')
      await recovery.getByRole('link', { name: 'Forgot password?' }).click()
      await recovery.getByLabel('Email', { exact: true }).fill(email)
      await recovery.getByRole('button', { name: 'Send reset link' }).click()
      await recovery.getByRole('heading', { name: 'Check your email' }).waitFor()
      assert.equal(resets.length, 1)
      const throttled = await requestReset(email)
      assert.equal(await throttled.text(), await missing.text())
      assert.equal(resets.length, 1)

      clock += 30 * 60_000
      await recovery.goto(resets[0]!.href)
      await recovery.getByRole('heading', { name: 'Password reset link unavailable' }).waitFor()
      assert.equal(recovery.url(), origin + '/reset-password')
      const expired = await recovery.request.post(origin + '/reset-password', {
        headers: { origin }, form: { password: replacement },
      })
      assert.equal(expired.status(), 422)
      const issued = await requestReset(email)
      assert.equal(await issued.text(), await missing.text())
      assert.equal(resets.length, 2)
      await recovery.goto(resets[1]!.href)
      assert.equal(recovery.url(), origin + '/reset-password')
      const denied = await recovery.request.post(origin + '/reset-password', {
        headers: { origin: 'http://unrelated.example.test' }, form: { password: replacement },
      })
      assert.equal(denied.status(), 403)
      const weak = await recovery.request.post(origin + '/reset-password', {
        headers: { origin }, form: { password: 'short' },
      })
      assert.equal(weak.status(), 422)
      await recovery.getByLabel('New password', { exact: true }).fill(replacement)
      await recovery.getByRole('button', { name: 'Reset password' }).click()
      await recovery.getByRole('heading', { name: 'Sign in' }).waitFor()
      assert.equal((await recovery.request.get(origin + '/api/v1/session')).status(), 401)
      assert.equal((await priorSession.request.get(origin + '/api/v1/session')).status(), 401)
      await recovery.goto(resets[1]!.href)
      await recovery.getByRole('heading', { name: 'Password reset link unavailable' }).waitFor()
      const replay = await recovery.request.post(origin + '/reset-password', {
        headers: { origin }, form: { password },
      })
      assert.equal(replay.status(), 422)
      const signIn = (value: string) => recovery.request.post(origin + '/signin', {
        headers: { origin }, form: { email, password: value }, maxRedirects: 0,
      })
      assert.equal((await signIn(password)).status(), 401)
      assert.equal((await signIn(replacement)).status(), 303)
    } finally {
      await browser.close()
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  }
})

test('owners manage canvas access and revocation takes effect on the next request', { timeout: 30_000 }, async () => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    try {
      const owner = await browser.newPage()
      const collaborator = await browser.newPage()
      for (const [page, name, email] of [
        [owner, 'Owner', 'owner@example.test'],
        [collaborator, 'Collaborator', 'collaborator@example.test'],
      ] as const) {
        page.setDefaultTimeout(5000)
        const registered = await page.request.post(origin + '/register', {
          headers: { origin }, form: { name, email, password: 'sufficient fixture password' },
        })
        assert.equal(registered.status(), 200)
      }

      await owner.goto(origin)
      await owner.getByLabel('New canvas title').fill('Shared concept')
      await owner.getByRole('button', { name: 'New canvas' }).click()
      await owner.getByRole('heading', { name: 'Shared concept' }).waitFor()
      const canvas = owner.url()
      await owner.getByText('Manage access', { exact: true }).click()
      await owner.getByLabel('Account email').fill('collaborator@example.test')
      await owner.getByRole('combobox', { name: 'Role', exact: true }).selectOption('view')
      await owner.getByRole('button', { name: 'Save access' }).click()

      await collaborator.goto(origin)
      await collaborator.getByRole('link', { name: /Shared concept/ }).click()
      assert.equal(collaborator.url(), canvas)
      assert.equal(await collaborator.getByText('Viewer', { exact: true }).isVisible(), true)
      assert.equal(await collaborator.getByRole('button', { name: 'Save title' }).count(), 0)
      assert.equal(await collaborator.getByText('Manage access', { exact: true }).count(), 0)

      const remove = owner.getByRole('button', { name: 'Remove access for collaborator@example.test' })
      if (!await remove.isVisible()) await owner.getByText('Manage access', { exact: true }).click()
      await remove.click()
      await collaborator.reload()
      await collaborator.getByRole('heading', { name: 'Page unavailable' }).waitFor()
    } finally {
      await browser.close()
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  }
})

test('share link stays view-only for guests and revokes without removing direct access', { timeout: 30_000 }, async () => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    try {
      const owner = await browser.newPage()
      const visitor = await browser.newPage()
      const guest = await browser.newPage()
      guest.setDefaultTimeout(5000)
      const password = 'strong showcase password'
      for (const [page, name, email] of [
        [owner, 'Owner', 'owner@example.test'],
        [visitor, 'Visitor', 'visitor@example.test'],
      ] as const) {
        page.setDefaultTimeout(5000)
        const registration = await page.request.post(origin + '/register', {
          headers: { origin }, form: { name, email, password },
        })
        assert.equal(registration.status(), 200)
      }
      await visitor.request.post(origin + '/signout', { headers: { origin } })
      await owner.goto(origin)
      await owner.getByLabel('New canvas title').fill('Review concept')
      await owner.getByRole('button', { name: 'New canvas' }).click()
      await owner.getByRole('heading', { name: 'Review concept' }).waitFor()
      const canvas = owner.url()
      await owner.getByText('Share by link', { exact: true }).click()
      await owner.getByRole('combobox', { name: 'Signed-in link role' }).selectOption('edit')
      await owner.getByRole('button', { name: 'Create link' }).click()
      const link = await owner.getByLabel('Canvas share URL').inputValue()
      await owner.getByRole('link', { name: 'Back to canvas' }).click()

      await guest.goto(link)
      await visitor.goto(link)
      assert.equal(await visitor.getByText('Viewer', { exact: true }).isVisible(), true)
      assert.equal(await visitor.getByRole('button', { name: 'Save title' }).count(), 0)
      await visitor.getByRole('link', { name: 'Sign in' }).click()
      await visitor.getByLabel('Email', { exact: true }).fill('visitor@example.test')
      await visitor.getByLabel('Password', { exact: true }).fill(password)
      await visitor.getByRole('button', { name: 'Sign in' }).click()
      await visitor.getByLabel('Canvas title', { exact: true }).fill('Shared title change')
      await visitor.getByRole('button', { name: 'Save title' }).click()
      await visitor.getByRole('heading', { name: 'Shared title change' }).waitFor()
      await guest.getByRole('heading', { name: 'Shared title change' }).waitFor()

      await owner.getByText('Manage access', { exact: true }).click()
      await owner.getByLabel('Account email').fill('visitor@example.test')
      await owner.getByRole('combobox', { name: 'Role', exact: true }).selectOption('comment')
      await owner.getByRole('button', { name: 'Save access' }).click()
      await visitor.goto(canvas)
      assert.equal(await visitor.getByRole('button', { name: 'Save title' }).count(), 0)
      assert.equal((await visitor.request.post(canvas, { headers: { origin }, form: { title: 'Denied' } })).status(), 403)
      await visitor.getByLabel('Comment', { exact: true }).fill('Private review note')
      await visitor.getByRole('button', { name: 'Post comment' }).click()
      await visitor.getByText('Private review note').waitFor()
      assert.equal(await guest.getByText('Private review note').count(), 0)
      assert.equal((await guest.request.post(link + '/comments', { headers: { origin }, form: { body: 'Denied' } })).status(), 401)
      assert.equal((await owner.request.post(canvas.replace('/canvas/', '/api/v1/canvas/') + '/access', {
        headers: { origin }, data: { action: 'grant', email: 'visitor@example.test', role: 'edit' },
      })).status(), 200)
      await visitor.getByRole('link', { name: 'Reload canvas' }).click()
      await visitor.getByRole('button', { name: 'Save title' }).waitFor()
      const liveLink = visitor.waitForResponse(link + '/events')
      await visitor.goto(link)
      assert.equal((await liveLink).status(), 200)
      await owner.getByText('Share by link', { exact: true }).click()
      await owner.getByRole('button', { name: 'Disable link' }).click()
      await owner.getByText('Link sharing is off.').waitFor()
      await guest.getByRole('heading', { name: 'Canvas access ended' }).waitFor()
      assert.equal((await guest.reload())?.status(), 404)
      await visitor.waitForURL(canvas)
      await visitor.getByLabel('Canvas title', { exact: true }).fill('Editor still connected')
      await visitor.getByRole('button', { name: 'Save title' }).click()
      await visitor.getByRole('heading', { name: 'Editor still connected' }).waitFor()
    } finally {
      await browser.close()
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  }
})

test('workspace owner creates a team canvas and disables its guest link', { timeout: 30_000 }, async () => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    try {
      const owner = await browser.newPage()
      const guest = await browser.newPage()
      owner.setDefaultTimeout(5000)
      const created = await owner.request.post(origin + '/register', {
        headers: { origin },
        form: { name: 'Workspace owner', email: 'workspace@example.test', password: 'independent fixture password' },
      })
      assert.equal(created.status(), 200)
      await owner.goto(origin)
      await owner.getByRole('link', { name: 'Workspaces', exact: true }).click()
      await owner.getByLabel('Workspace name').fill('Design studio')
      await owner.getByRole('button', { name: 'Create workspace' }).click()
      await owner.getByRole('heading', { name: 'Design studio' }).waitFor()
      const workspace = owner.url()
      await owner.getByLabel('New canvas title').fill('Team study')
      await owner.getByRole('button', { name: 'New canvas' }).click()
      await owner.getByRole('heading', { name: 'Team study' }).waitFor()
      const canvas = owner.url()
      await owner.getByText('Share by link', { exact: true }).click()
      await owner.getByRole('button', { name: 'Create link' }).click()
      const link = await owner.getByLabel('Canvas share URL').inputValue()
      assert.equal((await guest.goto(link))?.status(), 200)
      await owner.goto(workspace)
      await owner.getByRole('combobox', { name: 'Canvas links' }).selectOption('off')
      await owner.getByRole('button', { name: 'Save policy' }).click()
      await guest.getByRole('heading', { name: 'Canvas access ended' }).waitFor()
      assert.equal((await guest.reload())?.status(), 404)
      await owner.getByRole('link', { name: 'Team study', exact: true }).click()
      assert.equal(owner.url(), canvas)
      await owner.getByRole('heading', { name: 'Team study' }).waitFor()
    } finally {
      await browser.close()
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  }
})

test('native client completes browser sign-in with an explicit approval code', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const email = 'native-browser@example.test'
    const password = 'native browser fixture password'
    await page.request.post(origin + '/register', {
      headers: { origin }, form: { name: 'Native browser fixture', email, password },
    })
    await page.request.post(origin + '/signout', { headers: { origin } })
    const started = await fetch(origin + '/api/v1/native/challenges', { method: 'POST' })
    assert.equal(started.status, 201)
    const challenge = await started.json()
    await page.goto(challenge.verificationUri)
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByRole('heading', { name: 'Connect native client' }).waitFor()
    await page.getByLabel('Client code').fill(challenge.code)
    await page.getByLabel('Current password').fill(password)
    await page.getByRole('button', { name: 'Approve client' }).click()
    await page.getByRole('status').getByText('Client approved.', { exact: false }).waitFor()
    const exchange = await fetch(origin + '/api/v1/native/exchange', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ proof: challenge.proof }),
    })
    assert.equal(exchange.status, 200)
    const grant = await exchange.json()
    const session = await fetch(origin + '/api/v1/native/session', {
      headers: { authorization: 'Bearer ' + grant.token },
    })
    assert.equal(session.status, 200)
    assert.equal((await session.json()).account.email, email)
  } finally {
    await browser.close()
  }
})

test('discovery recovers from a removed workspace and never lists unrelated canvases', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const owner = await browser.newPage()
    const viewer = await browser.newPage()
    viewer.setDefaultTimeout(8000)
    const email = 'viewer@example.test'
    const password = 'discovery fixture password'
    for (const [page, recipient] of [[owner, 'owner@example.test'], [viewer, email]] as const) {
      const registered = await page.request.post(origin + '/register', {
        headers: { origin }, form: { name: 'Discovery fixture', email: recipient, password },
      })
      assert.equal(registered.status(), 200)
    }
    const post = (page: typeof owner, path: string, data: object) =>
      page.request.post(origin + path, { headers: { origin }, data })
    const draft = await post(owner, '/api/v1/canvas', { title: 'Discovery unrelated' })
    assert.equal(draft.status(), 201)
    const invited = await post(owner, '/api/v1/canvas', { title: 'Discovery invited' })
    const { canvas } = await invited.json()
    assert.equal((await post(owner, `/api/v1/canvas/${canvas.id}/access`, { action: 'grant', email, role: 'view' })).status(), 200)
    const { workspace } = await (await post(owner, '/api/v1/workspace', { name: 'Removed studio' })).json()
    assert.equal((await post(owner, `/api/v1/workspace/${workspace.id}/members`, { action: 'invite', email, role: 'member' })).status(), 200)
    assert.equal((await post(owner, `/api/v1/workspace/${workspace.id}/canvases`, { title: 'Discovery team' })).status(), 201)

    await viewer.goto(origin)
    await viewer.getByLabel('Search by canvas title').fill('Discovery')
    await viewer.getByRole('combobox', { name: 'Ownership', exact: true }).selectOption('shared')
    await viewer.getByRole('combobox', { name: 'Workspace', exact: true }).selectOption(workspace.id)
    await viewer.getByRole('combobox', { name: 'View', exact: true }).selectOption('list')
    await viewer.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('title')
    await viewer.getByRole('button', { name: 'Save view preference' }).click()
    await viewer.locator('a.card').filter({ hasText: 'Discovery team' }).waitFor()
    await viewer.getByRole('link', { name: 'Design tasks for Discovery team' }).waitFor()
    assert.equal(await viewer.getByRole('link', { name: /Discovery invited|Discovery unrelated/ }).count(), 0)

    assert.equal((await post(owner, `/api/v1/workspace/${workspace.id}/delete`, { confirm: true })).status(), 200)
    await viewer.reload()
    await viewer.getByRole('status').getByText(/That workspace is unavailable/).waitFor()
    assert.equal(await viewer.getByRole('link', { name: 'Design tasks for Discovery team' }).count(), 0)
    assert.equal(await viewer.getByLabel('Search by canvas title').inputValue(), 'Discovery')
    await viewer.getByRole('link', { name: /Discovery invited/ }).waitFor()
    assert.equal(await viewer.getByRole('link', { name: /Discovery unrelated/ }).count(), 0)
    const names = (await (await viewer.request.get(origin + '/api/v1/canvas?q=Discovery&ownership=shared')).json()).canvases
    assert.deepEqual(names.map((row: { title: string }) => row.title), ['Discovery invited'])

    await viewer.getByLabel('Search by canvas title').fill('No match')
    await viewer.getByRole('button', { name: 'Search', exact: true }).click()
    await viewer.getByRole('heading', { name: 'No matching canvases' }).waitFor()
    await viewer.getByRole('link', { name: 'Clear filters' }).click()
    await viewer.getByRole('link', { name: /Discovery invited/ }).waitFor()
    assert.equal(await viewer.getByRole('combobox', { name: 'View', exact: true }).inputValue(), 'list')
    assert.equal(await viewer.getByRole('combobox', { name: 'Sort', exact: true }).inputValue(), 'title')
  } finally {
    await browser.close()
  }
})

test('a designer edits pages, follows page links and duplicates a canvas', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.request.post(origin + '/register', {
      headers: { origin },
      form: { name: 'Page fixture', email: 'pages@example.test', password: 'browser pages fixture password' },
    })
    await page.goto(origin)
    await page.getByLabel('New canvas title').fill('Design pages')
    await page.getByRole('button', { name: 'New canvas' }).click()
    await page.getByRole('heading', { name: 'Design pages' }).waitFor()
    const source = page.url()

    await page.getByText('Edit pages', { exact: true }).click()
    await page.getByLabel('New page name').fill('Sketches')
    await page.getByRole('button', { name: 'Add page' }).click()
    await page.getByRole('link', { name: 'Sketches', exact: true }).waitFor()
    assert.equal(await page.getByRole('link', { name: 'Sketches', exact: true }).getAttribute('aria-current'), 'page')
    await page.getByText('Edit pages', { exact: true }).click()
    await page.getByLabel('Page background').fill('#123456')
    await page.getByRole('button', { name: 'Save background' }).click()
    assert.equal(await page.locator('.board').evaluate(board => getComputedStyle(board).backgroundColor), 'rgb(18, 52, 86)')
    await page.getByRole('link', { name: 'Page 1', exact: true }).click()
    assert.equal(await page.getByRole('link', { name: 'Page 1', exact: true }).getAttribute('aria-current'), 'page')
    await page.goto(source + '?page=' + 'a'.repeat(36))
    await page.getByRole('status').getByText(/That design target is unavailable/).waitFor()

    await page.getByText('Canvas actions', { exact: true }).click()
    await page.getByRole('button', { name: 'Duplicate canvas' }).click()
    await page.getByRole('heading', { name: 'Design pages (copy)' }).waitFor()
    assert.notEqual(page.url(), source)
    await page.getByRole('link', { name: 'Sketches', exact: true }).click()
    assert.equal(await page.locator('.board').evaluate(board => getComputedStyle(board).backgroundColor), 'rgb(18, 52, 86)')
  } finally {
    await browser.close()
  }
})

test('frame source and geometry render in an isolated preview after reload', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
    page.setDefaultTimeout(8000)
    await page.request.post(origin + '/register', {
      headers: { origin }, form: { name: 'Frame fixture', email: 'frame@example.test', password: 'browser frame fixture password' },
    })
    await page.goto(origin)
    await page.getByLabel('New canvas title').fill('Frame workspace')
    await page.getByRole('button', { name: 'New canvas' }).click()
    await page.getByLabel('New frame name').fill('Review screen')
    await page.getByRole('button', { name: 'Add frame' }).click()
    await page.getByLabel('HTML and CSS source').fill('<style>h2{color:rgb(31, 60, 95)}</style><h2>Design fixture</h2>')
    await page.getByLabel('Width', { exact: true }).fill('512')
    await page.getByRole('button', { name: 'Save frame' }).click()
    const iframe = page.locator('iframe[title="Review screen preview"]')
    const heading = iframe.contentFrame().getByRole('heading', { name: 'Design fixture' })
    await heading.waitFor()
    assert.equal(await heading.evaluate(node => getComputedStyle(node).color), 'rgb(31, 60, 95)')
    assert.equal((await iframe.boundingBox())?.width, 512)
    await page.reload()
    await heading.waitFor()
    assert.equal(await page.getByLabel('Width', { exact: true }).inputValue(), '512')
    await page.getByRole('button', { name: 'Approve current frame' }).click()
    await page.getByText('Approved · Revision 1', { exact: true }).waitFor()
    await page.getByLabel('Width', { exact: true }).fill('640')
    await page.getByRole('button', { name: 'Save frame' }).click()
    await page.getByText('Needs review', { exact: true }).waitFor()
    await page.getByText('Version history', { exact: true }).click()
    await page.getByRole('combobox', { name: 'Restore revision', exact: true }).selectOption('1')
    await page.getByRole('button', { name: 'Restore frame' }).click()
    await page.getByRole('button', { name: 'Save frame' }).waitFor()
    assert.equal(await page.getByLabel('Width', { exact: true }).inputValue(), '512')
    await page.getByRole('button', { name: 'Undo my frame edit' }).click()
    assert.equal(await page.getByLabel('Width', { exact: true }).inputValue(), '640')
    await page.getByRole('button', { name: 'Redo my frame edit' }).click()
    assert.equal(await page.getByLabel('Width', { exact: true }).inputValue(), '512')
    await page.getByRole('button', { name: 'Zoom in' }).click()
    assert.equal(await page.locator('[data-zoom-level]').textContent(), '125%')
    const anchorDrift = await page.locator('.frame-board').evaluate(board => {
      const stage = board.querySelector<HTMLElement>('.frame-stage')!
      const anchor = 96
      const before = (board.scrollLeft + anchor) / Number(stage.style.zoom)
      const rect = board.getBoundingClientRect()
      board.dispatchEvent(new WheelEvent('wheel', {
        ctrlKey: true, deltaY: -80, clientX: rect.left + anchor, clientY: rect.top + 96, cancelable: true,
      }))
      const after = (board.scrollLeft + anchor) / Number(stage.style.zoom)
      return Math.abs(before - after)
    })
    assert.ok(anchorDrift < 2)
    const viewport = page.locator('.frame-board')
    const left = await viewport.evaluate(board => board.scrollLeft)
    await viewport.press('ArrowRight')
    assert.ok(await viewport.evaluate(board => board.scrollLeft) > left)
    await page.getByRole('button', { name: 'Fit frame' }).click()
    await page.getByRole('button', { name: 'Actual size' }).click()
    assert.equal(await page.locator('[data-zoom-level]').textContent(), '100%')

    const frameLink = await page.locator('aside').getByRole('link', { name: 'Review screen', exact: true }).getAttribute('href')
    assert.ok(frameLink)
    await page.getByText('Guides', { exact: true }).click()
    await page.getByLabel('Guide position').fill('180')
    await page.getByRole('button', { name: 'Add guide' }).click()
    await page.locator('[data-guide="x,180"]').waitFor()
    await page.goto(origin + frameLink)
    await page.getByLabel('X', { exact: true }).fill('175')
    await page.getByLabel('Snap position to guides').check()
    await page.getByRole('button', { name: 'Save frame' }).click()
    assert.equal(await page.getByLabel('X', { exact: true }).inputValue(), '180')
    await page.getByText('Guides', { exact: true }).click()
    await page.getByRole('button', { name: 'Undo my last guide' }).click()
    assert.equal(await page.locator('[data-guide]').count(), 0)
    await page.goto(origin + frameLink)
    assert.equal(await page.getByLabel('X', { exact: true }).inputValue(), '180')
    await page.getByRole('button', { name: 'Lock frame' }).click()
    await page.getByRole('button', { name: 'Unlock frame' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Save frame' }).count(), 0)
  } finally {
    await browser.close()
  }
})

test('rulers and measurements use design coordinates at maximum zoom and cancelled guides stay unsaved', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
    page.setDefaultTimeout(8000)
    const headers = { origin }
    const registration = await page.request.post(origin + '/register', {
      headers, form: { name: 'Ruler fixture', email: 'ruler@example.test', password: 'ruler fixture password' },
    })
    assert.equal(registration.status(), 200)
    const created = await page.request.post(origin + '/api/v1/canvas', { headers, data: { title: 'Ruler checks' } })
    assert.equal(created.status(), 201)
    const { canvas } = await created.json()
    const frame = await page.request.post(origin + '/api/v1/canvas/' + canvas.id + '/frames', {
      headers, data: { action: 'create', page: canvas.pages[0].id, title: 'One pixel', x: 30, y: 26, width: 1, height: 1 },
    })
    assert.equal(frame.status(), 201)
    const canvasUrl = origin + '/canvas/' + canvas.id
    await page.goto(canvasUrl)
    for (let count = 0; count < 8; count++) {
      await page.getByRole('button', { name: 'Zoom in' }).click()
    }
    assert.equal(await page.locator('[data-zoom-level]').textContent(), '400%')
    assert.equal((await page.locator('.stage-frame').boundingBox())?.width, 4)

    const board = page.locator('.frame-board')
    await page.locator('.stage-frame').scrollIntoViewIfNeeded()
    const ruler = page.locator('[data-ruler="x"]')
    await ruler.scrollIntoViewIfNeeded()
    const box = await board.boundingBox()
    const rulerBox = await ruler.boundingBox()
    assert.ok(box && rulerBox)
    await page.waitForFunction(() => {
      const surface = document.querySelector<HTMLCanvasElement>('[data-ruler="x"]')!
      return surface.getContext('2d')!.getImageData(0, 0, surface.width, surface.height).data.some(channel => channel !== 0)
    })
    const scrollLeft = await board.evaluate(element => element.scrollLeft)
    const stageOrigin = await page.locator('.frame-stage').evaluate(stage =>
      stage.getBoundingClientRect().left + Number((stage as HTMLElement).dataset.originX) * 4)
    let x = Math.round(box.x + 220)
    if (Number.isInteger((x - stageOrigin) / 4)) x++
    const position = Math.round((x - stageOrigin) * 25) / 100
    assert.equal(Number.isInteger(position), false)
    const guide = page.locator(`[data-guide="x,${position}"]`)
    const y = box.y + 72

    await page.mouse.move(x, rulerBox.y + 8)
    await page.mouse.down()
    await page.mouse.move(x, y)
    await page.locator('.guide-preview').waitFor()
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.locator('.guide-preview').waitFor({ state: 'hidden' })
    assert.equal(page.url(), canvasUrl)
    assert.equal(await page.locator('[data-guide]').count(), 0)
    assert.equal(database.prepare('SELECT count(*) AS count FROM page_guides').get()?.count, 0)

    await page.getByRole('button', { name: 'Measure', exact: true }).click()
    await page.mouse.move(box.x + 95, box.y + 75)
    await page.mouse.down()
    await page.mouse.move(box.x + 215, box.y + 235)
    await page.mouse.up()
    const distance = page.getByLabel('Distance in canvas pixels')
    assert.equal(await distance.textContent(), '50 px')
    await board.press('Enter')
    await board.press('ArrowRight')
    await board.press('Enter')
    assert.equal(await distance.textContent(), '12 px')
    await board.evaluate((element, left) => { element.scrollLeft = left }, scrollLeft)

    await page.keyboard.down('Alt')
    await page.mouse.move(x, rulerBox.y + 8)
    await page.mouse.down()
    await page.mouse.move(x, y)
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await guide.waitFor()
    await page.reload()
    await guide.waitFor()
    await page.getByText('Guides', { exact: true }).click()
    await page.getByRole('button', { name: 'Undo my last guide' }).click()
    assert.equal(await page.locator('[data-guide]').count(), 0)
  } finally {
    await browser.close()
  }
})

test('frame gestures commit revision-checked geometry and content fit uses the isolated preview', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
    page.setDefaultTimeout(8000)
    const headers = { origin }
    await page.request.post(origin + '/register', {
      headers, form: { name: 'Gesture fixture', email: 'gesture@example.test', password: 'frame gesture fixture password' },
    })
    const created = await page.request.post(origin + '/api/v1/canvas', { headers, data: { title: 'Spatial editing' } })
    assert.equal(created.status(), 201)
    const { canvas } = await created.json()
    await page.goto(origin + '/canvas/' + canvas.id)
    await page.getByRole('button', { name: 'Draw frame' }).click()
    const board = page.locator('.frame-board')
    await board.scrollIntoViewIfNeeded()
    const bounds = await board.boundingBox()
    assert.ok(bounds)
    await page.mouse.move(bounds.x + 110, bounds.y + 95)
    await page.mouse.down()
    await page.mouse.move(bounds.x + 290, bounds.y + 245)
    await page.locator('.frame-gesture-preview').waitFor()
    assert.equal(database.prepare('SELECT count(*) AS count FROM frames').get()?.count, 0)
    await page.mouse.up()
    await page.locator('[data-edit-frame]').waitFor()
    assert.equal(await page.getByLabel('Width', { exact: true }).inputValue(), '180')
    assert.equal(await page.getByLabel('Height', { exact: true }).inputValue(), '150')

    async function drag(handle: string, x: number, y: number, release = true) {
      const grip = page.locator(`[data-frame-handle="${handle}"]`)
      await grip.scrollIntoViewIfNeeded()
      const box = await grip.boundingBox()
      assert.ok(box)
      const left = box.x + box.width / 2
      const top = box.y + box.height / 2
      await page.mouse.move(left, top)
      await page.mouse.down()
      await page.mouse.move(left + x, top + y)
      await page.locator('.frame-gesture-preview').waitFor()
      if (release) await page.mouse.up()
    }
    async function waitForRevision(revision: number) {
      await page.locator(`[data-edit-frame][data-frame-revision="${revision}"]`).waitFor()
    }
    const startX = Number(await page.getByLabel('X', { exact: true }).inputValue())
    await drag('move', 45, 25)
    await waitForRevision(1)
    assert.equal(Number(await page.getByLabel('X', { exact: true }).inputValue()), startX + 45)
    await drag('resize', 40, 20, false)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await waitForRevision(1)
    assert.equal(await page.getByLabel('Width', { exact: true }).inputValue(), '180')

    await drag('resize', 40, 20)
    await waitForRevision(2)
    assert.equal(await page.getByLabel('Width', { exact: true }).inputValue(), '220')
    assert.equal(await page.getByLabel('Height', { exact: true }).inputValue(), '170')
    await drag('rotate', 28, 115)
    await waitForRevision(3)
    const rotation = Number(await page.getByLabel('Rotation', { exact: true }).inputValue())
    assert.ok(rotation > 30 && rotation < 80)

    await page.getByLabel('HTML and CSS source').fill('<section style="width:280px;height:125px">Fixed-size content</section>')
    await page.getByRole('button', { name: 'Save frame' }).click()
    await waitForRevision(4)
    await page.getByRole('button', { name: 'Fit to content' }).click()
    await waitForRevision(5)
    assert.equal(await page.getByLabel('Width', { exact: true }).inputValue(), '280')
    assert.equal(await page.getByLabel('Height', { exact: true }).inputValue(), '125')
    await page.reload()
    await waitForRevision(5)
    assert.equal(await page.getByLabel('Height', { exact: true }).inputValue(), '125')

    const frameId = await page.locator('[data-edit-frame]').getAttribute('data-edit-frame')
    const otherSave = await page.request.post(origin + '/api/v1/canvas/' + canvas.id + '/frames', {
      headers, data: { action: 'edit', frame: frameId, revision: 5, x: startX + 80, rotation: 0 },
    })
    assert.equal(otherSave.status(), 200)
    await drag('move', 15, 15)
    await page.getByText('The frame changed in another session. Reload and try again.').waitFor()
    assert.equal(database.prepare('SELECT x FROM frames WHERE id = ?').get(frameId)?.x, startX + 80)
  } finally {
    await browser.close()
  }
})

test('frame-local path drawing is cancellable, clipped, editable and undoable', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
    page.setDefaultTimeout(8000)
    const headers = { origin }
    await page.request.post(origin + '/register', {
      headers, form: { name: 'Graphics fixture', email: 'graphics@example.test', password: 'layer drawing fixture password' },
    })
    const created = await page.request.post(origin + '/api/v1/canvas', { headers, data: { title: 'Graphics workshop' } })
    assert.equal(created.status(), 201)
    const { canvas } = await created.json()
    const frameResult = await page.request.post(origin + '/api/v1/canvas/' + canvas.id + '/frames', {
      headers, data: { action: 'create', page: canvas.pages[0].id, title: 'Drawing frame', width: 180, height: 160 },
    })
    assert.equal(frameResult.status(), 201)
    const { frame } = await frameResult.json()
    const url = `${origin}/canvas/${canvas.id}?page=${canvas.pages[0].id}&frame=${frame.id}`
    await page.goto(url)

    async function drawAcrossEdge() {
      await page.getByRole('combobox', { name: 'Graphic type' }).selectOption('path')
      await page.getByRole('button', { name: 'Draw graphic' }).click()
      const stageFrame = page.locator('[data-edit-frame]')
      await stageFrame.scrollIntoViewIfNeeded()
      const box = await stageFrame.boundingBox()
      assert.ok(box)
      await page.mouse.move(box.x + 32, box.y + 42)
      await page.mouse.down()
      await page.mouse.move(box.x + 72, box.y + 90)
      await page.mouse.move(box.x + 200, box.y + 110)
      await page.locator('.graphic-gesture-preview polyline').waitFor()
    }

    await drawAcrossEdge()
    await page.keyboard.press('Escape')
    await page.mouse.up()
    assert.equal(database.prepare('SELECT layer_document FROM frames WHERE id = ?').get(frame.id)?.layer_document, '[]')

    await drawAcrossEdge()
    await page.mouse.up()
    const layer = page.getByText('New path · path', { exact: true })
    await layer.waitFor()
    let document = JSON.parse(String(database.prepare('SELECT layer_document FROM frames WHERE id = ?').get(frame.id)?.layer_document))
    assert.equal(document[0].points.at(-1)[0], 180)
    await layer.click()
    await page.getByLabel('Path points').fill('10,20\n40,60\n80,20')
    await page.getByLabel('Path closure').selectOption('on')
    await page.getByRole('button', { name: 'Save layer' }).click()
    await page.locator('[data-frame-revision="2"]').waitFor()
    const preview = page.locator('iframe[title="Drawing frame preview"]').contentFrame()
    assert.equal(await preview.locator('svg path').getAttribute('d'), 'M10 20 L40 60 L80 20 Z')
    await page.getByRole('button', { name: 'Undo my frame edit' }).click()
    await page.locator('[data-frame-revision="3"]').waitFor()
    document = JSON.parse(String(database.prepare('SELECT layer_document FROM frames WHERE id = ?').get(frame.id)?.layer_document))
    assert.equal(document[0].closed, false)
    await page.getByLabel('X', { exact: true }).fill('150')
    await page.getByRole('button', { name: 'Save frame' }).click()
    await page.locator('[data-frame-revision="4"]').waitFor()
    assert.equal(await preview.locator('svg path').count(), 1)

    await page.goto(`${origin}/canvas/${canvas.id}?page=${canvas.pages[0].id}`)
    await page.getByRole('combobox', { name: 'Graphic type' }).selectOption('ellipse')
    await page.getByRole('button', { name: 'Draw page graphic' }).click()
    const board = page.locator('.frame-board')
    await board.scrollIntoViewIfNeeded()
    const bounds = await board.boundingBox()
    assert.ok(bounds)
    await page.mouse.move(bounds.x + 300, bounds.y + 100)
    await page.mouse.down()
    await page.mouse.move(bounds.x + 400, bounds.y + 164)
    await page.mouse.up()
    const ellipse = page.locator('.page-layer-artwork ellipse')
    await ellipse.waitFor()
    assert.equal(await ellipse.getAttribute('rx'), '50')
    await page.getByRole('button', { name: 'Undo page graphic' }).click()
    await ellipse.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Redo page graphic' }).click()
    await ellipse.waitFor()
    await page.getByRole('checkbox', { name: 'New ellipse', exact: true }).check()
    await page.getByRole('button', { name: 'Frame selected graphics' }).click()
    await page.getByText('New ellipse · ellipse', { exact: true }).waitFor()
    await ellipse.waitFor({ state: 'detached' })
    const enclosed = page.locator('iframe[title="Enclosed graphics preview"]').contentFrame()
    await enclosed.locator('svg ellipse').waitFor()
    assert.equal(await enclosed.locator('svg ellipse').getAttribute('rx'), '50')
  } finally {
    await browser.close()
  }
})

test('text range formatting and group layout survive reload and a removed layer rejects stale edits', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const headers = { origin }
    await page.request.post(origin + '/register', {
      headers, form: { name: 'Typography fixture', email: 'type@example.test', password: 'typography layout fixture' },
    })
    const created = await page.request.post(origin + '/api/v1/canvas', { headers, data: { title: 'Type design' } })
    const { canvas } = await created.json()
    const api = `${origin}/api/v1/canvas/${canvas.id}/frames`
    const pageId = canvas.pages[0].id
    const createdFrame = await page.request.post(api, {
      headers, data: { action: 'create', page: pageId, title: 'Type study', width: 460, height: 340 },
    })
    const { frame } = await createdFrame.json()
    async function layerAction(revision: number, fields: object) {
      const response = await page.request.post(api, { headers, data: { action: 'layer', frame: frame.id, revision, ...fields } })
      assert.equal(response.status(), 200)
      return JSON.parse((await response.json()).frame.layer_document)
    }
    const [text] = await layerAction(0, { operation: 'add', kind: 'text', name: 'Heading', text: 'ABCDEF', x: 60, y: 40 })
    const [, box] = await layerAction(1, { operation: 'add', kind: 'rect', name: 'Accent', x: 140, y: 10, width: 40, height: 30 })
    await layerAction(2, { operation: 'format', layer: text.id, start: 0, end: 3, bold: 'on' })
    await layerAction(3, { operation: 'format', layer: text.id, start: 3, end: 6, italic: 'on' })
    const url = `${origin}/canvas/${canvas.id}?page=${pageId}&frame=${frame.id}`
    await page.goto(url)
    const heading = page.getByText('Heading · text', { exact: true })
    await heading.click()
    await page.getByLabel('Choose text').evaluate((element: HTMLTextAreaElement) => {
      element.focus()
      element.setSelectionRange(1, 5)
    })
    await page.getByLabel('Underline').selectOption('on')
    await page.getByRole('button', { name: 'Apply formatting' }).click()
    await page.locator('[data-frame-revision="5"]').waitFor()
    const preview = page.locator('iframe[title="Type study preview"]').contentFrame()
    assert.deepEqual(await preview.locator('text tspan[font-weight="700"]').allTextContents(), ['A', 'BC'])
    assert.deepEqual(await preview.locator('text tspan[font-style="italic"]').allTextContents(), ['DE', 'F'])
    assert.deepEqual(await preview.locator('text tspan[text-decoration="underline"]').allTextContents(), ['BC', 'DE'])
    await layerAction(5, { operation: 'group', layers: [text.id, box.id] })
    await page.reload()
    await page.getByText('Group · group', { exact: true }).click()
    await page.getByLabel('Group layout').selectOption('column')
    await page.getByLabel('Group gap').fill('18')
    await page.getByRole('button', { name: 'Save layer' }).click()
    await page.locator('[data-frame-revision="7"]').waitFor()
    const placement = preview.locator('svg g[transform^="translate"]').last()
    const moved = await placement.getAttribute('transform')
    assert.notEqual(moved, 'translate(0 0)')
    await page.reload()
    assert.equal(await placement.getAttribute('transform'), moved)
    await page.getByRole('button', { name: 'Undo my frame edit' }).click()
    await page.locator('[data-frame-revision="8"]').waitFor()
    assert.equal(await placement.getAttribute('transform'), 'translate(0 0)')

    await page.getByText('Group · group', { exact: true }).click()
    await heading.click()
    await page.getByLabel('Layer text').fill('Stale draft')
    await layerAction(8, { operation: 'delete', layer: text.id })
    await page.getByRole('button', { name: 'Save layer' }).last().click()
    await page.getByText('The frame changed in another session. Reload and try again.', { exact: true }).waitFor()
    const rejected = await page.request.post(api, {
      headers, data: { action: 'layer', frame: frame.id, revision: 9, operation: 'format', layer: text.id, start: 0, end: 1, bold: 'on' },
    })
    assert.equal(rejected.status(), 404)
    await page.goto(url)
    assert.equal(await heading.count(), 0)
  } finally {
    await browser.close()
  }
})

test('layer search and area selection lead to stable reparent, clipboard paste and authorized deep links', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 1400, height: 1000 } })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const headers = { origin }
    await page.request.post(origin + '/register', {
      headers, form: { name: 'Layers fixture', email: 'layers@example.test', password: 'clipboard workflow fixture' },
    })
    const created = await page.request.post(origin + '/api/v1/canvas', { headers, data: { title: 'Layer object study' } })
    const { canvas } = await created.json()
    const pageId = canvas.pages[0].id
    const api = origin + '/api/v1/canvas/' + canvas.id + '/pages'
    const revision = () => Number(database.prepare('SELECT pages_revision FROM canvases WHERE id = ?').get(canvas.id)?.pages_revision)
    const save = (fields: object) => page.request.post(api, {
      headers, data: { action: 'layer', page: pageId, revision: revision(), ...fields },
    })
    for (const [index, name] of ['First', 'Second', 'Base', 'Accent'].entries()) {
      assert.equal((await save({ operation: 'add', kind: 'rect', name, x: 10 + index * 60, y: 30, width: 40, height: 30 })).status(), 200)
    }
    const snapshot = () => JSON.parse(String(database.prepare('SELECT layer_document FROM pages WHERE id = ?').get(pageId)?.layer_document))
    const [first, second, base, accent] = snapshot()
    assert.equal((await save({ operation: 'group', layers: [base.id, accent.id], name: 'Destination' })).status(), 200)
    const destination = snapshot()[2]
    const url = origin + '/canvas/' + canvas.id + '?page=' + pageId
    await page.goto(url)
    const firstSelect = page.getByRole('checkbox', { name: 'First', exact: true })
    const secondSelect = page.getByRole('checkbox', { name: 'Second', exact: true })
    await page.getByLabel('Find layers').fill('Accent')
    await page.getByText('Accent · rect', { exact: true }).waitFor()
    await firstSelect.waitFor({ state: 'hidden' })
    await page.getByLabel('Find layers').clear()
    await firstSelect.waitFor()

    await page.getByRole('button', { name: 'Select area' }).click()
    const board = page.getByRole('region', { name: 'Canvas viewport' }).or(page.locator('.frame-board'))
    await board.scrollIntoViewIfNeeded()
    const stage = page.locator('.frame-stage')
    const rect = await stage.boundingBox()
    const originX = Number(await stage.getAttribute('data-origin-x'))
    const originY = Number(await stage.getAttribute('data-origin-y'))
    assert.ok(rect)
    await page.mouse.move(rect.x + originX + 4, rect.y + originY + 20)
    await page.mouse.down()
    await page.mouse.move(rect.x + originX + 115, rect.y + originY + 66)
    await page.mouse.up()
    assert.equal(await firstSelect.isChecked(), true)
    assert.equal(await secondSelect.isChecked(), true)
    await page.getByLabel('Destination group').selectOption(destination.id)
    const moved = page.waitForResponse(response => response.url() === api && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Move selected layers' }).click()
    assert.equal((await moved).status(), 200)
    await page.locator('[data-layer-node="' + destination.id + '"] [data-layer-node="' + first.id + '"]').waitFor()
    assert.deepEqual(snapshot()[0].children.map((item: { name: string }) => item.name), ['Base', 'Accent', 'First', 'Second'])

    await firstSelect.uncheck()
    await page.getByRole('button', { name: 'Copy selected layers' }).click()
    await page.getByText('Selected layers copied.', { exact: true }).waitFor()
    await page.getByText('Paste layers', { exact: true }).click()
    await page.getByRole('button', { name: 'Read clipboard' }).click()
    await page.waitForFunction(() => (document.querySelector('textarea[name=payload]') as HTMLTextAreaElement).value.includes('Second'))
    const pasted = page.waitForResponse(response => response.url() === api && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Paste into destination' }).click()
    assert.equal((await pasted).status(), 200)
    const copy = snapshot()[1]
    assert.notEqual(copy.id, second.id)
    await page.locator('[data-layer-node="' + copy.id + '"]').waitFor()
    assert.equal(await page.locator('[data-layer-node="' + copy.id + '"]').getByRole('checkbox').isChecked(), true)
    assert.equal((await save({ operation: 'edit', layer: copy.id, name: 'Copied second' })).status(), 200)
    assert.equal(snapshot()[0].children.at(-1).name, 'Second')

    const link = url + '&element=' + second.id
    await page.goto(link)
    await page.getByText('Second · rect', { exact: true }).waitFor()
    assert.equal(await secondSelect.isChecked(), true)
    const unauthenticated = await browser.newPage()
    await unauthenticated.goto(link)
    assert.equal(new URL(unauthenticated.url()).pathname, '/signin')
    assert.equal(new URL(unauthenticated.url()).searchParams.get('next'), new URL(link).pathname + new URL(link).search)
    await unauthenticated.close()

    assert.equal((await save({ operation: 'lock', layer: destination.id })).status(), 200)
    assert.equal((await save({ operation: 'edit', layer: second.id, x: 400 })).status(), 409)
    assert.equal((await save({ operation: 'unlock', layer: destination.id })).status(), 200)
    assert.equal((await save({ operation: 'delete', layer: destination.id })).status(), 200)
    const payload = JSON.stringify({ type: 'designdesk-layers', version: 1, layers: [copy] })
    assert.equal((await save({ operation: 'paste', payload, parent: destination.id })).status(), 404)
  } finally {
    await browser.close()
  }
})

test('collaborators see committed revisions and reconnect without duplicating a lost acknowledgment', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const owner = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
    const viewer = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
    owner.setDefaultTimeout(8000)
    viewer.setDefaultTimeout(8000)
    const headers = { origin }
    for (const [page, name, email] of [[owner, 'Live owner', 'live-owner@example.test'], [viewer, 'Live viewer', 'live-viewer@example.test']] as const) {
      assert.equal((await page.request.post(origin + '/register', {
        headers, form: { name, email, password: 'realtime fixture passphrase' },
      })).status(), 200)
    }
    const created = await owner.request.post(origin + '/api/v1/canvas', { headers, data: { title: 'Realtime design' } })
    const { canvas } = await created.json()
    const base = origin + '/api/v1/canvas/' + canvas.id
    const initial = canvas.pages[0].id
    assert.equal((await owner.request.post(base + '/access', {
      headers, data: { action: 'grant', email: 'live-viewer@example.test', role: 'view' },
    })).status(), 200)
    const url = origin + '/canvas/' + canvas.id + '?page=' + initial
    await owner.goto(url)
    await viewer.goto(url)
    assert.equal((await viewer.request.post(base + '/presence', {
      headers, data: { page: initial, x: 0, y: 0, zoom: 1, scrollLeft: 0, scrollTop: 0 },
    })).status(), 403)
    assert.equal((await viewer.request.post(base + '/frames', {
      headers, data: { action: 'create', page: initial, title: 'Denied' },
    })).status(), 403)

    let dropped = false
    await owner.route(base + '/frames', async route => {
      if (dropped) return route.continue()
      dropped = true
      const response = await route.fetch()
      assert.equal(response.status(), 201)
      await route.abort()
    })
    await owner.getByRole('button', { name: 'Draw frame' }).click()
    const board = owner.locator('.frame-board')
    const box = await board.boundingBox()
    assert.ok(box)
    await owner.mouse.move(box.x + 85, box.y + 95)
    await owner.mouse.down()
    await owner.mouse.move(box.x + 210, box.y + 180)
    await owner.mouse.up()
    await owner.locator('[data-edit-frame]').waitFor()
    await viewer.locator('iframe[title="Untitled frame preview"]').waitFor()
    assert.equal(database.prepare('SELECT count(*) AS total FROM frames WHERE canvas_id = ?').get(canvas.id)?.total, 1)
    const frameId = await owner.locator('[data-edit-frame]').getAttribute('data-edit-frame')
    assert.ok(frameId)

    await viewer.context().setOffline(true)
    await viewer.getByText('Connection interrupted. Reconnecting…', { exact: true }).waitFor()
    assert.equal((await owner.request.post(base + '/frames', {
      headers, data: { action: 'edit', frame: frameId, revision: 0, title: 'Recovered on reconnect', width: 235 },
    })).status(), 200)
    await viewer.context().setOffline(false)
    await viewer.locator('iframe[title="Recovered on reconnect preview"]').waitFor({ timeout: 12_000 })
    assert.equal(await viewer.locator('iframe[title="Recovered on reconnect preview"]').getAttribute('width'), '235')

    await owner.locator('iframe[title="Recovered on reconnect preview"]').waitFor()
    await owner.bringToFront()
    const publishedZoom = owner.waitForResponse(response => response.url() === base + '/presence' &&
      response.ok() && response.request().postDataJSON().zoom === 1.25)
    await owner.getByRole('button', { name: 'Zoom in' }).click()
    await publishedZoom
    await viewer.getByRole('combobox', { name: 'Follow editor' }).waitFor()
    const editorId = await viewer.getByRole('option', { name: 'Live owner' }).getAttribute('value')
    assert.ok(editorId)
    await viewer.getByRole('combobox', { name: 'Follow editor' }).selectOption(editorId)
    await viewer.waitForFunction(() => document.querySelector('[data-zoom-level]')?.textContent === '125%')
  } finally {
    await browser.close()
  }
})

test('prototype starts on the configured frame, plays nested overlays, and refreshes live', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const owner = await browser.newPage()
    const viewer = await browser.newPage()
    const headers = { origin }
    for (const [page, name] of [[owner, 'author'], [viewer, 'reviewer']] as const) {
      assert.equal((await page.request.post(origin + '/register', {
        headers, data: { name, email: name + '@example.test', password: 'synthetic prototype passphrase' },
      })).status(), 200)
    }
    const response = await owner.request.post(origin + '/api/v1/canvas', { headers, data: { title: 'Flow fixture' } })
    const { canvas } = await response.json()
    const pageId = canvas.pages[0].id
    const base = origin + '/api/v1/canvas/' + canvas.id
    assert.equal((await owner.request.post(base + '/access', {
      headers, data: { action: 'grant', email: 'reviewer@example.test', role: 'view' },
    })).status(), 200)
    async function makeFrame(title: string) {
      const result = await owner.request.post(base + '/frames', { headers, data: { action: 'create', page: pageId, title, source: '<p>' + title + '</p>' } })
      assert.equal(result.status(), 201)
      return (await result.json()).frame.id as string
    }
    const detail = await makeFrame('Details')
    const start = await makeFrame('Home')
    const nested = await makeFrame('Confirmation')
    let revision = 0
    async function update(data: object) {
      const result = await owner.request.post(base + '/prototype', { headers, data: { ...data, revision } })
      assert.equal(result.status(), 200, await result.text())
      revision = (await result.json()).revision
    }
    await update({ operation: 'start', page: pageId, frame: start })
    await update({ operation: 'hotspot', frame: start, label: 'Show details', trigger: 'click', action: 'overlay', target: detail })
    await update({ operation: 'hotspot', frame: detail, label: 'Show confirmation', trigger: 'click', action: 'overlay', target: nested })
    const layerWrite = await owner.request.post(base + '/frames', {
      headers, data: { action: 'layer', frame: start, revision: 0, operation: 'add', kind: 'rect' },
    })
    assert.equal(layerWrite.status(), 200)
    const layer = JSON.parse((await layerWrite.json()).frame.layer_document)[0].id
    await update({ operation: 'hotspot', frame: start, layer, label: 'Hidden timer', trigger: 'delay', delay: 100, action: 'navigate', target: nested })
    assert.equal((await owner.request.post(base + '/frames', {
      headers, data: { action: 'layer', frame: start, revision: 1, operation: 'hide', layer },
    })).status(), 200)
    assert.equal((await viewer.request.post(base + '/prototype', { headers, data: { operation: 'start', frame: detail, page: pageId, revision } })).status(), 403)

    await viewer.goto(origin + '/canvas/' + canvas.id + '/prototype')
    await viewer.frameLocator('iframe[title="Home preview"]').getByText('Home', { exact: true }).waitFor()
    await viewer.getByRole('button', { name: 'Show details' }).click()
    await viewer.getByRole('dialog', { name: 'Details', exact: true }).waitFor()
    await viewer.getByRole('button', { name: 'Show confirmation' }).click()
    await viewer.getByRole('dialog', { name: 'Confirmation', exact: true }).waitFor()
    await viewer.keyboard.press('Escape')
    await viewer.getByRole('dialog', { name: 'Details', exact: true }).waitFor()
    await viewer.getByRole('button', { name: 'Back', exact: true }).click()
    await viewer.getByRole('button', { name: 'Show details' }).waitFor()

    const copied = await owner.request.post(base + '/duplicate', { headers, data: {} })
    const { canvas: copy } = await copied.json()
    const copiedFlow = await (await owner.request.get(origin + '/api/v1/canvas/' + copy.id + '/prototype')).json()
    assert.notEqual(copiedFlow.start, start)
    assert.equal(copiedFlow.screens.find((screen: { id: string }) => screen.id === copiedFlow.start).title, 'Home')
    assert.notEqual(copiedFlow.hotspots[0].target, detail)
    assert.equal(copiedFlow.hotspots[0].broken, false)

    assert.equal((await owner.request.post(base + '/frames', {
      headers, data: { action: 'edit', frame: start, revision: 2, source: '<p>Published design revision</p>' },
    })).status(), 200)
    await viewer.frameLocator('iframe[title="Home preview"]').getByText('Published design revision').waitFor()
    assert.equal((await owner.request.post(base + '/frames', {
      headers, data: { action: 'delete', frame: detail, revision: 0, confirm: true },
    })).status(), 200)
    await viewer.getByRole('button', { name: 'Show details' }).waitFor({ state: 'detached' })
    await owner.goto(origin + '/canvas/' + canvas.id + '/prototype?edit=1')
    await owner.getByText('Broken connection').first().waitFor()
  } finally {
    await browser.close()
  }
})

test('appearance persists, the starter requires no key, and gallery copies survive withdrawal', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const owner = await browser.newPage({ colorScheme: 'light' })
    const reader = await browser.newPage()
    const headers = { origin }
    for (const [page, name] of [[owner, 'publisher'], [reader, 'reader']] as const) {
      assert.equal((await page.request.post(origin + '/register', {
        headers, data: { name, email: name + '@example.test', password: 'synthetic experience passphrase' },
      })).status(), 200)
    }
    await owner.goto(origin)
    await owner.getByRole('button', { name: 'Explore a starter canvas' }).click()
    await owner.getByRole('heading', { name: 'Starter canvas' }).waitFor()
    const canvasUrl = owner.url()
    const canvas = new URL(canvasUrl).pathname.split('/').at(-1)
    assert.ok(canvas)
    await owner.emulateMedia({ colorScheme: 'dark' })
    await owner.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'dark')
    await owner.goto(origin + '/account')
    await owner.getByLabel('Language').selectOption('pt-BR')
    await owner.getByLabel('Theme').selectOption('light')
    await owner.getByRole('button', { name: 'Save appearance' }).click()
    await owner.getByRole('heading', { name: 'Aparência' }).waitFor()
    await owner.goto(origin)
    await owner.getByRole('heading', { name: 'Todas as telas' }).waitFor()
    await owner.goto(canvasUrl)
    await owner.getByRole('heading', { name: 'Páginas' }).waitFor()
    await owner.getByRole('button', { name: 'Adicionar quadro' }).waitFor()
    assert.equal(await owner.locator('html').getAttribute('lang'), 'pt-BR')
    assert.equal(await owner.locator('html').evaluate(root => getComputedStyle(root).colorScheme), 'light')

    const feedback = { id: 'a71f2ed9-ece5-4631-908f-6a29696d9b5b', body: 'A sample feedback entry', category: 'idea' }
    for (let repeat = 0; repeat < 2; repeat++) {
      const sent = await owner.request.post(origin + '/feedback', { headers, data: feedback })
      assert.equal(sent.status(), 200)
      assert.match(await sent.text(), /Feedback received/)
    }
    assert.equal(database.prepare('SELECT count(*) AS total FROM product_feedback').get()?.total, 1)
    const publish = origin + '/api/v1/canvas/' + canvas + '/publication'
    assert.equal((await owner.request.post(publish, { headers, data: { action: 'publish' } })).status(), 200)
    const copy = origin + '/api/v1/gallery/' + canvas + '/copy'
    assert.equal((await reader.request.post(copy, { headers, data: {} })).status(), 404)
    assert.equal((await owner.request.post(publish, { headers, data: { action: 'publish', includeContent: true } })).status(), 200)
    await reader.goto(origin + '/gallery')
    await reader.frameLocator('iframe[title="Starter canvas preview"]').getByText('Your first design').waitFor()
    await reader.getByRole('button', { name: 'Copy to my canvases' }).click()
    await reader.getByRole('heading', { name: 'Starter canvas (copy)' }).waitFor()
    const copyUrl = reader.url()
    assert.equal((await owner.request.post(publish, { headers, data: { action: 'unpublish' } })).status(), 200)
    assert.equal((await reader.request.post(copy, { headers, data: {} })).status(), 404)
    await reader.goto(copyUrl)
    await reader.getByRole('heading', { name: 'Starter canvas (copy)' }).waitFor()
  } finally {
    await browser.close()
  }
})

test('uploaded fonts and cropped transparent media survive reload and export while guidance respects review', { timeout: 30_000 }, async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const owner = await browser.newPage()
    const reader = await browser.newPage()
    const headers = { origin }
    for (const [page, name] of [[owner, 'media-owner'], [reader, 'media-reader']] as const) {
      assert.equal((await page.request.post(origin + '/register', {
        headers, data: { name, email: name + '@example.test', password: 'synthetic asset fixture passphrase' },
      })).status(), 200)
    }
    const { canvas } = await (await owner.request.post(origin + '/api/v1/canvas', { headers, data: { title: 'Brand design' } })).json()
    const base = origin + '/api/v1/canvas/' + canvas.id
    const page = canvas.pages[0].id
    const frameResponse = await owner.request.post(base + '/frames', { headers, data: { action: 'create', page, title: 'Example', source: '<h1>A</h1>' } })
    assert.equal(frameResponse.status(), 201)
    const { frame } = await frameResponse.json()
    async function upload(kind: string, name: string, extension: string, mimeType: string) {
      // These tiny, original fixtures contain a triangle glyph and a 2×2 RGBA image.
      const buffer = readFileSync(new URL('../../test/fixtures/' + extension, import.meta.url))
      const response = await owner.request.post(base + '/media', { headers, multipart: { kind, name,
        file: { name: extension, mimeType, buffer } } })
      assert.equal(response.status(), 201, await response.text())
      return (await response.json()).id as string
    }
    const font = await upload('font', 'Triangle', 'triangle.woff2', 'font/woff2')
    const mediaUrl = origin + '/canvas/' + canvas.id + '/media'
    await owner.goto(mediaUrl)
    const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url)).toString('base64')
    await owner.evaluate(encoded => {
      const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
      const transfer = new DataTransfer()
      transfer.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }))
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
    }, png)
    await owner.getByLabel('Asset name').fill('Transparent tiles')
    await owner.getByRole('button', { name: 'Upload' }).click()
    await owner.getByText('Transparent tiles · image').waitFor()
    const catalog = await (await owner.request.get(base + '/media')).json()
    const image = catalog.media.find((item: { kind: string }) => item.kind === 'image')?.id
    assert.ok(image)
    assert.equal((await owner.request.post(base + '/media', { headers, multipart: { kind: 'image', name: 'Fake image',
      file: { name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('plain text fixture') } } })).status(), 422)
    const attach = await owner.request.post(base + '/media', { headers, data: {
      operation: 'apply', frame: frame.id, revision: 0, font, image, x: 50, y: 0, w: 50, h: 100,
    } })
    assert.equal(attach.status(), 200, await attach.text())
    const path = origin + '/canvas/' + canvas.id + '/frames/' + frame.id + '/preview'
    assert.equal((await reader.request.get(path + '?export=1')).status(), 404)
    await owner.goto(origin + '/canvas/' + canvas.id + '?frame=' + frame.id)
    for (let reload = 0; reload < 2; reload++) {
      const artwork = owner.frameLocator('iframe[title="Example preview"]')
      await artwork.getByText('A', { exact: true }).waitFor()
      assert.equal(await artwork.locator('svg').getAttribute('viewBox'), '1 0 1 2')
      const loaded = await artwork.locator('body').evaluate(async () => {
        const fonts = await document.fonts.load('16px DesignDeskCustom', 'A')
        return fonts.filter(font => font.status === 'loaded').length
      })
      assert.equal(loaded, 1)
      if (!reload) await owner.reload()
    }
    const download = await owner.request.get(path + '?export=1')
    assert.match(download.headers()['content-disposition'] ?? '', /attachment/)
    assert.match(await download.text(), /data:font\/woff2.*|data:image\/png/s)
    assert.equal((await owner.request.post(base + '/media', { headers, data: { operation: 'remove', id: font } })).status(), 409)

    let revision = 0
    async function memory(fields: object) {
      const response = await owner.request.post(base + '/guidance', { headers, data: { ...fields, revision } })
      assert.equal(response.status(), 200, await response.text())
      const value = await response.json()
      revision = value.revision
      return value
    }
    await memory({ operation: 'guide', title: 'Design rules', guide: 'Keep the interface readable.' })
    await memory({ operation: 'pin', frame: frame.id })
    const accepted = (await memory({ operation: 'propose', frame: frame.id, text: 'Use accessible contrast.' })).proposals[0].id
    const rejected = (await memory({ operation: 'propose', text: 'Remove all labels.' })).proposals[1].id
    assert.equal((await owner.request.post(base + '/frames', { headers, data: { action: 'delete', frame: frame.id, revision: 1, confirm: true } })).status(), 200)
    await memory({ operation: 'accept', proposal: accepted })
    await memory({ operation: 'reject', proposal: rejected })
    await owner.goto(origin + '/canvas/' + canvas.id + '/guidance')
    await owner.getByText('Example · Frame unavailable').first().waitFor()
    const exported = await owner.request.get(base + '/guidance?format=markdown')
    const guide = await exported.text()
    assert.match(guide, /Use accessible contrast/)
    assert.doesNotMatch(guide, /Remove all labels/)
    assert.equal((await reader.request.get(base + '/guidance')).status(), 404)
  } finally {
    await browser.close()
  }
})
