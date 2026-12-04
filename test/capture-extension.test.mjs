import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCapture, submitCapture } from '../integrations/chromium/capture.mjs'

const url = 'https://app.example.test/screen?private=value'
const origin = 'https://design.example.test'
const token = 'dd_capture_' + 'a'.repeat(64)
const tab = { id: 7, url }
const capture = { tabId: 7, url, route: '/screen', title: 'Screen', source: '<main>Visible document</main>',
  width: 600, height: 400, excerpt: 'Visible document' }

test('an ineligible or inaccessible tab cannot produce a proposed capture', async () => {
  const browser = { tabs: { query: async () => [{ id: 7, url: 'chrome://settings' }] }, scripting: {
    executeScript: async () => assert.fail('Ineligible tabs cannot be read'),
  } }
  await assert.rejects(readCapture(browser), /ordinary HTTP or HTTPS/)
  browser.tabs.query = async () => [tab]
  browser.scripting.executeScript = async () => { throw new Error('Tab permission denied') }
  await assert.rejects(readCapture(browser), /permission denied/)
})

test('a denied destination or expired tab permission prevents capture transmission', async () => {
  const browser = { permissions: { request: async () => false }, tabs: { query: async () => [tab] }, scripting: {
    executeScript: async () => { throw new Error('Tab permission expired') },
  } }
  const transmit = async () => assert.fail('No content may be sent without current permission')
  await assert.rejects(submitCapture(browser, capture, origin, token, transmit), /Destination access was denied/)
  browser.permissions.request = async () => true
  await assert.rejects(submitCapture(browser, capture, origin, token, transmit), /Tab permission expired/)
  browser.tabs.query = async () => [{ ...tab, url: 'https://other.example.test/' }]
  await assert.rejects(submitCapture(browser, capture, origin, token, transmit), /active tab changed/)
})

test('capture sends only the confirmed screen to the selected DesignDesk instance', async () => {
  const browser = { permissions: { request: async request => {
    assert.deepEqual(request.origins, [origin + '/*'])
    return true
  } }, tabs: { query: async () => [tab] }, scripting: {
    executeScript: async () => [{ result: url }],
  } }
  const canvas = 'a'.repeat(36), page = 'b'.repeat(36), frame = 'c'.repeat(36)
  const captureResult = await submitCapture(browser, capture, origin, token, async (endpoint, request) => {
    assert.equal(endpoint.href, origin + '/api/v1/capture-sync')
    assert.equal(request.credentials, 'omit')
    assert.equal(request.redirect, 'error')
    assert.deepEqual(JSON.parse(request.body), { screens: [{ route: '/screen', title: 'Screen',
      source: '<main>Visible document</main>', width: 600, height: 400 }] })
    return Response.json({ canvas, page, screens: [{ status: 'created', frame }] })
  })
  assert.equal(captureResult.link, origin + '/canvas/' + canvas + '?page=' + page + '&frame=' + frame)
})
