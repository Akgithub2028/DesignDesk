import assert from 'node:assert/strict'
import { once } from 'node:events'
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
