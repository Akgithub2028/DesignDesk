import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

test('Chromium loads DesignDesk capture and keeps Send disabled on an ineligible tab', { timeout: 30_000 }, async t => {
  const extension = fileURLToPath(new URL('../integrations/chromium', import.meta.url))
  const profile = await mkdtemp(join(tmpdir(), 'designdesk-extension-'))
  let context
  t.after(async () => {
    await context?.close()
    await rm(profile, { recursive: true, force: true })
  })
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  })
  const page = context.pages()[0] ?? await context.newPage()
  await page.goto('chrome://extensions')
  const item = page.locator('extensions-item').filter({ hasText: 'DesignDesk Tab Capture' })
  await item.waitFor({ state: 'attached' })
  const extensionId = await item.getAttribute('id')
  assert.match(extensionId ?? '', /^[a-p]{32}$/)
  await page.goto('chrome-extension://' + extensionId + '/popup.html')
  await page.getByRole('heading', { name: 'Capture this tab' }).waitFor()
  await page.getByRole('button', { name: 'Read visible content' }).click()
  await page.getByRole('status').getByText('Open an ordinary HTTP or HTTPS page', { exact: false }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Send capture' }).isDisabled(), true)
})
