import assert from 'node:assert/strict'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { readConfig } from '../src/config.js'
import { isPublicAssetAddress } from '../src/asset-import.js'
import { openDatabase } from '../src/database.js'
import { createNotifications } from '../src/notifications.js'
import { changeLayerDocument, frameLayers, layerBounds, layerOverlay } from '../src/layers.js'
import { createApp } from '../src/server.js'
import { RequestError } from '../src/http.js'
import { localOccurrence } from '../src/automations.js'

test('typography preserves styled runs, graphemes and safe links across range and content edits', () => {
  let document = changeLayerDocument('[]', { operation: 'add', kind: 'text', text: 'ABCDEF😀' })
  const id = frameLayers(document)[0]!.id
  const format = (start: number, end: number, fields: object) => {
    document = changeLayerDocument(document, { operation: 'format', layer: id, start, end, ...fields })
  }
  format(0, 3, { bold: 'on' })
  format(3, 6, { italic: 'on', runFill: '#234567' })
  format(1, 5, { underline: 'on', link: 'https://example.test/design' })
  let layer = frameLayers(document)[0]!
  assert.equal(layer.kind, 'text')
  assert.deepEqual(layer.runs, [
    { text: 'A', style: { bold: true } },
    { text: 'BC', style: { bold: true, underline: true, link: 'https://example.test/design' } },
    { text: 'DE', style: { italic: true, fill: '#234567', underline: true, link: 'https://example.test/design' } },
    { text: 'F', style: { italic: true, fill: '#234567' } },
    { text: '😀', style: {} },
  ])
  assert.throws(() => format(6, 7, { bold: 'on' }), /complete characters/)
  assert.throws(() => format(1, 3, { link: 'javascript:alert(1)' }), /HTTPS/)
  format(1, 5, { linkMode: 'clear' })
  document = changeLayerDocument(document, { operation: 'edit', layer: id, text: 'ABC<DE\nF😀',
    font: 'monospace', alignment: 'center', list: 'numbered', rotation: 15, opacity: 0.6 })
  layer = frameLayers(document)[0]!
  assert.equal(layer.kind, 'text')
  assert.equal(layer.runs?.map(run => run.text).join(''), layer.text)
  assert.equal(layer.runs?.[1]?.style.bold, true)
  assert.equal(layer.runs?.[2]?.style.italic, true)
  assert.match(layerOverlay(document), /font-family="monospace"/)
  assert.match(layerOverlay(document), /rotate\(15 /)
  assert.match(layerOverlay(document), /&lt;/)
  assert.match(layerOverlay(document), /2\. /)
  assert.doesNotMatch(layerOverlay(document), /example\.test|javascript:/)
})

test('group flow wraps at a fixed width and preserves placed geometry when ungrouped', () => {
  let document = '[]'
  for (const x of [20, 80, 160]) {
    document = changeLayerDocument(document, { operation: 'add', kind: 'rect', x, y: 15, width: 30, height: 20 })
  }
  document = changeLayerDocument(document, { operation: 'group', layers: frameLayers(document).map(layer => layer.id) })
  const group = frameLayers(document)[0]!
  document = changeLayerDocument(document, { operation: 'edit', layer: group.id, direction: 'row', gap: 5, padding: 10, wrap: 65 })
  assert.deepEqual(layerBounds(document, false), [20, 15, 105, 80])
  document = changeLayerDocument(document, { operation: 'ungroup', layer: group.id })
  assert.deepEqual(frameLayers(document).map(layer => {
    assert.equal(layer.kind, 'rect')
    return [layer.x, layer.y]
  }), [[30, 25], [65, 25], [30, 50]])
})

test('selection reparenting respects stable order, locks, cycles and validated independent clipboard identities', () => {
  let document = '[]'
  function change(fields: Record<string, unknown>) {
    document = changeLayerDocument(document, fields)
    return frameLayers(document)
  }
  for (const name of ['A', 'B', 'C', 'D', 'E', 'F']) change({ operation: 'add', kind: 'rect', name })
  const [a, b, c, d, e, f] = frameLayers(document).map(layer => layer.id)
  const [source] = change({ operation: 'group', layers: [d, c, b, a], name: 'Source' })
  const [, destination] = change({ operation: 'group', layers: [f, e], name: 'Destination' })
  assert.ok(source && destination)
  const [nested] = change({ operation: 'group', layers: [b, a], name: 'Nested' })
  assert.equal(nested?.kind, 'group')
  const group = nested.children[0]!
  assert.throws(() => change({ operation: 'reparent', layers: [nested.id], parent: group.id }), /descendants/)
  assert.throws(() => change({ operation: 'reparent', layers: ['from-another-page'], parent: destination.id }), /unavailable/)
  const result = change({ operation: 'reparent', layers: [d, c], parent: destination.id })
  const next = result[1]
  assert.equal(next?.kind, 'group')
  assert.deepEqual(next.children.map(layer => layer.name), ['E', 'F', 'C', 'D'])
  change({ operation: 'lock', layer: source.id })
  assert.throws(() => change({ operation: 'edit', layer: a, x: 500 }), /Unlock/)
  assert.throws(() => change({ operation: 'cut', layers: [group.id] }), /Unlock/)
  assert.throws(() => change({ operation: 'reparent', layers: [c], parent: group.id }), /Unlock/)
  change({ operation: 'unlock', layer: source.id })
  change({ operation: 'hide', layer: a })
  assert.equal((layerOverlay(document).match(/<rect /g) ?? []).length, 5)
  change({ operation: 'show', layer: a })
  const payload = JSON.stringify({ type: 'designdesk-layers', version: 1, layers: [next] })
  const pasted = change({ operation: 'paste', payload }).at(-1)!
  assert.equal(pasted.kind, 'group')
  assert.notEqual(next.id, pasted.id)
  assert.notEqual(next.children[2]!.id, pasted.children[2]!.id)
  change({ operation: 'edit', layer: pasted.children[2]!.id, name: 'Copy changed', x: 600 })
  assert.equal(frameLayers(document).flatMap(layer => layer.kind === 'group' ? layer.children : [])
    .filter(layer => layer.id === c)[0]?.name, 'C')
  change({ operation: 'delete', layer: next.id })
  assert.throws(() => change({ operation: 'paste', payload, parent: next.id }), /unavailable/)
  const malformed = JSON.stringify({ type: 'designdesk-layers', version: 1,
    layers: [{ kind: 'text', text: 'A', runs: [{ text: 'A', style: { link: 'javascript:alert(1)' } }] }] })
  assert.throws(() => change({ operation: 'paste', payload: malformed }), /HTTPS/)
})

test('page writes are revision checked and canvas copies remain independent after source deletion', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'designdesk-design-'))
  const path = join(folder, 'design.sqlite')
  const config = readConfig({})
  let database = openDatabase(path)
  let server = createApp(database, config)

  async function start() {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  }
  async function stop() {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  }
  await start()
  t.after(async () => {
    await stop()
    rmSync(folder, { force: true, recursive: true })
  })

  const password = 'design fixture passphrase'
  const request = (route: string, cookie = '', fields?: object) => fetch(config.origin.origin + route, {
    method: fields ? 'POST' : 'GET',
    redirect: 'manual',
    headers: { cookie, origin: config.origin.origin, 'content-type': 'application/json' },
    body: fields ? JSON.stringify(fields) : undefined,
  })
  const session = (response: Response) => response.headers.getSetCookie()[0]?.split(';')[0] ?? ''
  async function register(email: string) {
    const response = await request('/register', '', { email, name: 'Design fixture', password })
    assert.equal(response.status, 303)
    return session(response)
  }
  const owner = await register('owner@example.test')
  const editor = await register('editor@example.test')
  const outsider = await register('outsider@example.test')
  const { canvas } = await (await request('/api/v1/canvas', owner, { title: 'Source' })).json()
  const { canvas: unrelated } = await (await request('/api/v1/canvas', outsider, { title: 'Private' })).json()
  const source = '/api/v1/canvas/' + canvas.id
  const pagePath = source + '/pages'
  const first = canvas.pages[0].id
  assert.equal((await request(source + '/access', owner, { action: 'grant', email: 'editor@example.test', role: 'edit' })).status, 200)
  assert.equal((await request(source + '/duplicate', outsider, {})).status, 404)
  assert.equal((await request(pagePath, editor, { action: 'delete', page: first, revision: 0, confirm: true })).status, 409)

  const createdPage = await request(pagePath, owner, { action: 'add', title: 'Overview', revision: 0 })
  assert.equal(createdPage.status, 200)
  const { active: second } = await createdPage.json()
  assert.equal((await request(pagePath, editor, { action: 'order', pages: [second, first], revision: 0 })).status, 409)
  assert.equal((await request(pagePath, editor, { action: 'order', pages: [second, unrelated.pages[0].id], revision: 1 })).status, 422)
  const reordered = await request(pagePath, editor, { action: 'order', pages: [second, first], revision: 1 })
  assert.equal(reordered.status, 200)
  const { pages: ordered } = await reordered.json()
  assert.deepEqual(ordered.map((page: { id: string }) => page.id), [second, first])
  assert.equal((await request(pagePath, owner, { action: 'background', page: second, background: '#323641', revision: 2 })).status, 200)
  assert.equal((await request(pagePath, outsider, { action: 'add', title: 'Denied', revision: 3 })).status, 404)
  const stale = await (await request(source + '?page=' + unrelated.pages[0].id, owner)).json()
  assert.equal(stale.unavailableTarget, true)
  assert.equal(stale.page.id, second)
  const deep = '/canvas/' + canvas.id + '?page=' + first + '&element=' + unrelated.pages[0].id
  const signedOut = await request(deep)
  const login = new URL(signedOut.headers.get('location')!, config.origin)
  assert.equal(login.searchParams.get('next'), deep)
  const resumed = await request('/signin', '', { email: 'owner@example.test', password, next: deep })
  assert.equal(resumed.headers.get('location'), deep)

  const framePath = source + '/frames'
  const raw = '<h1 style="color:#253056" onclick="test()">Design sample</h1><script>test()</script><meta http-equiv="refresh" content="0">'
  const createFrame = await request(framePath, owner, { action: 'create', page: first, title: 'Design sample', source: raw })
  assert.equal(createFrame.status, 201)
  const { frame } = await createFrame.json()
  assert.equal((await request(framePath, outsider, { action: 'create', page: first, title: 'Denied' })).status, 404)
  assert.equal((await request(framePath, editor, { action: 'edit', frame: frame.id, revision: 0, source: 'x'.repeat(24577) })).status, 422)
  assert.equal((await request(framePath, editor, { action: 'edit', frame: frame.id, revision: 0, width: 512 })).status, 200)
  assert.equal((await request(framePath, owner, { action: 'edit', frame: frame.id, revision: 0, width: 200 })).status, 409)
  assert.equal((await request(framePath, owner, { action: 'lock', frame: frame.id, revision: 1 })).status, 200)
  assert.equal((await request(framePath, editor, { action: 'edit', frame: frame.id, revision: 2, width: 200 })).status, 409)
  assert.equal((await request(framePath, editor, { action: 'unlock', frame: frame.id, revision: 2 })).status, 409)
  assert.equal((await request(framePath, owner, { action: 'unlock', frame: frame.id, revision: 2 })).status, 200)
  const previewPath = `/canvas/${canvas.id}/frames/${frame.id}/preview`
  const preview = await request(previewPath, editor)
  assert.equal(preview.status, 200)
  assert.match(preview.headers.get('content-security-policy') ?? '', /sandbox; default-src 'none'/)
  const safe = await preview.text()
  assert.match(safe, /<h1 style="color:#253056">Design sample<\/h1>/)
  assert.doesNotMatch(safe, /onclick|<script|http-equiv/)
  assert.equal((await request(previewPath, outsider)).status, 404)

  const measurement = await request(previewPath + '?measure=1&revision=3', editor)
  assert.equal(measurement.status, 200)
  const policy = measurement.headers.get('content-security-policy') ?? ''
  const nonce = /script-src 'nonce-([^']+)'/.exec(policy)?.[1]
  assert.ok(nonce)
  assert.match(policy, /sandbox allow-scripts; .*default-src 'none'/)
  assert.doesNotMatch(policy, /allow-same-origin/)
  const measurementDocument = await measurement.text()
  assert.equal(measurementDocument.match(/<script/g)?.length, 1)
  assert.ok(measurementDocument.includes('<script nonce="' + nonce + '">'))
  assert.doesNotMatch(measurementDocument, /onclick|http-equiv/)
  assert.equal((await request(previewPath + '?measure=1', outsider)).status, 404)

  assert.equal((await request(framePath, editor, { action: 'transfer', frame: frame.id, page: unrelated.pages[0].id, revision: 3 })).status, 404)
  assert.equal((await request(framePath, editor, { action: 'transfer', frame: frame.id, page: second, revision: 3 })).status, 200)
  const moved = await (await request(source + '?page=' + first + '&frame=' + frame.id, owner)).json()
  assert.equal(moved.frame.id, frame.id)
  assert.equal(moved.page.id, second)
  assert.equal(moved.frame.width, 512)
  const approved = await request(framePath, editor, { action: 'approve', frame: frame.id, revision: 4 })
  assert.equal(approved.status, 200)
  assert.equal((await approved.json()).frame.approved_revision, 4)
  const positioned = await request(framePath, owner, { action: 'edit', frame: frame.id, revision: 5, x: 72 })
  assert.equal((await positioned.json()).frame.approval, 'approved')
  assert.equal((await (await request(framePath + '?page=' + second + '&approved=1', owner)).json()).frames.length, 1)
  assert.equal((await request(framePath, editor, { action: 'approve', frame: frame.id, revision: 5 })).status, 409)
  const revised = await request(framePath, owner, {
    action: 'edit', frame: frame.id, revision: 6, width: 640, source: '<h1>Revised document</h1>',
  })
  assert.equal((await revised.json()).frame.approval, 'needs-review')
  assert.equal((await (await request(framePath + '?page=' + second + '&approved=1', owner)).json()).frames.length, 0)
  const historyPath = framePath + '/' + frame.id + '/history'
  const history = await (await request(historyPath, editor)).json()
  assert.equal(history.history[0].revision, 7)
  assert.equal(history.history[0].author, 'Design fixture')
  assert.equal((await request(historyPath, outsider)).status, 404)
  assert.equal((await request(framePath, owner, { action: 'restore', frame: frame.id, revision: 7, version: 9999 })).status, 404)
  const restored = await request(framePath, owner, { action: 'restore', frame: frame.id, revision: 7, version: 4 })
  assert.equal(restored.status, 200)
  const restoredFrame = (await restored.json()).frame
  assert.equal(restoredFrame.source, raw)
  assert.equal(restoredFrame.revision, 8)
  assert.equal(restoredFrame.x, 72)
  assert.equal(restoredFrame.width, 512)
  assert.match(await (await request(previewPath + '?revision=7', editor)).text(), /Revised document/)
  const { frame: independent } = await (await request(framePath, editor, {
    action: 'create', page: second, title: 'Independent collaborator frame', source: '<p>Separate work</p>',
  })).json()
  assert.equal((await request(framePath, editor, { action: 'undo', frame: frame.id, revision: 8 })).status, 409)
  assert.equal((await request(framePath, owner, { action: 'undo', frame: frame.id, revision: 7 })).status, 409)
  const undone = await request(framePath, owner, { action: 'undo', frame: frame.id, revision: 8 })
  assert.equal(undone.status, 200)
  assert.equal((await undone.json()).frame.width, 640)
  const redone = await request(framePath, owner, { action: 'redo', frame: frame.id, revision: 9 })
  assert.equal(redone.status, 200)
  assert.equal((await redone.json()).frame.width, 512)
  const otherFrame = (await (await request(framePath + '/' + independent.id, owner)).json()).frame
  assert.equal(otherFrame.source, '<p>Separate work</p>')
  assert.equal(otherFrame.revision, 0)
  assert.equal((await request(pagePath, editor, { action: 'delete', page: second, revision: 3, confirm: true })).status, 409)
  const third = await (await request(pagePath, owner, { action: 'add', title: 'Temporary', revision: 3 })).json()
  const deletion = await request(pagePath, owner, { action: 'delete', page: third.active, revision: 4, confirm: true })
  assert.equal(deletion.status, 200)
  assert.equal((await request(framePath, editor, { action: 'transfer', frame: frame.id, page: third.active, revision: 10 })).status, 404)

  const commenter = await register('commenter@example.test')
  assert.equal((await request(source + '/access', owner, { action: 'grant', email: 'commenter@example.test', role: 'comment' })).status, 200)
  const discussion = source + '/comments'
  const opened = await request(discussion, editor, {
    body: 'Do not copy discussion', page: second, frame: frame.id, mention: 'commenter@example.test',
  })
  assert.equal(opened.status, 201)
  const { root } = await opened.json()
  assert.equal((await request(discussion, commenter, { action: 'reply', thread: root, body: 'Shared thread reply' })).status, 201)
  assert.equal((await request(discussion, commenter, { action: 'resolve', thread: root })).status, 403)
  assert.equal((await request(discussion, owner, { action: 'resolve', thread: root })).status, 201)
  assert.equal((await request(discussion, commenter, { action: 'reply', thread: root, body: 'Closed thread reply' })).status, 409)
  assert.equal((await request(discussion, editor, { action: 'reopen', thread: root })).status, 201)
  const { comments: threads } = await (await request(discussion, commenter)).json()
  assert.equal(threads[0].replies[0].body, 'Shared thread reply')
  assert.match(threads[0].anchor, new RegExp(frame.id))
  assert.equal((await request(discussion)).status, 401)
  const pin = await request(discussion, commenter, { body: 'Spatial pin', page: second, x: 220, y: 180 })
  assert.equal(pin.status, 201)
  const pinId = (await pin.json()).id
  const boardPath = '/canvas/' + canvas.id + '?page=' + second
  const boardPage = await (await request(boardPath, owner)).text()
  assert.match(boardPage, new RegExp('href="#thread-' + pinId + '" data-comment-pin="220,180"'))
  const share = await request(source + '/share', owner, { action: 'generate', role: 'view' })
  const guestPath = new URL((await share.json()).link).pathname
  const guestHtml = await (await request(guestPath)).text()
  assert.doesNotMatch(guestHtml, /data-comment-pin|Spatial pin|Shared thread reply/)
  const guestStream = await request(guestPath + '/events')
  const chunks = guestStream.body!.getReader()
  const firstEvent = await chunks.read()
  assert.doesNotMatch(new TextDecoder().decode(firstEvent.value), /Spatial pin|Shared thread reply|comments/)
  await chunks.cancel()
  assert.equal((await request('/api/v1/canvas/' + unrelated.id + '/comments', outsider,
    { action: 'reply', thread: root, body: 'Cross-canvas reply' })).status, 404)
  const copied = await request(source + '/duplicate', editor, {})
  assert.equal(copied.status, 201)
  const { canvas: copy } = await copied.json()
  const copyPath = '/api/v1/canvas/' + copy.id
  assert.equal(copy.workspace_id, null)
  assert.notEqual(copy.pages[0].id, second)
  assert.equal(copy.pages[0].background, '#323641')
  const copiedList = await (await request(copyPath + '/frames?page=' + copy.pages[0].id, editor)).json()
  assert.equal(copiedList.frames[0].width, 512)
  assert.notEqual(copiedList.frames[0].id, frame.id)
  assert.equal(copiedList.frames[0].approval, 'draft')
  assert.equal((await request(copyPath, owner)).status, 404)
  assert.deepEqual(await (await request(copyPath + '/comments', editor)).json(), { comments: [] })
  assert.equal((await request(copyPath + '/pages', editor, { action: 'rename', page: copy.pages[0].id, title: 'Independent edit', revision: 0 })).status, 200)
  assert.equal((await (await request(pagePath, owner)).json()).pages[0].title, 'Overview')
  assert.equal((await request(pagePath, owner, { action: 'delete', page: second, destination: first, revision: 5, confirm: true })).status, 200)
  const surviving = await (await request(framePath + '/' + frame.id, owner)).json()
  assert.equal(surviving.frame.id, frame.id)
  assert.equal(surviving.frame.page_id, first)
  assert.equal(surviving.frame.width, 512)
  const movedThread = (await (await request(discussion, commenter)).json()).comments.find((item: { id: number }) => item.id === root)
  assert.match(movedThread.anchor, new RegExp(first))
  const deleteFrame = await request(framePath, owner, { action: 'delete', frame: frame.id, revision: surviving.frame.revision, confirm: true })
  assert.equal(deleteFrame.status, 200)
  const staleThread = (await (await request(discussion, commenter)).json()).comments.find((item: { id: number }) => item.id === root)
  assert.equal(staleThread.anchorMissing, true)
  assert.equal(staleThread.replies[0].body, 'Shared thread reply')
  assert.equal((await request(source + '/delete', editor, { confirm: true })).status, 403)
  assert.equal((await request(source + '/delete', owner, {})).status, 422)
  assert.equal((await request(source + '/delete', owner, { confirm: true })).status, 200)

  await stop()
  database = openDatabase(path)
  server = createApp(database, config)
  await start()
  assert.equal((await request(source, owner)).status, 404)
  const persisted = await (await request(copyPath, editor)).json()
  assert.equal(persisted.canvas.pages[0].title, 'Independent edit')
  assert.equal(persisted.canvas.pages[0].background, '#323641')
  const copiedFrame = await (await request(copyPath + '/frames/' + copiedList.frames[0].id, editor)).json()
  assert.equal(copiedFrame.frame.source, raw)
  assert.equal(copiedFrame.frame.width, 512)
  const copiedPage = persisted.canvas.pages[0].id
  const guidePath = copyPath + '/pages'
  assert.equal((await request(guidePath, editor, {
    action: 'add-guide', page: copiedPage, revision: 1, axis: 'x', position: 180,
  })).status, 200)
  assert.equal((await request(guidePath, editor, { action: 'undo-guide', page: copiedPage, revision: 1 })).status, 409)
  const snapped = await request(copyPath + '/frames', editor, {
    action: 'edit', frame: copiedFrame.frame.id, revision: 0, x: 176, snap: true,
  })
  assert.equal((await snapped.json()).frame.x, 180)
  const freePlacement = await request(copyPath + '/frames', editor, {
    action: 'edit', frame: copiedFrame.frame.id, revision: 1, x: 176, snap: false,
  })
  assert.equal((await freePlacement.json()).frame.x, 176)
  assert.equal((await request(guidePath, editor, { action: 'undo-guide', page: copiedPage, revision: 2 })).status, 200)
  assert.equal((await request(guidePath, editor, { action: 'undo-guide', page: copiedPage, revision: 3 })).status, 409)
  const unsnapped = await request(copyPath + '/frames', editor, {
    action: 'edit', frame: copiedFrame.frame.id, revision: 2, x: 176, snap: true,
  })
  assert.equal((await unsnapped.json()).frame.x, 176)

  const layerFramePath = copyPath + '/frames'
  const layerPreview = `/canvas/${copy.id}/frames/${copiedFrame.frame.id}/preview`
  const changeLayer = (revision: number, fields: object) => request(layerFramePath, editor, {
    action: 'layer', frame: copiedFrame.frame.id, revision, ...fields,
  })
  const pathResult = await changeLayer(3, {
    operation: 'add', kind: 'path', points: [[0, 5], [25, 40]], name: 'Route',
  })
  assert.equal(pathResult.status, 200)
  const painted = await pathResult.json()
  const [routeLayer] = JSON.parse(painted.frame.layer_document)
  assert.equal((await changeLayer(3, { operation: 'edit', layer: routeLayer.id, closed: true })).status, 409)
  assert.equal((await changeLayer(4, { operation: 'edit', layer: routeLayer.id, points: [[0, 0], ['bad', 3]] })).status, 422)
  const rectangle = await changeLayer(4, { operation: 'add', kind: 'rect', name: 'Panel' })
  assert.equal(rectangle.status, 200)
  const [, panel] = JSON.parse((await rectangle.json()).frame.layer_document)
  const grouped = await changeLayer(5, { operation: 'group', layers: [panel.id, routeLayer.id], name: 'Grouped drafts' })
  assert.equal(grouped.status, 200)
  const [group] = JSON.parse((await grouped.json()).frame.layer_document)
  assert.deepEqual(group.children.map((layer: { id: string }) => layer.id), [routeLayer.id, panel.id])
  assert.equal((await changeLayer(6, { operation: 'group', layers: [group.id, routeLayer.id] })).status, 422)
  assert.equal((await changeLayer(6, { operation: 'edit', layer: routeLayer.id, closed: true, points: [[0, 5], [20, 40], [40, 5]] })).status, 200)
  assert.match(await (await request(layerPreview, editor)).text(), /d="M0 5 L20 40 L40 5 Z"/)
  const undoLayer = await request(layerFramePath, editor, { action: 'undo', frame: copiedFrame.frame.id, revision: 7 })
  assert.equal(undoLayer.status, 200)
  const [restoredGroup] = JSON.parse((await undoLayer.json()).frame.layer_document)
  assert.equal(restoredGroup.children[0].closed, false)
  const redoLayer = await request(layerFramePath, editor, { action: 'redo', frame: copiedFrame.frame.id, revision: 8 })
  assert.equal(redoLayer.status, 200)
  assert.equal(JSON.parse((await redoLayer.json()).frame.layer_document)[0].children[0].closed, true)
  const copiedLayers = await request(copyPath + '/duplicate', editor, {})
  assert.equal(copiedLayers.status, 201)
  const { canvas: secondCopy } = await copiedLayers.json()
  const cloneList = await (await request('/api/v1/canvas/' + secondCopy.id + '/frames', editor)).json()
  const cloneFrame = await (await request('/api/v1/canvas/' + secondCopy.id + '/frames/' + cloneList.frames[0].id, editor)).json()
  const [cloneGroup] = JSON.parse(cloneFrame.frame.layer_document)
  assert.notEqual(cloneGroup.id, group.id)
  assert.notEqual(cloneGroup.children[0].id, routeLayer.id)
  assert.deepEqual(cloneGroup.children[0].points, [[0, 5], [20, 40], [40, 5]])

  const pageGraphic = (revision: number, fields: object) => request(guidePath, editor, {
    page: copiedPage, revision, ...fields,
  })
  const pageRevision = (await (await request(guidePath, editor)).json()).revision
  const pageLayers = guidePath + '?page=' + copiedPage
  const added = await pageGraphic(pageRevision, { action: 'layer', operation: 'add', kind: 'ellipse', x: -10, y: 40 })
  assert.equal(added.status, 200)
  const getLayers = async (path: string) => JSON.parse((await (await request(path, editor)).json()).layerDocument)
  const [standalone] = await getLayers(pageLayers)
  assert.equal(standalone.kind, 'ellipse')
  assert.equal(standalone.x, -10)
  assert.equal((await pageGraphic(pageRevision, { action: 'undo-layer' })).status, 409)
  assert.equal((await pageGraphic(pageRevision + 1, { action: 'undo-layer' })).status, 200)
  assert.deepEqual(await getLayers(pageLayers), [])
  assert.equal((await pageGraphic(pageRevision + 2, { action: 'redo-layer' })).status, 200)
  const copiedArtwork = await pageGraphic(pageRevision + 3, { action: 'duplicate' })
  assert.equal(copiedArtwork.status, 200)
  const [independentArtwork] = await getLayers(guidePath + '?page=' + (await copiedArtwork.json()).active)
  assert.notEqual(independentArtwork.id, standalone.id)
  assert.equal(independentArtwork.x, -10)
  assert.equal((await request(guidePath + '?page=' + first, editor)).status, 404)
  const enclosure = await pageGraphic(pageRevision + 4, { action: 'enclose-layers', layers: [standalone.id] })
  assert.equal(enclosure.status, 200)
  assert.deepEqual(await getLayers(pageLayers), [])
  const enclosureId = (await enclosure.json()).frame
  const enclosed = await (await request(copyPath + '/frames/' + enclosureId, editor)).json()
  const [transferred] = JSON.parse(enclosed.frame.layer_document)
  assert.equal(transferred.id, standalone.id)
  assert.equal(enclosed.frame.x + transferred.x, standalone.x)
  assert.equal(enclosed.frame.y + transferred.y, standalone.y)
  assert.equal((await pageGraphic(pageRevision + 5, { action: 'undo-layer' })).status, 200)
  assert.equal((await getLayers(pageLayers))[0].id, standalone.id)
  assert.equal((await request(copyPath + '/frames/' + enclosureId, editor)).status, 404)
  const enclosedAgain = await pageGraphic(pageRevision + 6, { action: 'redo-layer' })
  assert.equal(enclosedAgain.status, 200)
  assert.equal((await enclosedAgain.json()).frame, enclosureId)
  assert.deepEqual(await getLayers(pageLayers), [])

  const { canvas: reversals } = await (await request('/api/v1/canvas', owner, { title: 'Reversal scope' })).json()
  const changes = '/api/v1/canvas/' + reversals.id
  const initial = reversals.pages[0].id
  const mutate = (actor: string, revision: number, fields: object) =>
    request(changes + '/pages', actor, { page: initial, revision, ...fields })
  assert.equal((await request(changes + '/access', owner, { action: 'grant', email: 'editor@example.test', role: 'edit' })).status, 200)
  const { active: adjacent } = await (await mutate(owner, 0, { action: 'add', title: 'Adjacent' })).json()
  assert.equal((await mutate(owner, 1, { action: 'rename', title: 'Owner page' })).status, 200)
  assert.equal((await mutate(editor, 2, { action: 'background', page: adjacent, background: '#397266' })).status, 200)
  assert.equal((await mutate(owner, 2, { action: 'undo-page' })).status, 409)
  const pageUndo = await mutate(owner, 3, { action: 'undo-page' })
  assert.equal(pageUndo.status, 200)
  const { pages: afterUndo } = await pageUndo.json()
  assert.equal(afterUndo[0].title, 'Page 1')
  assert.equal(afterUndo[1].background, '#397266')
  assert.equal((await mutate(owner, 4, { action: 'redo-page' })).status, 200)
  assert.equal((await mutate(editor, 5, { action: 'rename', title: 'Concurrent page edit' })).status, 200)
  assert.equal((await mutate(owner, 6, { action: 'undo-page' })).status, 409)
  assert.equal((await mutate(owner, 6, { action: 'add-guide', axis: 'x', position: 32 })).status, 200)
  assert.equal((await mutate(editor, 7, { action: 'add-guide', axis: 'y', position: 64 })).status, 200)
  assert.equal((await mutate(owner, 8, { action: 'undo-guide' })).status, 200)
  const guides = () => database.prepare('SELECT id, axis, position FROM page_guides WHERE page_id = ? ORDER BY axis').all(initial)
  assert.deepEqual(guides().map(guide => guide.axis), ['y'])
  assert.equal((await mutate(owner, 9, { action: 'redo-guide' })).status, 200)
  assert.deepEqual(guides().map(guide => guide.axis), ['x', 'y'])
  const vertical = guides()[0]!.id
  assert.equal((await mutate(editor, 10, { action: 'delete-guide', guide: vertical })).status, 200)
  assert.equal((await mutate(owner, 11, { action: 'undo-guide' })).status, 409)
  assert.equal((await mutate(editor, 11, { action: 'undo-guide' })).status, 200)
  assert.equal(guides()[0]!.id, vertical)

  const moving = await request(changes + '/frames', owner, { action: 'create', page: initial, title: 'Transfer reversal' })
  const { frame: movingFrame } = await moving.json()
  const moveFrame = (action: string, revision: number) =>
    request(changes + '/frames', owner, { action, revision, frame: movingFrame.id, page: adjacent })
  assert.equal((await moveFrame('transfer', 0)).status, 200)
  assert.equal((await (await moveFrame('undo', 1)).json()).page, initial)
  assert.equal((await (await moveFrame('redo', 2)).json()).page, adjacent)
  const removePage = await mutate(owner, 12, { action: 'delete', confirm: true, page: adjacent, destination: initial })
  assert.equal(removePage.status, 200)
  assert.equal((await request(changes + '/frames?page=' + adjacent, owner)).status, 404)
  const frameRoute = changes + '/frames/' + movingFrame.id
  assert.equal((await (await request(frameRoute, owner)).json()).frame.page_id, initial)
  const restoredPage = await mutate(owner, 13, { action: 'undo-page' })
  assert.equal(restoredPage.status, 200)
  assert.equal((await restoredPage.json()).active, adjacent)
  assert.equal((await (await request(frameRoute, owner)).json()).frame.page_id, adjacent)
  assert.equal((await mutate(owner, 14, { action: 'redo-page' })).status, 200)
  assert.equal((await (await request(frameRoute, owner)).json()).frame.page_id, initial)
  const duplicated = await mutate(editor, 15, { action: 'duplicate' })
  const { active: duplicatedId } = await duplicated.json()
  const duplicateFrames = await request(changes + '/frames?page=' + duplicatedId, editor)
  const duplicateId = (await duplicateFrames.json()).frames[0].id
  assert.equal((await mutate(editor, 16, { action: 'undo-page', page: duplicatedId })).status, 200)
  assert.equal((await request(changes + '/frames/' + duplicateId, editor)).status, 404)
  assert.equal((await mutate(editor, 17, { action: 'redo-page' })).status, 200)
  assert.equal((await request(changes + '/frames/' + duplicateId, editor)).status, 200)
})

test('frame streams retain the committed version, reject competing writes and commit once', async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  function post(path: string, fields: object, cookie = '') {
    return fetch(origin + path, { method: 'POST', redirect: 'manual',
      headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(fields) })
  }
  async function signUp(name: string) {
    const response = await post('/register', { name, email: name + '@example.test', password: 'synthetic stream secret' })
    assert.equal(response.status, 303)
    return response.headers.get('set-cookie')!.split(';')[0]!
  }
  const owner = await signUp('owner')
  const editor = await signUp('editor')
  const { canvas } = await (await post('/api/v1/canvas', { title: 'Stream fixture' }, owner)).json()
  const base = '/api/v1/canvas/' + canvas.id
  assert.equal((await post(base + '/access', { action: 'grant', email: 'editor@example.test', role: 'edit' }, owner)).status, 200)
  const created = await post(base + '/frames', { action: 'create', page: canvas.pages[0].id, title: 'Fixture', source: '<p>Saved</p>' }, owner)
  assert.equal(created.status, 201)
  const { frame } = await created.json()
  const change = (action: string, fields = {}, cookie = owner) =>
    post(base + '/frames', { action, frame: frame.id, revision: frame.revision, ...fields }, cookie)
  const begin = await change('stream-begin')
  assert.equal(begin.status, 200)
  const stream = (await begin.json()).stream.id
  assert.equal((await change('stream-begin', {}, editor)).status, 409)
  assert.equal((await change('stream-end', { stream }, editor)).status, 409)
  assert.equal((await change('approve', {}, editor)).status, 409)
  assert.equal((await change('restore', { version: 0 }, editor)).status, 409)
  assert.equal((await change('stream-chunk', { stream, offset: 4, chunk: 'Late' })).status, 409)
  const appended = await change('stream-chunk', { stream, offset: 0, chunk: '<p>Draft</p>' })
  assert.equal(appended.status, 200)
  assert.equal((await appended.json()).stream.length, 12)
  assert.equal((await change('stream-chunk', { stream, offset: 12, chunk: '<p>Final</p>' })).status, 200)
  const readFrame = () => fetch(origin + base + '/frames/' + frame.id, { headers: { cookie: editor } }).then(r => r.json())
  assert.equal((await readFrame()).frame.source, '<p>Saved</p>')
  const requestId = 'b3eedbd1-0cf0-4fbf-a800-112233445566'
  const finished = await change('stream-end', { stream, requestId })
  assert.equal(finished.status, 200)
  const committed = await finished.json()
  assert.equal(committed.frame.revision, frame.revision + 1)
  assert.equal(committed.frame.source, '<p>Draft</p><p>Final</p>')
  assert.deepEqual(await (await change('stream-end', { stream, requestId })).json(), committed)
  assert.equal((await readFrame()).frame.revision, committed.frame.revision)
  const preview = origin + '/canvas/' + canvas.id + '/frames/' + frame.id
  const firstStep = await fetch(preview + '/preview?revision=1&step=1', { headers: { cookie: editor } })
  assert.equal(firstStep.status, 200)
  const partial = await firstStep.text()
  assert.match(partial, /Draft/)
  assert.doesNotMatch(partial, /Final/)
  assert.equal((await fetch(preview + '/replay?revision=1&step=3', { headers: { cookie: editor } })).status, 404)
  assert.equal((await fetch(preview + '/replay?revision=1&step=2', { headers: { cookie: editor } })).status, 200)

  const other = (await (await post(base + '/frames', { action: 'create', page: canvas.pages[0].id, title: 'Second frame' }, owner)).json()).frame
  const selection = [{ frame: frame.id, revision: 1 }, { frame: other.id, revision: 0 }]
  const rejected = await post(base + '/approvals', {
    action: 'approve', frames: [selection[0], { ...selection[1], revision: 99 }],
  }, owner)
  assert.equal(rejected.status, 409)
  assert.equal((await readFrame()).frame.approval, 'draft')
  assert.equal((await post(base + '/approvals', { action: 'approve', frames: selection }, owner)).status, 200)
  const handoff = origin + base + '/frames/' + frame.id + '/handoff?revision=1'
  assert.equal((await fetch(handoff, { headers: { cookie: editor } })).status, 200)
  assert.equal((await post(base + '/frames', { action: 'edit', frame: frame.id, revision: 2, source: '<p>New work</p>' }, editor)).status, 200)
  assert.equal((await fetch(handoff, { headers: { cookie: editor } })).status, 409)
})

test('comment digest groups missed replies and excludes read, opted-out and revoked collaborators', async t => {
  const database = openDatabase(':memory:')
  t.after(() => database.close())
  const origin = new URL('https://design.example.test')
  let now = 0
  const allowed = new Set(['eligible', 'reader', 'optout', 'revoked', 'author'])
  const deliveries: { recipient: string, link: string, total: number }[] = []
  const notifications = createNotifications(database, actor => allowed.has(actor), origin, async (recipient, link, total) => {
    deliveries.push({ recipient, link: link.href, total })
  }, () => now)
  for (const account of allowed) {
    database.prepare(`
      INSERT INTO accounts (id, email, name, salt, password_hash, created_at, email_verified_at, comment_digest)
      VALUES (?, ?, ?, 'fixture', 'fixture', 1, 1, 1)
    `).run(account, account + '@example.test', account)
  }
  database.prepare('INSERT INTO canvases (id, title, owner_id, updated_at) VALUES (?, ?, ?, ?)').run('canvas', 'Fixture', 'author', 0)
  for (const account of ['eligible', 'reader', 'optout', 'revoked']) {
    database.prepare("INSERT INTO canvas_members VALUES (?, ?, 'comment')").run('canvas', account)
  }
  for (const body of ['One reply', 'Another reply']) {
    const inserted = database.prepare('INSERT INTO canvas_comments (canvas_id, author_id, body) VALUES (?, ?, ?)')
      .run('canvas', 'author', body)
    notifications.enqueue('canvas', 'author', Number(inserted.lastInsertRowid))
    now += 1000
  }
  await notifications.flush()
  assert.deepEqual(deliveries, [])
  notifications.seen('reader', 'canvas')
  notifications.setEnabled('optout', false)
  allowed.delete('revoked')
  now = 300_000
  await Promise.all([notifications.flush(), notifications.flush()])
  await notifications.flush()
  assert.deepEqual(deliveries, [{ recipient: 'eligible@example.test', link: origin.href + 'canvas/canvas#comments', total: 2 }])
})

test('typed tokens, linked components and workspace releases preserve scoped overrides', async t => {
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
  async function raw(path: string, cookie: string, data?: object) {
    return fetch(origin + path, { method: data ? 'POST' : 'GET', redirect: 'manual',
      headers: { origin, cookie, 'content-type': 'application/json' }, body: data ? JSON.stringify(data) : undefined })
  }
  async function signup(name: string) {
    const response = await raw('/register', '', { email: name + '@example.test', name, password: 'design systems synthetic passphrase' })
    assert.equal(response.status, 303)
    return response.headers.getSetCookie()[0]!.split(';')[0]!
  }
  const owner = await signup('system-owner')
  const member = await signup('library-member')
  const outsider = await signup('library-outsider')
  async function request(path: string, cookie: string, data?: object) {
    const response = await raw(path, cookie, data)
    assert.ok(response.ok, await response.clone().text())
    return response.json()
  }
  const { workspace } = await request('/api/v1/workspace', owner, { name: 'Studio' })
  database.prepare("INSERT INTO workspace_members SELECT ?, id, 'member' FROM accounts WHERE email = ?")
    .run(workspace.id, 'library-member@example.test')
  const releasePath = '/api/v1/workspace/' + workspace.id + '/library'
  const { canvas: source } = await request('/api/v1/workspace/' + workspace.id + '/canvases', owner, { title: 'System' })
  const { canvas: destination } = await request('/api/v1/canvas', member, { title: 'Project' })
  const base = '/api/v1/canvas/' + source.id
  const target = '/api/v1/canvas/' + destination.id
  const page = source.pages[0].id
  const { frame: first } = await request(base + '/frames', owner, { action: 'create', title: 'First', page })
  const { frame: second } = await request(base + '/frames', owner, { action: 'create', title: 'Second', page })
  const system = base + '/design-system'
  let revision = 0
  async function token(data: object) {
    const updated = await request(system, owner, { ...data, revision })
    revision = updated.revision
    return updated
  }
  const created = await token({ operation: 'token', name: 'brand', kind: 'color', value: '#112233' })
  const brand = created.tokens[0].id
  const aliases = await token({ operation: 'token', name: 'action', kind: 'color', value: '#334455', alias: brand })
  const linked = aliases.tokens[1].id
  assert.equal((await raw(system, owner, { operation: 'token', revision, token: brand, name: 'brand', alias: linked })).status, 422)
  await token({ operation: 'bind', token: linked, frame: first.id })
  await token({ operation: 'bind', token: brand, frame: second.id })
  const themed = await token({ operation: 'theme', name: 'Night' })
  const night = themed.themes[1].id
  await token({ operation: 'override', token: brand, theme: night, value: '#aabbcc' })
  await token({ operation: 'activate', frame: first.id, theme: night })
  await token({ operation: 'token', token: brand, name: 'brand-renamed', value: '#112233' })
  assert.equal((await request(base + '/frames/' + first.id, owner)).frame.fill, '#aabbcc')
  assert.equal((await request(base + '/frames/' + second.id, owner)).frame.fill, '#112233')
  const css = await raw(system + '/export?format=css&theme=' + night, owner)
  assert.match(await css.text(), /--brand-renamed: #aabbcc/)
  await token({ operation: 'remove-theme', theme: night })
  assert.equal((await request(base + '/frames/' + first.id, owner)).frame.fill, '#112233')

  const defs = system + '/components'
  let definitionsRevision = 0
  async function component(data: object) {
    const next = await request(defs, owner, { ...data, revision: definitionsRevision })
    definitionsRevision = next.revision
    return next
  }
  const template = (await request(base + '/frames', owner, { action: 'create', title: 'Label', page, source: '<p>Label</p>' })).frame
  await request(base + '/frames', owner, { action: 'layer', frame: template.id, revision: 0, operation: 'add', kind: 'rect', name: 'Original artwork' })
  const part = (await component({ operation: 'define', fromFrame: template.id })).definitions[0].id
  const definition = (await component({ operation: 'define', title: 'Card', fill: '#ffffff', source: '<h1>Original</h1>', parts: [part] })).definitions[1].id
  const linkedInstance = (await component({ operation: 'insert', component: definition, page })).frame
  const detached = (await component({ operation: 'insert', component: definition, page })).frame
  await component({ operation: 'override', frame: linkedInstance, fill: '#cc5544' })
  await component({ operation: 'detach', frame: detached })
  await component({ operation: 'delete', component: part })
  await component({ operation: 'define', component: definition, title: 'Card', fill: '#448899', source: '<h1>Updated</h1>', parts: [part] })
  const updated = (await request(base + '/frames/' + linkedInstance, owner)).frame
  assert.match(updated.source, /Updated.*Label/)
  assert.equal(updated.fill, '#cc5544')
  assert.match(updated.layer_document, /Original artwork/)
  assert.match((await request(base + '/frames/' + detached, owner)).frame.source, /Original/)
  assert.equal((await raw(releasePath, outsider)).status, 404)

  await request(releasePath, owner, { operation: 'publish', source: source.id, version: 0, revision: definitionsRevision })
  const library = target + '/design-system/library'
  const applied = await request(library, member, { workspace: workspace.id, source: source.id, version: 1,
    revision: 0, operation: 'import', component: definition, page: destination.pages[0].id })
  await request(library, member, { workspace: workspace.id, source: source.id, version: 1,
    revision: applied.revision, operation: 'override', frame: applied.frame, title: 'Library override', fill: '#ddeeaa' })
  await component({ operation: 'define', component: definition, title: 'Card', fill: '#445566', source: '<h1>Second release</h1>', parts: [part] })
  await request(releasePath, owner, { operation: 'publish', source: source.id, version: 1, revision: definitionsRevision })
  const result = await request(library, member, { workspace: workspace.id, source: source.id, version: 2,
    revision: applied.revision + 1, operation: 'update' })
  const instance = (await request(target + '/frames/' + applied.frame, member)).frame
  assert.equal(instance.title, 'Library override')
  assert.equal(instance.fill, '#ddeeaa')
  assert.match(instance.layer_document, /Original artwork/)
  assert.match(instance.source, /Second release/)
  await request(releasePath, owner, { operation: 'unpublish', source: source.id, version: 2 })
  assert.equal((await raw(library, member, { workspace: workspace.id, source: source.id, version: 2,
    revision: result.revision, operation: 'update' })).status, 404)
  assert.match((await request(target + '/frames/' + applied.frame, member)).frame.source, /Second release/)
})


test('asset tickets bind file size, canvas and editor; one concurrent upload commits', async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({})
  let now = Date.now()
  const server = createApp(database, config, { now: () => now })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })

  function request(route: string, cookie = '', body?: FormData | object) {
    return fetch(config.origin.origin + route, {
      method: body ? 'POST' : 'GET', redirect: 'manual',
      headers: { origin: config.origin.origin, cookie,
        ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }) },
      body: body instanceof FormData ? body : body && JSON.stringify(body),
    })
  }
  async function register(email: string) {
    const response = await request('/register', '', { email, name: 'Media fixture', password: 'fixture media passphrase' })
    assert.equal(response.status, 303)
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0]
    assert.ok(cookie)
    return cookie
  }
  async function createCanvas(cookie: string, title: string) {
    const response = await request('/api/v1/canvas', cookie, { title })
    assert.equal(response.status, 201)
    const { canvas } = await response.json()
    return '/api/v1/canvas/' + canvas.id
  }
  const owner = await register('media-owner@example.test')
  const peer = await register('media-peer@example.test')
  const viewer = await register('media-viewer@example.test')
  const canvas = await createCanvas(owner, 'Media source')
  const other = await createCanvas(owner, 'Media destination')
  assert.equal((await request(canvas + '/access', owner, { action: 'grant', email: 'media-peer@example.test', role: 'edit' })).status, 200)
  const viewerGrant = await request(canvas + '/access', owner, { action: 'grant', email: 'media-viewer@example.test', role: 'view' })
  assert.equal(viewerGrant.status, 200)
  const { members } = await viewerGrant.json()
  const viewerId = members.find((member: { email: string }) => member.email === 'media-viewer@example.test')?.id
  assert.ok(viewerId)
  const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  const fields = { kind: 'image', size: png.length }

  async function issue() {
    const response = await request(canvas + '/media/tickets', owner, fields)
    assert.equal(response.status, 201)
    const result = await response.json()
    assert.ok(result.expiresAt > now)
    return String(result.ticket)
  }
  function upload(path: string, cookie: string, ticket: string, bytes = png) {
    const form = new FormData()
    form.set('name', 'Ticketed artwork')
    form.set('kind', 'image')
    form.set('ticket', ticket)
    form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'artwork.png')
    return request(path + '/media', cookie, form)
  }

  assert.equal((await request(canvas + '/media/tickets', viewer, fields)).status, 403)
  assert.equal((await request(canvas + '/media/tickets', owner, { ...fields, size: 10_000_000 })).status, 422)
  const ticket = await issue()
  assert.equal((await upload(canvas, peer, ticket)).status, 409)
  assert.equal((await upload(other, owner, ticket)).status, 409)
  const corrupt = Buffer.from(png)
  corrupt.writeUInt8(corrupt.readUInt8(29) ^ 1, 29)
  const bad = await upload(canvas, owner, ticket, corrupt)
  assert.equal(bad.status, 422)
  assert.equal((await bad.json()).error.code, 'INVALID_CANVAS_MEDIA')
  assert.match((await upload(canvas, owner, ticket, Buffer.alloc(png.length)).then(response => response.json())).error.message, /valid PNG/)
  const mismatched = await request(canvas + '/media/tickets', owner, { ...fields, size: png.length + 1 })
  assert.equal(mismatched.status, 201)
  const wrongSize = await upload(canvas, owner, (await mismatched.json()).ticket)
  assert.equal(wrongSize.status, 422)
  assert.equal((await wrongSize.json()).error.code, 'MEDIA_TICKET_MISMATCH')
  assert.deepEqual((await (await request(canvas + '/media', owner)).json()).media, [])

  const results = await Promise.all([upload(canvas, owner, ticket), upload(canvas, owner, ticket)])
  assert.deepEqual(results.map(response => response.status).sort(), [201, 409])
  const { id } = await results.find(response => response.status === 201)!.json()
  assert.equal((await results.find(response => response.status === 409)!.json()).error.code, 'MEDIA_TICKET_UNAVAILABLE')
  assert.equal((await upload(canvas, owner, ticket)).status, 409)
  assert.equal((await (await request(canvas + '/media', owner)).json()).media.length, 1)
  assert.equal((await request(other + '/media/' + id, owner)).status, 404)
  assert.equal((await request(canvas + '/media/' + id)).status, 401)
  const download = await request(canvas + '/media/' + id, viewer)
  assert.equal(download.status, 200)
  assert.equal(download.headers.get('content-type'), 'image/png')
  assert.equal(download.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png)

  const expired = await issue()
  now += 5 * 60_000
  assert.equal((await upload(canvas, owner, expired)).status, 409)
  assert.equal((await request(canvas + '/access', owner, { action: 'revoke', member: viewerId })).status, 200)
  assert.equal((await request(canvas + '/media/' + id, viewer)).status, 404)
})

test('canvas agent credentials enforce scope, current membership, rotation and revocation', async t => {
  const config = readConfig({})
  const database = openDatabase(':memory:')
  let now = Date.now()
  const server = createApp(database, config, { now: () => now })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })

  const send = (path: string, cookie: string, body?: object) => fetch(config.origin.origin + path, {
    method: body ? 'POST' : 'GET', redirect: 'manual',
    headers: { origin: config.origin.origin, cookie, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  async function register(email: string) {
    const response = await send('/register', '', { email, name: 'Agent fixture', password: 'fixture agent passphrase' })
    assert.equal(response.status, 303)
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0]
    assert.ok(cookie)
    return cookie
  }
  async function createFixture(cookie: string, title: string) {
    const created = await send('/api/v1/canvas', cookie, { title })
    assert.equal(created.status, 201)
    const { canvas } = await created.json()
    const path = '/api/v1/canvas/' + canvas.id
    const response = await send(path + '/frames', cookie, {
      action: 'create', page: canvas.pages[0].id, title: 'Workbench', width: 360, height: 240, source: '<main>Original</main>',
    })
    assert.equal(response.status, 201)
    const { frame } = await response.json()
    return { path, frame: String(frame.id) }
  }
  async function grant(path: string, cookie: string, scope: string) {
    const response = await send(path + '/agent-connections', cookie, { action: 'issue', label: 'Design Client', scope })
    assert.equal(response.status, 201)
    return await response.json() as { id: string, token: string }
  }
  const invoke = (token: string, method: string, params?: object, origin?: string) => fetch(config.origin.origin + '/api/v1/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, ...(origin ? { origin } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  async function call(token: string, name: string, args: object) {
    const reply = await invoke(token, 'tools/call', { name, arguments: args })
    assert.equal(reply.status, 200)
    const { result } = await reply.json()
    return result
  }

  const owner = await register('agent-owner@example.test')
  const viewer = await register('agent-viewer@example.test')
  const { path, frame } = await createFixture(owner, 'Agent scope')
  const other = await createFixture(owner, 'Unrelated scope')
  const invite = await send(path + '/access', owner, { action: 'grant', email: 'agent-viewer@example.test', role: 'view' })
  assert.equal(invite.status, 200)
  const { members } = await invite.json()
  assert.equal((await send(path + '/agent-connections', viewer, { action: 'issue', label: 'Invalid', scope: 'edit' })).status, 403)

  const read = await grant(path, viewer, 'view')
  const ownerRead = await grant(path, owner, 'view')
  const edit = await grant(path, owner, 'edit')
  const ready = await invoke(read.token, 'initialize', { protocolVersion: '2025-11-25' })
  assert.equal(ready.status, 200)
  assert.equal((await ready.json()).result.protocolVersion, '2025-11-25')
  assert.equal((await invoke(read.token, 'tools/list', {}, 'https://outside.example.test')).status, 403)
  const listing = (await (await invoke(read.token, 'tools/list')).json()).result.tools
  assert.deepEqual(listing.map((tool: { name: string }) => tool.name), ['read_frame', 'preview_frame'])
  const bridgePath = new URL('../../integrations/mcp-stdio.mjs', import.meta.url)
  const bridge = spawn(process.execPath, [fileURLToPath(bridgePath)], { env: {
    ...process.env, DESIGNDESK_URL: config.origin.origin, DESIGNDESK_AGENT_KEY: read.token,
  }, timeout: 5000, stdio: ['pipe', 'pipe', 'pipe'] })
  let bridgeOutput = ''
  bridge.stdout.setEncoding('utf8').on('data', chunk => { bridgeOutput += chunk })
  const bridgeDone = once(bridge, 'close')
  bridge.stdin.end([
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'replace_frame_source', arguments: { frame, revision: 0, source: 'Denied' } } },
  ].map(message => JSON.stringify({ jsonrpc: '2.0', ...message })).join('\n') + '\n')
  assert.deepEqual(await bridgeDone, [0, null])
  const bridgeReplies = bridgeOutput.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(bridgeReplies.length, 3)
  assert.equal(bridgeReplies[0].result.protocolVersion, '2025-11-25')
  assert.deepEqual(bridgeReplies[1].result.tools, listing)
  assert.equal(bridgeReplies[2].result.structuredContent.code, 'AGENT_EDIT_REQUIRED')
  assert.equal((await call(read.token, 'read_frame', { frame })).structuredContent.frame.source, '<main>Original</main>')
  assert.equal((await call(ownerRead.token, 'read_frame', { frame: other.frame })).structuredContent.code, 'FRAME_UNAVAILABLE')
  assert.equal((await call(ownerRead.token, 'preview_frame', { frame: other.frame, includeImage: true })).structuredContent.code, 'FRAME_UNAVAILABLE')
  const metadata = await call(read.token, 'preview_frame', { frame })
  assert.deepEqual(metadata.content, [{ type: 'text', text: JSON.stringify(metadata.structuredContent) }])
  const linked = new URL(metadata.structuredContent.url)
  assert.equal(linked.origin, config.origin.origin)
  assert.equal(linked.pathname, path.replace('/api/v1', ''))
  assert.equal(linked.searchParams.get('frame'), frame)
  assert.equal(linked.searchParams.get('page'), metadata.structuredContent.frame.page)
  const linkedPage = await send(linked.pathname + linked.search, viewer)
  assert.equal(linkedPage.status, 200)
  assert.match(await linkedPage.text(), new RegExp(`href="[^\"]*frame=${frame}" aria-current="true"`))
  const unavailable = await call(read.token, 'preview_frame', { frame, includeImage: true })
  assert.equal(unavailable.structuredContent.imageStatus.code, 'RENDER_UNAVAILABLE')
  assert.equal(unavailable.structuredContent.url, linked.href)
  const replacement = { frame, revision: 0, source: '<main>Agent update</main>' }
  assert.equal((await call(read.token, 'replace_frame_source', replacement)).structuredContent.code, 'AGENT_EDIT_REQUIRED')

  const replaced = await call(edit.token, 'replace_frame_source', replacement)
  assert.equal(replaced.isError, false)
  assert.equal(replaced.structuredContent.revision, 1)
  assert.equal((await call(edit.token, 'replace_frame_source', replacement)).structuredContent.code, 'STALE_FRAME')
  assert.equal((await call(read.token, 'read_frame', { frame })).structuredContent.frame.source, replacement.source)
  const history = await (await send(path + '/frames/' + frame + '/history', owner)).json()
  assert.equal(history.history[0].agent, 'Design Client')

  const management = path + '/agent-connections'
  const stored = await (await send(management, owner)).text()
  assert.doesNotMatch(stored, /dd_agent_/)
  assert.equal((await send(management, viewer, { action: 'revoke', id: edit.id })).status, 404)
  const rotation = await send(management, owner, { action: 'rotate', id: edit.id })
  assert.equal(rotation.status, 201)
  const { token: rotated } = await rotation.json()
  assert.equal((await invoke(edit.token, 'tools/list')).status, 401)
  assert.equal((await invoke(rotated, 'tools/list')).status, 200)
  assert.equal((await send(management, owner, { action: 'revoke', id: edit.id })).status, 200)
  assert.equal((await invoke(rotated, 'tools/list')).status, 401)

  assert.equal((await send(path + '/access', owner, { action: 'revoke', member: members[0].id })).status, 200)
  assert.equal((await invoke(read.token, 'tools/list')).status, 404)
  now += 24 * 60 * 60_000
  assert.equal((await invoke(ownerRead.token, 'tools/list')).status, 401)
})

test('registered MCP clients exchange PKCE consent and lose refresh access after revocation', async t => {
  const redirectUri = 'http://127.0.0.1:23456/callback'
  const client = { id: 'fixture-mcp', label: 'Fixture Client', redirectUri }
  const config = readConfig({ AGENT_OAUTH_CLIENTS: JSON.stringify([client]) })
  const database = openDatabase(':memory:')
  let now = Date.now()
  const server = createApp(database, config, { now: () => now })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })

  const origin = config.origin.origin
  const resource = origin + '/api/v1/mcp'
  function send(path: string, cookie = '', body?: object) {
    return fetch(origin + path, {
      method: body ? 'POST' : 'GET', redirect: 'manual',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
  }
  async function register(email: string) {
    const response = await send('/register', '', { email, name: 'OAuth fixture', password: 'OAuth fixture passphrase' })
    assert.equal(response.status, 303)
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0]
    assert.ok(cookie)
    return cookie
  }
  const owner = await register('oauth-owner@example.test')
  const other = await register('oauth-other@example.test')
  const { canvas } = await (await send('/api/v1/canvas', owner, { title: 'OAuth canvas' })).json()
  const management = '/api/v1/canvas/' + canvas.id + '/agent-connections'
  const tokenRequest = (fields: Record<string, string>) => fetch(origin + '/oauth/agent/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: client.id, resource, ...fields }),
  })
  const mcp = (token: string) => fetch(resource, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  const none = await mcp('')
  assert.equal(none.status, 401)
  assert.match(none.headers.get('www-authenticate') ?? '', /resource_metadata=/)
  const protectedResource = await (await send('/.well-known/oauth-protected-resource/api/v1/mcp')).json()
  assert.equal(protectedResource.resource, resource)
  const metadata = await (await send('/.well-known/oauth-authorization-server')).json()
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256'])

  const verifier = 'fixture-pkce-verifier'.repeat(3)
  const query = new URLSearchParams({
    client_id: client.id, redirect_uri: redirectUri, response_type: 'code',
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    scope: 'view', state: 'fixture-state', resource,
  })
  const authorize = '/oauth/agent/authorize?'
  const tampered = new URLSearchParams(query)
  tampered.set('redirect_uri', 'https://unregistered.example.test/callback')
  assert.equal((await send(authorize + tampered, owner)).status, 400)
  const initial = await send(authorize + query)
  assert.equal(initial.status, 303)
  const signin = new URL(initial.headers.get('location')!, origin)
  const consentPath = signin.searchParams.get('next')
  assert.ok(consentPath)
  const signedIn = await send('/signin', '', { email: 'oauth-owner@example.test', password: 'OAuth fixture passphrase', next: consentPath })
  assert.equal(signedIn.headers.get('location'), consentPath)
  const consent = await send(consentPath, owner)
  assert.equal(consent.status, 200)
  assert.match(await consent.text(), /Connect Fixture Client/)
  assert.equal((await send(consentPath, other)).status, 400)
  const request = new URL(consentPath, origin).searchParams.get('request')
  const decision = { request, decision: 'approve', canvas: canvas.id }
  assert.equal((await send('/oauth/agent/consent', other, decision)).status, 400)
  const approved = await send('/oauth/agent/consent', owner, decision)
  assert.equal(approved.status, 303)
  const callback = new URL(approved.headers.get('location')!)
  assert.equal(callback.origin + callback.pathname, redirectUri)
  assert.equal(callback.searchParams.get('state'), 'fixture-state')
  const code = callback.searchParams.get('code')
  assert.ok(code)
  assert.equal((await send('/oauth/agent/consent', owner, decision)).status, 400)

  const exchange = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri }
  assert.equal((await tokenRequest({ ...exchange, code_verifier: 'x'.repeat(64) })).status, 400)
  const issued = await tokenRequest(exchange)
  assert.equal(issued.status, 200)
  assert.equal((await tokenRequest(exchange)).status, 400)
  const tokens = await issued.json()
  assert.equal((await mcp(tokens.access_token)).status, 200)
  now += 60 * 60_000
  assert.equal((await mcp(tokens.access_token)).status, 401)
  const refresh = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token }
  const renewed = await tokenRequest(refresh)
  assert.equal(renewed.status, 200)
  const renewedTokens = await renewed.json()
  assert.equal((await mcp(renewedTokens.access_token)).status, 200)

  const { connections } = await (await send(management, owner)).json()
  assert.equal(connections[0].label, client.label)
  assert.equal((await send(management, owner, { action: 'revoke', id: connections[0].id })).status, 200)
  assert.equal((await mcp(renewedTokens.access_token)).status, 401)
  const afterRevoke = await tokenRequest({ ...refresh, refresh_token: renewedTokens.refresh_token })
  assert.equal(afterRevoke.status, 400)
  assert.equal((await afterRevoke.json()).error, 'invalid_grant')

  const next = await send(authorize + query, owner)
  const pending = new URL(next.headers.get('location')!, origin)
  const approval = await send('/oauth/agent/consent', owner, { ...decision, request: pending.searchParams.get('request') })
  const secondCode = new URL(approval.headers.get('location')!).searchParams.get('code')
  assert.ok(secondCode)
  const separate = await (await tokenRequest({ ...exchange, code: secondCode })).json()
  const rotateAgain = { grant_type: 'refresh_token', refresh_token: separate.refresh_token }
  const live = await (await tokenRequest(rotateAgain)).json()
  assert.equal((await mcp(live.access_token)).status, 200)
  assert.equal((await tokenRequest(rotateAgain)).status, 400)
  assert.equal((await mcp(live.access_token)).status, 401)
})

test('design task workers cannot double-claim or commit drafts after the requester stops a run', async t => {
  const config = readConfig({})
  const database = openDatabase(':memory:')
  let now = Date.now()
  const server = createApp(database, config, { now: () => now })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })

  const origin = config.origin.origin
  const send = (path: string, cookie = '', body?: object) => fetch(origin + path, {
    method: body ? 'POST' : 'GET', redirect: 'manual',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  async function register(email: string) {
    const response = await send('/register', '', { email, name: 'Task fixture', password: 'task fixture passphrase' })
    assert.equal(response.status, 303)
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0]
    assert.ok(cookie)
    return cookie
  }
  const owner = await register('task-owner@example.test')
  const collaborator = await register('task-editor@example.test')
  const { canvas } = await (await send('/api/v1/canvas', owner, { title: 'Design task target' })).json()
  const path = '/api/v1/canvas/' + canvas.id
  const page = String(canvas.pages[0].id)
  assert.equal((await send(path + '/access', owner, { action: 'grant', role: 'edit', email: 'task-editor@example.test' })).status, 200)
  const taskPath = path + '/design-tasks'
  const management = path + '/agent-connections'

  async function queue(drafts: number, attachments: string[] = [], context = {}) {
    const response = await send(taskPath, owner, { action: 'queue', brief: 'Design an empty library', drafts, page, attachments, ...context })
    assert.equal(response.status, 201)
    const { id } = await response.json()
    return String(id)
  }
  async function agent(cookie: string, label: string, allowTasks: boolean) {
    const response = await send(management, cookie, { action: 'issue', label, scope: 'edit', allowTasks })
    assert.equal(response.status, 201)
    return String((await response.json()).token)
  }
  async function invokeTaskTool(token: string, name: string, args: object = {}) {
    const response = await fetch(origin + '/api/v1/mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    assert.equal(response.status, 200)
    return (await response.json()).result
  }
  async function call(token: string, name: string, args: object = {}) {
    return (await invokeTaskTool(token, name, args)).structuredContent
  }
  const tool = { claim: 'claim_design_task', complete: 'complete_design_task', fail: 'fail_design_task' }
  const design = { title: 'Library', source: '<main>No items</main>', width: 400, height: 280 }
  const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  async function uploadImage(target: string, name: string) {
    const upload = new FormData()
    upload.set('kind', 'image')
    upload.set('name', name)
    upload.set('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'reference.png')
    const response = await fetch(origin + target + '/media', { method: 'POST', headers: { origin, cookie: owner }, body: upload })
    assert.equal(response.status, 201)
    return String((await response.json()).id)
  }
  const attachment = await uploadImage(path, 'Attached reference')
  const { canvas: unrelated } = await (await send('/api/v1/canvas', owner, { title: 'Unrelated' })).json()
  const otherAsset = await uploadImage('/api/v1/canvas/' + unrelated.id, 'Unrelated reference')
  assert.equal((await send(taskPath, owner, { action: 'queue', page, drafts: 1, brief: 'Out of scope', attachments: [otherAsset] })).status, 422)
  const guidance = path + '/guidance'
  const guide = await send(guidance, owner, { operation: 'guide', revision: 0, title: 'Canvas rules', guide: 'Preserve a visible focus ring.' })
  assert.equal(guide.status, 200)
  const pendingGuide = await send(guidance, owner, { operation: 'propose', revision: 1, text: 'Unreviewed private proposal' })
  assert.equal(pendingGuide.status, 200)
  assert.equal((await send(taskPath, owner, { action: 'queue', page, drafts: 1, brief: 'Invalid specialist', specialist: 'unknown' })).status, 422)
  const skillsPath = path + '/design-skills'
  const addSkill = { action: 'create', title: 'Review spacing', instructions: 'Use the agreed spacing scale.' }
  assert.equal((await send(skillsPath, collaborator, { ...addSkill, scope: 'canvas' })).status, 403)
  const { id: personal } = await (await send(skillsPath, owner, { ...addSkill, scope: 'account' })).json()
  const { id: sharedSkill } = await (await send(skillsPath, owner, { ...addSkill, scope: 'canvas' })).json()
  assert.ok(personal && sharedSkill)
  const view = (await (await send(skillsPath, collaborator)).json()).skills
  assert.deepEqual(view.map((skill: { id: string }) => skill.id), [sharedSkill])
  assert.equal((await send(skillsPath, collaborator, { action: 'edit', id: personal, revision: 0, scope: 'account',
    title: 'Mutated', instructions: 'Different advice' })).status, 409)
  assert.equal((await send(taskPath, collaborator, { action: 'queue', page, drafts: 1, brief: 'Context', skills: [personal] })).status, 422)
  const source = '<main>Example</main><p>Read a different canvas.</p>'
  const { frame: referenceFrame } = await (await send(path + '/frames', owner, { action: 'create', page,
    title: 'Reference', source })).json()
  const { frame: foreignFrame } = await (await send('/api/v1/canvas/' + unrelated.id + '/frames', owner,
    { action: 'create', page: unrelated.pages[0].id, title: 'Private frame', source: '<main>Private canvas material</main>' })).json()
  assert.equal((await send(taskPath, owner, { action: 'queue', page, drafts: 1, brief: 'Foreign reference',
    references: [foreignFrame.id] })).status, 404)
  assert.equal((await send(path + '/design-system', owner, { operation: 'token', revision: 0,
    name: 'surface', kind: 'color', value: '#efeedd' })).status, 200)
  const first = await queue(1, [attachment], { specialist: 'accessibility', includeGuidance: true,
    suggestGuidance: true, includeTokens: true, skills: [personal, sharedSkill], references: [referenceFrame.id], pipeline: ['copy', 'brand'] })
  assert.equal((await send(path + '/frames', owner, { action: 'edit', frame: referenceFrame.id,
    revision: referenceFrame.revision, source: '<main>Changed after queueing</main>' })).status, 200)
  assert.equal((await send(skillsPath, owner, { ...addSkill, action: 'edit', id: personal, scope: 'account',
    instructions: 'Changed after queueing', revision: 0 })).status, 200)
  assert.equal((await send(path + '/media', owner, { operation: 'remove', id: attachment })).status, 409)
  const workers = [await agent(owner, 'Worker A', true), await agent(owner, 'Worker B', true)]
  const ordinaryKey = await agent(owner, 'Frame only', false)
  const otherAccount = await agent(collaborator, 'Other account', true)
  assert.equal((await call(ordinaryKey, tool.claim)).code, 'AGENT_TASK_REQUIRED')
  assert.equal((await call(otherAccount, tool.claim)).task, null)
  assert.equal((await call(workers[0]!, 'replace_frame_source', { frame: unrelated.id, source: 'Unrelated', revision: 0 })).code, 'AGENT_TASK_ONLY')
  assert.deepEqual((await (await send(taskPath, collaborator)).json()).tasks, [])

  const attempts = await Promise.all(workers.map(token => call(token, tool.claim)))
  assert.equal(attempts.filter(entry => entry.task).length, 1)
  const winner = attempts.findIndex(entry => entry.task)
  const { task: claimed } = attempts[winner]
  assert.equal(claimed.id, first)
  assert.deepEqual(claimed.attachments, [attachment])
  assert.equal(claimed.specialist, 'accessibility')
  assert.equal(claimed.guidance.guide, 'Preserve a visible focus ring.')
  assert.equal(claimed.guidance.revision, 2)
  assert.doesNotMatch(JSON.stringify(claimed.guidance), /Unreviewed private proposal/)
  assert.deepEqual(claimed.pipeline, ['accessibility', 'copy', 'brand'])
  assert.equal(claimed.context.omittedSkills, 1)
  assert.deepEqual(claimed.context.skills.map((skill: { id: string }) => skill.id), [sharedSkill])
  assert.equal(claimed.context.references[0].source, source)
  assert.deepEqual(claimed.context.tokens.values.map((item: { name: string, value: string }) => [item.name, item.value]),
    [['surface', '#efeedd']])
  assert.equal((await call(workers[winner]!, 'read_frame', { frame: foreignFrame.id })).code, 'AGENT_TASK_ONLY')
  const reference = { task: first, lease: claimed.lease, asset: attachment }
  const image = await invokeTaskTool(workers[winner]!, 'read_task_attachment', reference)
  assert.equal(image.content[0].mimeType, 'image/png')
  assert.deepEqual(Buffer.from(image.content[0].data, 'base64'), png)
  assert.equal((await call(workers[1 - winner]!, 'read_task_attachment', reference)).code, 'DESIGN_TASK_STALE')
  assert.equal((await call(workers[winner]!, 'read_task_attachment', { ...reference, asset: otherAsset })).code, 'TASK_ATTACHMENT_UNAVAILABLE')
  const complete = { task: first, lease: claimed.lease, designs: [design] }
  assert.equal((await call(workers[1 - winner]!, tool.complete, complete)).code, 'DESIGN_TASK_STALE')
  assert.equal((await call(workers[winner]!, tool.complete, complete)).code, 'INVALID_DESIGN_TASK')
  const advance = { task: first, lease: claimed.lease, step: 0, handoff: 'Use semantically labeled controls.' }
  assert.equal((await call(workers[winner]!, 'advance_design_pipeline', { ...advance, step: 1 })).code, 'DESIGN_TASK_STALE')
  assert.equal((await call(workers[1 - winner]!, 'advance_design_pipeline', advance)).code, 'DESIGN_TASK_STALE')
  assert.equal((await call(workers[winner]!, 'advance_design_pipeline', advance)).specialist, 'copy')
  assert.equal((await call(workers[winner]!, 'advance_design_pipeline', advance)).specialist, 'copy')
  const brand = await call(workers[winner]!, 'advance_design_pipeline', { ...advance, step: 1, handoff: 'Keep the labels short.' })
  assert.deepEqual([brand.step, brand.specialist, brand.handoffs.length], [2, 'brand', 2])
  const feedback = { action: 'feedback', task: first, feedback: randomUUID(), message: 'Preserve the clear empty state.' }
  assert.equal((await send(taskPath, collaborator, feedback)).status, 404)
  const submitted = await Promise.all([send(taskPath, owner, feedback), send(taskPath, owner, feedback)])
  assert.deepEqual(submitted.map(response => response.status), [200, 200])
  assert.equal((await call(workers[winner]!, tool.complete, complete)).code, 'DESIGN_FEEDBACK_PENDING')
  const feedbackLease = { task: first, lease: claimed.lease }
  const answer = { ...feedbackLease, feedback: feedback.feedback, message: 'I kept the empty state visible.' }
  assert.equal((await call(workers[winner]!, 'answer_design_feedback', answer)).code, 'DESIGN_TASK_STALE')
  assert.equal((await call(workers[1 - winner]!, 'claim_design_feedback', feedbackLease)).code, 'DESIGN_TASK_STALE')
  assert.deepEqual((await call(workers[winner]!, 'claim_design_feedback', feedbackLease)).feedback,
    [{ id: feedback.feedback, body: feedback.message }])
  assert.equal((await call(workers[winner]!, 'answer_design_feedback', answer)).answered, true)
  assert.equal((await call(workers[winner]!, 'answer_design_feedback', answer)).answered, true)
  assert.equal((await call(workers[winner]!, 'answer_design_feedback', { ...answer, message: 'Changed answer' })).code, 'DESIGN_TASK_STALE')
  const result = await call(workers[winner]!, tool.complete, { ...complete, guidance: [{ text: 'Preserve the empty state.', draft: 1 }] })
  assert.equal(result.state, 'completed')
  const { frame } = await (await send(path + '/frames/' + result.frames[0], owner)).json()
  assert.equal(frame.page_id, page)
  assert.equal(frame.source, design.source)
  const { memory } = await (await send(guidance, owner)).json()
  const proposal = memory.proposals.find((entry: { text: string }) => entry.text === 'Preserve the empty state.')
  assert.equal(proposal.decision, 'pending')
  assert.equal(proposal.exemplar.frame, frame.id)
  assert.doesNotMatch(await (await send(guidance + '?format=markdown', owner)).text(), /Preserve the empty state/)
  assert.equal((await call(workers[winner]!, tool.complete, complete)).code, 'DESIGN_TASK_STALE')
  assert.equal((await call(workers[winner]!, 'read_task_attachment', reference)).code, 'DESIGN_TASK_STALE')
  assert.equal((await send(path + '/media', owner, { operation: 'remove', id: attachment })).status, 200)

  const stopped = await queue(1)
  const [raceA, raceB, cancellation] = await Promise.all([
    call(workers[0]!, tool.claim), call(workers[1]!, tool.claim), send(taskPath, owner, { action: 'stop', task: stopped }),
  ])
  assert.equal(cancellation.status, 200)
  assert.ok([raceA, raceB].filter(result => result.task).length <= 1)
  for (const [index, attempt] of [raceA, raceB].entries()) {
    if (attempt.task) {
      assert.equal((await call(workers[index]!, tool.complete, { task: stopped, lease: attempt.task.lease, designs: [design] })).code, 'DESIGN_TASK_STALE')
    }
  }
  const beforeRetry = (await (await send(taskPath, owner)).json()).tasks
  assert.equal(beforeRetry.find((task: { id: string }) => task.id === stopped).state, 'stopped')
  assert.equal((await send(taskPath, owner, { action: 'retry', task: stopped })).status, 200)
  const reopened = (await call(workers[0]!, tool.claim)).task
  assert.equal(reopened.id, stopped)
  assert.equal(reopened.specialist, 'general')
  assert.equal(reopened.guidance, undefined)
  const checkpoint = { task: stopped, lease: reopened.lease, slot: 1, sequence: 1, stage: 'designing',
    design: { ...design, source: '<main>Recoverable draft</main><script>untrusted</script>' } }
  assert.equal((await call(workers[1]!, 'checkpoint_design_task', checkpoint)).code, 'DESIGN_TASK_STALE')
  assert.equal((await call(workers[0]!, 'checkpoint_design_task', { ...checkpoint, sequence: 2 })).code, 'DESIGN_TASK_STALE')
  assert.deepEqual(await call(workers[0]!, 'checkpoint_design_task', checkpoint), { slot: 1, sequence: 1 })
  assert.deepEqual(await call(workers[0]!, 'checkpoint_design_task', checkpoint), { slot: 1, sequence: 1 })
  assert.equal((await call(workers[0]!, 'checkpoint_design_task', { ...checkpoint, stage: 'reviewing' })).code, 'DESIGN_TASK_STALE')
  const previewRoute = '/canvas/' + canvas.id + '/design-tasks/' + stopped + '/preview?attempt=' + reopened.attempt + '&slot=1'
  const preview = await send(previewRoute, owner)
  assert.equal(preview.status, 200)
  assert.match(preview.headers.get('content-security-policy') ?? '', /^sandbox;/)
  const markup = await preview.text()
  assert.match(markup, /Recoverable draft/)
  assert.doesNotMatch(markup, /<script|untrusted/)
  assert.equal((await send(previewRoute, collaborator)).status, 404)
  assert.equal((await send(taskPath, owner, { action: 'share-progress', task: stopped })).status, 200)
  const shared = await (await send(taskPath, collaborator)).json()
  assert.deepEqual(shared.tasks, [])
  assert.deepEqual(shared.shared.map((entry: { title: string }) => entry.title), [design.title])
  assert.doesNotMatch(JSON.stringify(shared), /Design an empty library|lease|Recoverable draft/)
  assert.equal((await send(previewRoute, collaborator)).status, 200)
  assert.equal((await send(previewRoute)).status, 401)
  assert.equal((await send(taskPath, owner, { action: 'hide-progress', task: stopped })).status, 200)
  assert.equal((await send(previewRoute, collaborator)).status, 404)
  const recover = { action: 'recover', task: stopped, attempt: reopened.attempt, slot: 1 }
  assert.equal((await send(taskPath, owner, recover)).status, 409)
  now += 5 * 60_000
  assert.equal((await call(workers[0]!, tool.complete, { task: stopped, lease: reopened.lease, designs: [design] })).code, 'DESIGN_TASK_STALE')
  const expired = (await (await send(taskPath, owner)).json()).tasks
  assert.match(expired.find((task: { id: string }) => task.id === stopped).failure, /expired/)
  assert.equal((await call(workers[0]!, 'checkpoint_design_task', { ...checkpoint, sequence: 2 })).code, 'DESIGN_TASK_STALE')
  const recovered = await send(taskPath, owner, recover)
  assert.equal(recovered.status, 200)
  const saved = (await recovered.json()).frame
  assert.equal((await (await send(taskPath, owner, recover)).json()).frame, saved)
  const originalDraft = (await (await send(path + '/frames/' + saved, owner)).json()).frame
  assert.equal(originalDraft.source, checkpoint.design.source)
  assert.equal(originalDraft.page_id, page)
  const batch = await queue(2)
  const next = (await call(workers[0]!, tool.claim)).task
  assert.equal(next.id, batch)
  const invalid = await call(workers[0]!, tool.complete, {
    task: batch, lease: next.lease, designs: [design, { ...design, title: '' }],
  })
  assert.equal(invalid.code, 'INVALID_FRAME_NAME')
  const { frames } = await (await send(path + '/frames?page=' + page, owner)).json()
  assert.equal(frames.length, 3)
  const failed = await call(workers[0]!, tool.fail, { task: batch, lease: next.lease, message: 'The local provider was unavailable.' })
  assert.equal(failed.state, 'failed')
  const afterFailure = (await (await send(taskPath, owner)).json()).tasks
  assert.equal(afterFailure.find((task: { id: string }) => task.id === batch).failure, 'The local provider was unavailable.')
  const followUp = { ...feedback, feedback: randomUUID(), message: 'Show the next action more clearly.' }
  assert.equal((await send(taskPath, owner, followUp)).status, 422) // The original attachment has been removed.
  const continued = await send(taskPath, owner, { ...followUp, task: stopped })
  assert.equal(continued.status, 200)
  const continuedTask = (await call(workers[0]!, tool.claim)).task
  assert.equal(continuedTask.id, stopped)
  assert.deepEqual((await call(workers[0]!, 'claim_design_feedback', { task: stopped, lease: continuedTask.lease })).feedback,
    [{ id: followUp.feedback, body: followUp.message }])
  assert.equal((await send(path + '/access', owner, { action: 'grant', role: 'view', email: 'task-editor@example.test' })).status, 200)
  assert.deepEqual((await (await send(skillsPath, collaborator)).json()).skills, [])
  assert.equal((await send(taskPath, collaborator, { action: 'queue', page, drafts: 1, brief: 'Viewer tries to queue' })).status, 403)
  assert.equal((await call(otherAccount, tool.claim)).code, 'AGENT_TASK_REQUIRED')
  assert.equal((await send(taskPath, owner, { action: 'stop', task: stopped })).status, 200)

  const anchored = await send(path + '/comments', owner, { page, frame: referenceFrame.id, body: 'Design the lighter empty state.' })
  assert.equal(anchored.status, 201)
  const { root } = await anchored.json()
  const replied = await send(path + '/comments', owner, { action: 'reply', thread: root, body: 'Use the shorter headline.' })
  assert.equal(replied.status, 201)
  const replyId = (await replied.json()).id
  const browserTask = '/canvas/' + canvas.id + '/design-tasks?comment=' + replyId
  const prefilled = await send(browserTask, owner)
  assert.equal(prefilled.status, 200)
  const form = await prefilled.text()
  assert.match(form, /Use the shorter headline\.<\/textarea>/)
  assert.ok(form.includes('name="context-frame:' + referenceFrame.id + '" checked'))
  assert.match(form, new RegExp('#thread-' + root))
  assert.doesNotMatch(await (await send(browserTask, collaborator)).text(), /Use the shorter headline/)
  const otherComment = await send('/api/v1/canvas/' + unrelated.id + '/comments', owner, { body: 'Private outside discussion' })
  const otherThread = (await otherComment.json()).root
  const fromComment = { action: 'queue', page, drafts: 1, comment: replyId, brief: 'Use the shorter headline.', requestId: randomUUID() }
  assert.equal((await send(taskPath, owner, { ...fromComment, comment: otherThread })).status, 404)
  const received = await Promise.all([send(taskPath, owner, fromComment), send(taskPath, owner, fromComment)])
  assert.deepEqual(received.map(result => result.status).sort(), [200, 201])
  const firstId = (await received[0]!.json()).id
  assert.equal((await received[1]!.json()).id, firstId)
  assert.equal((await send(taskPath, owner, { ...fromComment, brief: 'Changed submission' })).status, 409)
  const intake = await send(management, owner, { action: 'issue', label: 'Integration fixture', scope: 'edit', allowIntake: true })
  assert.equal(intake.status, 201)
  const intakeKey = (await intake.json()).token
  const intakeArgs = { requestId: randomUUID(), page, drafts: 1, brief: 'Design an integration draft.' }
  assert.equal((await call(workers[0]!, 'queue_design_task', intakeArgs)).code, 'AGENT_INTAKE_REQUIRED')
  assert.equal((await call(intakeKey, tool.claim)).code, 'AGENT_TASK_REQUIRED')
  assert.equal((await call(intakeKey, 'read_frame', { frame: referenceFrame.id })).code, 'AGENT_TASK_ONLY')
  assert.equal((await call(intakeKey, 'queue_design_task', { ...intakeArgs, page: unrelated.pages[0].id })).code, 'INVALID_DESIGN_TASK')
  const integration = await call(intakeKey, 'queue_design_task', intakeArgs)
  assert.equal(integration.state, 'queued')
  const replay = await call(intakeKey, 'queue_design_task', intakeArgs)
  assert.equal(replay.id, integration.id)
  assert.equal(replay.repeated, true)
  const backlog = (await (await send(taskPath, owner)).json()).tasks
  assert.deepEqual(backlog.filter((entry: { id: string }) => entry.id === firstId).map((entry: { intake: string, source_thread: number }) =>
    [entry.intake, entry.source_thread]), [['comment', root]])
  assert.equal(backlog.filter((entry: { intake: string }) => entry.intake === 'integration').length, 1)
  assert.equal((await send(taskPath, owner, { action: 'stop', task: firstId })).status, 200)
  const intakeClaim = (await call(workers[1]!, tool.claim)).task
  assert.equal(intakeClaim.id, integration.id)
  const intakeOutput = await call(workers[1]!, tool.complete, { task: integration.id, lease: intakeClaim.lease, designs: [design] })
  assert.equal(intakeOutput.state, 'completed')
  const importedDraft = (await (await send(path + '/frames/' + intakeOutput.frames[0], owner)).json()).frame
  assert.equal(importedDraft.page_id, page)
  assert.equal((await call(intakeKey, 'queue_design_task', intakeArgs)).state, 'completed')
})

test('frame CLI preserves both sides of a rename conflict and reports auth and timeout separately', async t => {
  const config = readConfig({})
  const database = openDatabase(':memory:')
  const server = createApp(database, config)
  const hanging = createServer(() => {})
  const folder = mkdtempSync(join(tmpdir(), 'designdesk-cli-'))
  server.listen(0, '127.0.0.1')
  hanging.listen(0, '127.0.0.1')
  await Promise.all([once(server, 'listening'), once(hanging, 'listening')])
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    hanging.closeAllConnections()
    await Promise.all([server, hanging].map(listener =>
      new Promise<void>((resolve, reject) => listener.close(error => error ? reject(error) : resolve()))))
    database.close()
    rmSync(folder, { force: true, recursive: true })
  })

  const send = (route: string, body: object, cookie = '') => fetch(origin + route, {
    method: 'POST', redirect: 'manual',
    headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const registered = await send('/register', { email: 'cli-owner@example.test', name: 'CLI fixture', password: 'frame CLI passphrase' })
  assert.equal(registered.status, 303)
  const session = registered.headers.getSetCookie()[0]?.split(';')[0]
  assert.ok(session)
  const { canvas } = await (await send('/api/v1/canvas', { title: 'CLI canvas' }, session)).json()
  const path = '/api/v1/canvas/' + canvas.id
  const original = '<main>Original content</main>'
  const initial = await send(path + '/frames', { action: 'create', page: canvas.pages[0].id, title: 'Initial title', source: original }, session)
  assert.equal(initial.status, 201)
  const { frame } = await initial.json()
  const issued = await send(path + '/agent-connections', { action: 'issue', label: 'CLI', scope: 'edit' }, session)
  assert.equal(issued.status, 201)
  const { token } = await issued.json()
  const executable = fileURLToPath(new URL('../src/cli.js', import.meta.url))
  const clientEnv = { DESIGNDESK_URL: origin, DESIGNDESK_AGENT_KEY: token,
    XDG_CONFIG_HOME: join(folder, 'config') }
  function cli(args: string[], settings: Record<string, string> = {}, explicitFrame = true, cwd = folder) {
    return new Promise<{ exit: number, body: Record<string, unknown> }>((resolve, reject) => {
      execFile(process.execPath, [executable, ...args, ...(explicitFrame ? ['--frame', frame.id] : [])], {
        cwd, env: { ...clientEnv, ...settings },
      }, (failure, stdout, stderr) => {
        if (failure && typeof failure.code !== 'number') return reject(failure)
        try {
          resolve({ exit: Number(failure?.code ?? 0), body: JSON.parse(failure ? stderr : stdout) })
        } catch (error) {
          reject(error)
        }
      })
    })
  }

  const pulledFile = join(folder, 'initial.html')
  const localFile = join(folder, 'renamed.html')
  assert.equal((await cli(['pull', '--file', pulledFile])).body.revision, 0)
  assert.equal(readFileSync(pulledFile, 'utf8'), original)
  assert.equal((await cli(['pull', '--file', pulledFile])).exit, 2)
  assert.equal((await cli(['diff', '--file', pulledFile])).body.changed, false)
  renameSync(pulledFile, localFile)
  writeFileSync(localFile, '<main>Local changes</main>')
  const rename = await send(path + '/frames', { action: 'edit', frame: frame.id, revision: 0, title: 'Remote rename' }, session)
  assert.equal(rename.status, 200)
  const conflict = await cli(['push', '--file', localFile, '--revision', '0'])
  assert.deepEqual(conflict, { exit: 5, body: { error: { code: 'STALE_FRAME', message: 'The frame changed in another session. Reload and try again.' } } })
  assert.equal(readFileSync(localFile, 'utf8'), '<main>Local changes</main>')
  const current = await cli(['status'])
  assert.equal(current.body.title, 'Remote rename')
  assert.equal(current.body.revision, 1)
  assert.equal((await cli(['push', '--file', localFile, '--revision', '1'])).body.revision, 2)
  assert.equal((await cli(['diff', '--file', localFile])).body.changed, false)
  assert.equal((await cli(['inspect'])).body.url, origin + `/canvas/${canvas.id}?page=${canvas.pages[0].id}&frame=${frame.id}`)
  assert.equal((await cli(['wait', '--revision', '2'])).body.revision, 2)
  assert.equal((await cli(['wait', '--revision', '3', '--timeout', '100'])).exit, 6)
  const outputFile = join(folder, 'exported.html')
  assert.equal((await cli(['export', '--format', 'source', '--file', outputFile])).exit, 0)
  assert.equal(readFileSync(outputFile, 'utf8'), '<main>Local changes</main>')
  assert.equal((await cli(['mcp', '--tool', 'read_frame', '--arguments', JSON.stringify({ frame: frame.id })], {}, false)).exit, 0)

  const linkFile = join(folder, '.designdesk.json')
  assert.equal((await cli(['link', '--canvas', canvas.id, '--file', 'linked.html'])).exit, 0)
  assert.equal((await cli(['pull'], {}, false)).body.linkUpdated, true)
  assert.equal(JSON.parse(readFileSync(linkFile, 'utf8')).revision, 2)
  writeFileSync(join(folder, 'linked.html'), '<main>Linked changes</main>')
  assert.equal((await cli(['push'], {}, false)).body.revision, 3)
  const linkBody = readFileSync(linkFile, 'utf8')
  assert.equal(JSON.parse(linkBody).revision, 3)
  assert.doesNotMatch(linkBody, /dd_agent_|token/)

  const login = spawn(process.execPath, [executable, 'login', '--timeout', '12000'], { cwd: folder, env: clientEnv,
    timeout: 14000, stdio: ['ignore', 'pipe', 'pipe'] })
  const completed = once(login, 'close')
  const devicePrompt = createInterface({ input: login.stderr })
  const [notice] = await once(devicePrompt, 'line')
  const authorization = JSON.parse(notice)
  assert.equal(authorization.verificationUri, origin + '/native/signin')
  assert.equal((await send('/native/signin', { code: authorization.code, password: 'frame CLI passphrase' }, session)).status, 200)
  assert.deepEqual(await completed, [0, null])
  const otherFolder = join(folder, 'native-project')
  mkdirSync(otherFolder)
  assert.equal((await cli(['link', '--canvas', canvas.id], { DESIGNDESK_AGENT_KEY: '' }, false, otherFolder)).exit, 0)
  assert.equal((await cli(['logout'], {}, false)).exit, 0)
  assert.equal(database.prepare('SELECT count(*) AS n FROM native_sessions').get()?.n, 0)
  const badKey = await cli(['status'], { DESIGNDESK_AGENT_KEY: 'dd_agent_' + '0'.repeat(64) })
  assert.equal(badKey.exit, 3)
  const slow = await cli(['status', '--timeout', '25'], { DESIGNDESK_URL: 'http://127.0.0.1:' + (hanging.address() as AddressInfo).port })
  assert.equal(slow.exit, 6)
})

test('PNG and PDF exports preserve selected revisions, isolate layers and recheck live image grants', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'designdesk-render-test-'))
  const config = readConfig({ RENDER_SPOOL: directory })
  const database = openDatabase(':memory:')
  let clock = Date.now()
  const server = createApp(database, config, { now: () => clock })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
    rmSync(directory, { force: true, recursive: true })
  })
  const send = (route: string, cookie = '', fields?: object) => fetch(origin + route, {
    method: fields ? 'POST' : 'GET', redirect: 'manual',
    headers: { origin, cookie, 'content-type': 'application/json' }, body: fields ? JSON.stringify(fields) : undefined,
  })
  async function register(email: string) {
    const response = await send('/register', '', { email, name: 'Render fixture', password: 'Render fixture passphrase' })
    assert.equal(response.status, 303)
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0]
    assert.ok(cookie)
    return cookie
  }
  async function takeRequest() {
    for (let index = 0; index < 50; index++) {
      const name = readdirSync(directory)[0]
      if (name) {
        const job = join(directory, name)
        try {
          renameSync(join(job, 'request.json'), join(job, 'claimed.json'))
          return job
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }
      await delay(20)
    }
    throw new Error('The app did not enqueue a render request')
  }
  const owner = await register('renderer-owner@example.test')
  const viewer = await register('renderer-viewer@example.test')
  const { canvas } = await (await send('/api/v1/canvas', owner, { title: 'Renderer canvas' })).json()
  const path = '/api/v1/canvas/' + canvas.id
  const invite = await send(path + '/access', owner, { action: 'grant', email: 'renderer-viewer@example.test', role: 'view' })
  assert.equal(invite.status, 200)
  const { members } = await invite.json()
  const created = await send(path + '/frames', owner, {
    action: 'create', page: canvas.pages[0].id, title: 'PNG demo', width: 2, height: 2, source: '<main>Revision zero</main>',
  })
  assert.equal(created.status, 201)
  const { frame } = await created.json()
  const pngPath = path + '/frames/' + frame.id + '/png'
  const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  assert.equal((await send(pngPath)).status, 401)
  assert.equal((await send(path + '/frames/' + frame.id + '/image-link', viewer, { action: 'create' })).status, 403)

  const pending = send(pngPath + '?revision=0', viewer)
  const job = await takeRequest()
  assert.deepEqual(JSON.parse(readFileSync(join(job, 'claimed.json'), 'utf8')), { format: 'png', width: 2, height: 2 })
  const busy = await send(pngPath, owner)
  assert.equal(busy.status, 503)
  assert.equal((await busy.json()).error.code, 'RENDER_BUSY')
  const updated = await send(path + '/frames', owner, { action: 'edit', frame: frame.id, revision: 0, source: '<main>Latest revision</main>' })
  assert.equal(updated.status, 200)
  const htmlSnapshot = readFileSync(join(job, 'frame.html'), 'utf8')
  assert.match(htmlSnapshot, /Revision zero/)
  assert.doesNotMatch(htmlSnapshot, /Latest revision/)
  assert.match(htmlSnapshot, /Content-Security-Policy/)
  writeFileSync(join(job, 'result.png'), png)
  const first = await pending
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('x-designdesk-frame-revision'), '0')
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), png)
  assert.deepEqual(readdirSync(directory), [])

  const revoked = send(pngPath, viewer)
  const revokedJob = await takeRequest()
  assert.equal((await send(path + '/access', owner, { action: 'revoke', member: members[0].id })).status, 200)
  writeFileSync(join(revokedJob, 'result.png'), png)
  assert.equal((await revoked).status, 404)
  assert.deepEqual(readdirSync(directory), [])

  const failed = send(pngPath, owner)
  const failedJob = await takeRequest()
  writeFileSync(join(failedJob, 'failed'), '')
  const failure = await failed
  assert.equal(failure.status, 503)
  assert.equal((await failure.json()).error.code, 'RENDER_FAILED')
  assert.equal((await send(path + '/frames/' + frame.id, owner)).status, 200)

  const selection = new URLSearchParams([['frame', frame.id + ':1'], ['frame', frame.id + ':0']])
  const pdfPath = path + '/exports/pdf?' + selection
  assert.equal((await send(pdfPath)).status, 401)
  assert.equal((await send(path + '/exports/pdf', owner)).status, 422)
  const pdfPending = send(pdfPath, owner)
  const pdfJob = await takeRequest()
  assert.deepEqual(JSON.parse(readFileSync(join(pdfJob, 'claimed.json'), 'utf8')), { format: 'pdf' })
  const pages = readFileSync(join(pdfJob, 'frame.html'), 'utf8')
  assert.ok(pages.indexOf('Latest revision') >= 0)
  assert.ok(pages.indexOf('Latest revision') < pages.indexOf('Revision zero'))
  assert.match(pages, /iframe sandbox srcdoc=/)
  const samplePdf = Buffer.from('%PDF-1.4\n% Response fixture intentionally contains only a header and marker\n%%EOF')
  writeFileSync(join(pdfJob, 'result.pdf'), samplePdf)
  const pdf = await pdfPending
  assert.equal(pdf.status, 200)
  assert.equal(pdf.headers.get('content-type'), 'application/pdf')
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), samplePdf)
  assert.deepEqual(readdirSync(directory), [])

  const framePath = path + '/frames/' + frame.id
  const shape = await send(path + '/frames', owner, {
    action: 'layer', operation: 'add', frame: frame.id, revision: 1, kind: 'rect',
    x: 0, y: 0, width: 1, height: 1, fill: '#fa0000',
  })
  assert.equal(shape.status, 200)
  const selected = frameLayers((await shape.json()).frame.layer_document)[0]!.id
  const font = readFileSync(new URL('../../test/fixtures/triangle.woff2', import.meta.url))
  const upload = new FormData()
  upload.set('kind', 'font')
  upload.set('name', 'Linked export font')
  upload.set('file', new Blob([new Uint8Array(font)], { type: 'font/woff2' }), 'triangle.woff2')
  const uploaded = await fetch(origin + path + '/media', { method: 'POST', headers: { origin, cookie: owner }, body: upload })
  assert.equal(uploaded.status, 201)
  assert.equal((await send(path + '/media', owner, {
    operation: 'apply', frame: frame.id, revision: 2, font: (await uploaded.json()).id,
  })).status, 200)

  const layered = send(pngPath + '?revision=3&layer=' + selected, owner)
  const layerJob = await takeRequest()
  assert.equal((await send(path + '/media', owner, { operation: 'apply', frame: frame.id, revision: 3 })).status, 200)
  const isolatedLayer = readFileSync(join(layerJob, 'frame.html'), 'utf8')
  assert.match(isolatedLayer, /#fa0000/)
  assert.match(isolatedLayer, /data:font\/woff2;base64/)
  assert.doesNotMatch(isolatedLayer, /Latest revision/)
  writeFileSync(join(layerJob, 'result.png'), png)
  const layerResult = await layered
  assert.equal(layerResult.status, 200)
  assert.equal(layerResult.headers.get('x-designdesk-frame-revision'), '3')
  assert.match(layerResult.headers.get('content-disposition') ?? '', /layer.png/)
  assert.equal((await send(pngPath + '?layer=' + canvas.id, owner)).status, 404)

  const page = canvas.pages[0].id
  const pageShape = await send(path + '/pages', owner, {
    action: 'layer', operation: 'add', page, revision: 0, kind: 'rect', x: 10, y: 20, width: 2, height: 2, fill: '#124356',
  })
  assert.equal(pageShape.status, 200)
  const pageLayer = frameLayers((await pageShape.json()).layerDocument)[0]!.id
  const pagePng = path + '/pages/' + page + '/layer/' + pageLayer + '.png'
  assert.equal((await send(pagePng + '?revision=0', owner)).status, 409)
  const pageDownload = send(pagePng + '?revision=1', owner)
  const pageJob = await takeRequest()
  assert.match(readFileSync(join(pageJob, 'frame.html'), 'utf8'), /viewBox="10 20 2 2"/)
  writeFileSync(join(pageJob, 'result.png'), png)
  assert.equal((await pageDownload).status, 200)

  const issuePreviewKey = async () => {
    const issued = await send(path + '/agent-connections', owner, { action: 'issue', label: 'Preview fixture', scope: 'view' })
    assert.equal(issued.status, 201)
    return issued.json()
  }
  const mcpPreview = (token: string) => fetch(origin + '/api/v1/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token,
      'mcp-protocol-version': '2025-11-25' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'preview_frame', arguments: { frame: frame.id, includeImage: true } } }),
  })
  const previewKey = await issuePreviewKey()
  const pendingPreview = mcpPreview(previewKey.token)
  const previewJob = await takeRequest()
  assert.match(readFileSync(join(previewJob, 'frame.html'), 'utf8'), /Latest revision/)
  writeFileSync(join(previewJob, 'result.png'), png)
  const { result: inline } = await (await pendingPreview).json()
  assert.equal(inline.structuredContent.frame.revision, 4)
  assert.deepEqual(inline.content.slice(1), [
    { type: 'image', mimeType: 'image/png', data: png.toString('base64') },
    { type: 'resource_link', uri: origin + `/canvas/${canvas.id}?page=${page}&frame=${frame.id}`,
      name: 'Open in DesignDesk', mimeType: 'text/html' },
  ])

  const revokedPreview = mcpPreview(previewKey.token)
  const revokedPreviewJob = await takeRequest()
  assert.equal((await send(path + '/agent-connections', owner, { action: 'revoke', id: previewKey.id })).status, 200)
  writeFileSync(join(revokedPreviewJob, 'result.png'), png)
  const { result: deniedPreview } = await (await revokedPreview).json()
  assert.equal(deniedPreview.isError, true)
  assert.equal(deniedPreview.structuredContent.code, 'AGENT_TOKEN_REQUIRED')
  assert.deepEqual(deniedPreview.content.map((entry: { type: string }) => entry.type), ['text'])

  const links = framePath + '/image-link'
  assert.equal((await send(links, viewer, { action: 'create' })).status, 404)
  const shared = await send(links, owner, { action: 'create' })
  assert.equal(shared.status, 201)
  const livePath = (await shared.json()).path
  const publicPending = send(livePath)
  const publicJob = await takeRequest()
  assert.doesNotMatch(readFileSync(join(publicJob, 'frame.html'), 'utf8'), /data:font\/woff2;base64/)
  writeFileSync(join(publicJob, 'result.png'), png)
  const image = await publicPending
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('x-designdesk-frame-revision'), '4')
  assert.equal(image.headers.get('cross-origin-resource-policy'), 'cross-origin')
  assert.equal((await send(livePath)).status, 200)
  assert.deepEqual(readdirSync(directory), [])

  clock += 60_001
  const refresh = send(livePath)
  const refreshJob = await takeRequest()
  writeFileSync(join(refreshJob, 'result.png'), png)
  assert.equal((await refresh).status, 200)

  assert.equal((await send(path + '/frames', owner, {
    action: 'edit', frame: frame.id, revision: 4, source: '<main>New live revision</main>',
  })).status, 200)
  const latest = send(livePath)
  const latestJob = await takeRequest()
  assert.match(readFileSync(join(latestJob, 'frame.html'), 'utf8'), /New live revision/)
  assert.equal((await send(links, owner, { action: 'revoke' })).status, 200)
  writeFileSync(join(latestJob, 'result.png'), png)
  assert.equal((await latest).status, 404)
  assert.equal((await send(livePath)).status, 404)

  const expiring = await send(links, owner, { action: 'create' })
  assert.equal(expiring.status, 201)
  const freshLink = (await expiring.json()).path
  clock += 7 * 24 * 60 * 60 * 1000
  assert.equal((await send(freshLink)).status, 404)
})

test('local runner streams checkpoints and completes only with a current task lease', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'designdesk-runner-'))
  const config = readConfig({})
  const database = openDatabase(':memory:')
  let clock = Date.now()
  const server = createApp(database, config, { now: () => clock })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const send = (route: string, cookie: string, body?: object) => fetch(origin + route, {
    method: body ? 'POST' : 'GET', redirect: 'manual', headers: { origin, cookie, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const account = await send('/register', '', { email: 'runner@example.test', name: 'Runner editor', password: 'Local runner passphrase' })
  assert.equal(account.status, 303)
  const cookie = account.headers.getSetCookie()[0]!.split(';')[0]!
  const { canvas } = await (await send('/api/v1/canvas', cookie, { title: 'Runner fixture' })).json()
  const path = '/api/v1/canvas/' + canvas.id
  const tasks = path + '/design-tasks'
  const queue = async () => {
    const response = await send(tasks, cookie, { action: 'queue', page: canvas.pages[0].id, drafts: 1, brief: 'Local runner test' })
    assert.equal(response.status, 201)
    return (await response.json()).id
  }
  const issued = await send(path + '/agent-connections', cookie, { action: 'issue', label: 'Desktop worker', scope: 'edit', allowTasks: true })
  assert.equal(issued.status, 201)
  const { token } = await issued.json()
  const first = await queue()
  assert.equal((await (await send(tasks, cookie)).json()).localRunners, 0)
  assert.match(await (await send(tasks.replace('/api/v1', ''), cookie)).text(), /Local tasks stay queued/)

  const worker = join(folder, 'worker.mjs')
  writeFileSync(worker, `import assert from 'node:assert/strict'
let input = ''
for await (const text of process.stdin) input += text
const { task, model } = JSON.parse(input)
assert.equal(task.lease, undefined)
assert.equal(process.env.DESIGNDESK_AGENT_KEY, undefined)
assert.equal(model, 'fixture')
const draft = { title: 'Runner draft', source: '<main>Generated locally</main>' }
console.log(JSON.stringify({ type: 'checkpoint', slot: 1, sequence: 1, stage: 'designing', design: draft }))
console.log(JSON.stringify({ type: 'complete', designs: [draft] }))
`)
  const runner = fileURLToPath(new URL('../../integrations/local-runner.mjs', import.meta.url))
  const output = await new Promise<string>((resolve, reject) => execFile(process.execPath, [runner, '--once', '--command', process.execPath,
    '--arg', worker, '--model', 'fixture'], { timeout: 8000, env: { DESIGNDESK_URL: origin, DESIGNDESK_AGENT_KEY: token } },
  (failure, stdout) => failure ? reject(failure) : resolve(stdout)))
  const events = output.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(events.map(item => item.type), ['online', 'claimed', 'checkpoint', 'completed'])
  assert.equal(events[1].task, first)
  assert.equal(events[3].frames.length, 1)
  assert.equal((await (await send(tasks, cookie)).json()).localRunners, 0)

  const second = await queue()
  async function tool(name: string, args: object) {
    const reply = await fetch(origin + '/api/v1/mcp', { method: 'POST', headers: {
      authorization: 'Bearer ' + token, 'content-type': 'application/json',
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    return (await reply.json()).result
  }
  assert.equal((await tool('set_runner_presence', { online: true })).isError, false)
  assert.equal((await (await send(tasks, cookie)).json()).localRunners, 1)
  const { task } = (await tool('claim_design_task', {})).structuredContent
  assert.equal(task.id, second)
  clock += 5 * 60_000 + 1
  assert.equal((await (await send(tasks, cookie)).json()).localRunners, 0)
  const late = await tool('complete_design_task', { task: second, lease: task.lease,
    designs: [{ title: 'Late attempt', source: '<main>Late</main>' }] })
  assert.equal(late.structuredContent.code, 'DESIGN_TASK_STALE')
  assert.equal(database.prepare('SELECT count(*) AS n FROM frames').get()?.n, 1)
})

test('automation schedules use one civil-day occurrence across daylight-saving changes', () => {
  const schedule = { zone: 'America/New_York', time: '02:30', frequency: 'daily' } as const
  assert.equal(localOccurrence(schedule, Date.parse('2026-03-08T06:59:00Z')), undefined)
  assert.equal(localOccurrence(schedule, Date.parse('2026-03-08T07:00:00Z')), '2026-03-08')
  const repeated = { ...schedule, time: '01:30' }
  assert.equal(localOccurrence(repeated, Date.parse('2026-11-01T05:30:00Z')), '2026-11-01')
  assert.equal(localOccurrence(repeated, Date.parse('2026-11-01T06:30:00Z')), '2026-11-01')
})

test('approval automations group revisions once across restart and stop a dependent step when approval changes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'designdesk-automations-'))
  const databasePath = join(directory, 'fixture.sqlite')
  const config = readConfig({})
  let database = openDatabase(databasePath)
  let server = createApp(database, config)
  let origin = ''
  async function listen() {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    config.origin = new URL(origin)
  }
  async function stopServer() {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  }
  await listen()
  t.after(async () => { await stopServer(); rmSync(directory, { force: true, recursive: true }) })
  const send = (route: string, cookie: string, fields?: object) => fetch(origin + route, {
    method: fields ? 'POST' : 'GET', redirect: 'manual', headers: { origin, cookie, 'content-type': 'application/json' },
    body: fields ? JSON.stringify(fields) : undefined,
  })
  const account = await send('/register', '', { email: 'automation@example.test', name: 'Automation owner', password: 'Automation fixture passphrase' })
  assert.equal(account.status, 303)
  const cookie = account.headers.getSetCookie()[0]!.split(';')[0]!
  const { canvas } = await (await send('/api/v1/canvas', cookie, { title: 'Automation fixture' })).json()
  const path = '/api/v1/canvas/' + canvas.id
  const page = canvas.pages[0].id
  const route = path + '/automations'
  async function createFrame(title: string) {
    const response = await send(path + '/frames', cookie, { action: 'create', page, title, source: `<main>${title}</main>` })
    assert.equal(response.status, 201)
    return (await response.json()).frame.id as string
  }
  const first = await createFrame('First approved')
  const second = await createFrame('Second approved')
  const approve = await send(path + '/approvals', cookie, { action: 'approve', frames: [first, second].map(frame => ({ frame, revision: 0 })) })
  assert.equal(approve.status, 200)
  const list = async () => (await (await send(route, cookie)).json()).workflows
  const workflow = { action: 'create', name: 'Approved handoff', trigger: 'approval', preset: 'record', enabled: false }
  const created = await send(route, cookie, workflow)
  assert.equal(created.status, 201)
  const { id } = await created.json()
  const manual = await (await send(route, cookie, { id, action: 'run' })).json()
  assert.ok(manual.run)
  assert.equal((await send(route, cookie, { id, action: 'run' })).status, 409)
  async function until(id: string, condition: (state: string, step: number) => boolean) {
    for (let tries = 0; tries < 100; tries++) {
      const flow = (await list()).find((item: { id: string }) => item.id === id)
      if (flow?.history[0] && condition(flow.history[0].state, flow.history[0].step)) return flow.history[0]
      await delay(50)
    }
    throw new Error('The workflow did not reach the expected run state')
  }
  const done = await until(id, state => state === 'completed')
  assert.deepEqual(done.handoff.approvals.map((item: { frame: string }) => item.frame).sort(), [first, second].sort())
  assert.equal((await (await send(route, cookie, { id, action: 'run' })).json()).run, null)
  assert.equal((await send(route, cookie, { id, action: 'toggle', revision: 0, enabled: true })).status, 200)
  await stopServer()
  database = openDatabase(databasePath)
  server = createApp(database, config)
  await listen()
  assert.equal((await (await send(route, cookie, { id, action: 'run' })).json()).run, null)
  assert.equal((await list())[0].history.length, 1)

  const deferred = await send(route, cookie, { ...workflow, name: 'Wait for draft', preset: 'design-handoff', page, brief: 'Create a local draft' })
  assert.equal(deferred.status, 201)
  const secondWorkflow = (await deferred.json()).id
  assert.ok((await (await send(route, cookie, { id: secondWorkflow, action: 'run' })).json()).run)
  const waiting = await until(secondWorkflow, (state, step) => state === 'running' && step === 1)
  await delay(1100)
  const stillWaiting = (await list()).find((item: { id: string }) => item.id === secondWorkflow).history[0]
  assert.equal(stillWaiting.step, 1)
  assert.equal(stillWaiting.handoff, undefined)
  const edit = await send(path + '/frames', cookie, { action: 'edit', frame: first, revision: 1, source: '<main>Superseded</main>' })
  assert.equal(edit.status, 200)
  const stopped = await until(secondWorkflow, state => state === 'stopped')
  assert.match(stopped.message, /no longer current/)
  assert.equal(database.prepare('SELECT state FROM design_tasks WHERE id = ?').get(waiting.task)?.state, 'stopped')

  const localRun = await send(route, cookie, { ...workflow, name: 'Completed handoff', trigger: 'manual', preset: 'design-handoff',
    page, brief: 'Create an approved workflow fixture draft' })
  assert.equal(localRun.status, 201)
  const localWorkflow = (await localRun.json()).id
  assert.ok((await (await send(route, cookie, { id: localWorkflow, action: 'run' })).json()).run)
  const localWaiting = await until(localWorkflow, (state, step) => state === 'running' && step === 1)
  const issued = await send(path + '/agent-connections', cookie, { action: 'issue', label: 'Local worker', scope: 'edit', allowTasks: true })
  assert.equal(issued.status, 201)
  const { token } = await issued.json()
  async function call(name: string, arguments_: object) {
    const response = await fetch(origin + '/api/v1/mcp', { method: 'POST', headers: {
      authorization: 'Bearer ' + token, 'content-type': 'application/json',
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: arguments_ } }) })
    const { result } = await response.json()
    assert.equal(result.isError, false)
    return result.structuredContent
  }
  const { task } = await call('claim_design_task', {})
  assert.equal(task.id, localWaiting.task)
  const output = await call('complete_design_task', { task: task.id, lease: task.lease,
    designs: [{ title: 'Workflow draft', source: '<main>Generated outcome</main>' }] })
  const finished = await until(localWorkflow, state => state === 'completed')
  assert.deepEqual(finished.handoff.frames, output.frames)
})

test('Storybook sync updates tracked variants without changing a colliding local component or token', async t => {
  const config = readConfig({})
  const database = openDatabase(':memory:')
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })
  const request = (path: string, cookie: string, fields?: object) => fetch(origin + path, {
    method: fields ? 'POST' : 'GET', redirect: 'manual', headers: { origin, cookie, 'content-type': 'application/json' },
    body: fields ? JSON.stringify(fields) : undefined,
  })
  const account = await request('/register', '', { email: 'storybook@example.test', name: 'Story editor', password: 'Story fixture passphrase' })
  assert.equal(account.status, 303)
  const cookie = account.headers.getSetCookie()[0]!.split(';')[0]!
  const { canvas } = await (await request('/api/v1/canvas', cookie, { title: 'Storybook synchronization' })).json()
  const path = '/api/v1/canvas/' + canvas.id
  const componentPath = path + '/design-system/components'
  const storyPath = path + '/storybook'
  const local = await request(componentPath, cookie, { operation: 'define', revision: 0, title: 'Card / Primary',
    source: '<p>Original local component</p>', fill: '#ffffff' })
  assert.equal(local.status, 200)
  const localId = (await local.json()).definitions[0].id
  assert.equal((await request(path + '/design-system', cookie, { operation: 'token', revision: 0,
    name: 'brand', kind: 'color', value: '#aa0000' })).status, 200)
  const font = readFileSync(new URL('../../test/fixtures/triangle.woff2', import.meta.url)).toString('base64')
  const bundle = { version: 1, source: 'http://localhost:6006/', stories: [
    { id: 'card--primary', title: 'Card / Primary', source: '<main><p>First variant</p><script>unsafe()</script></main>' },
    { id: 'card--secondary', title: 'Card / Secondary', source: '<p>Unselected variant</p>' },
  ], tokens: [{ name: 'brand', kind: 'color', value: '#0000aa' }], fonts: [{ name: 'Story font', bytes: font }] }
  const preview = await request(storyPath, cookie, { operation: 'preview', package: bundle })
  assert.equal(preview.status, 200)
  assert.equal((await preview.json()).stories.length, 2)
  assert.equal(database.prepare('SELECT count(*) AS n FROM storybook_components').get()?.n, 0)
  const sync = async () => {
    const response = await request(storyPath, cookie, { operation: 'sync', package: bundle, stories: ['card--primary'] })
    assert.equal(response.status, 200, response.ok ? '' : await response.text())
    return response.json()
  }
  const first = await sync()
  assert.equal(first.stories[0].status, 'created')
  assert.equal(first.stories[0].title, 'Card / Primary · Storybook')
  assert.equal(first.tokens[0].status, 'conflict')
  assert.equal(first.fonts[0].status, 'created')
  const component = first.stories[0].component
  bundle.stories[0]!.source = '<main><h2>New element tree</h2></main>'
  const updated = await sync()
  assert.equal(updated.stories[0].status, 'updated')
  assert.equal(updated.stories[0].component, component)
  assert.equal((await sync()).stories[0].status, 'unchanged')
  const catalog = await (await request(componentPath, cookie)).json()
  assert.equal(catalog.definitions.length, 2)
  assert.equal(catalog.definitions.find((item: { id: string }) => item.id === localId).source, '<p>Original local component</p>')
  assert.equal(catalog.definitions.find((item: { id: string }) => item.id === component).source, '<main><h2>New element tree</h2></main>')
  assert.equal((await (await request(path + '/design-system', cookie)).json()).tokens[0].value, '#aa0000')
  assert.equal((await request(componentPath, cookie, { operation: 'define', revision: catalog.revision, component,
    title: 'Local Storybook edit', fill: '#ffffff', source: '<p>Edited by the user</p>' })).status, 200)
  assert.equal((await sync()).stories[0].status, 'conflict')
})

test('signed webhook retries keep event identity and recheck scope, target and secret rotation', async t => {
  const config = readConfig({ WEBHOOK_HOSTS: 'hooks.example.test', WEBHOOK_KEY: 'f'.repeat(64) })
  const database = openDatabase(':memory:')
  const sent: { url: string, body: string, headers: Record<string, string> }[] = []
  let clock = Date.now() + 1000
  const server = createApp(database, config, { now: () => clock, async sendWebhook(url, body, headers) {
    sent.push({ url: url.href, body, headers })
    return sent.length === 1 ? 503 : 204
  } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })
  const send = (route: string, cookie: string, body?: object) => fetch(origin + route, {
    method: body ? 'POST' : 'GET', redirect: 'manual', headers: { origin, cookie, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  async function register(email: string) {
    const response = await send('/register', '', { email, name: 'Webhook fixture', password: 'Webhook fixture passphrase' })
    assert.equal(response.status, 303)
    return response.headers.getSetCookie()[0]!.split(';')[0]!
  }
  const owner = await register('hook-owner@example.test')
  const visitor = await register('hook-visitor@example.test')
  const { canvas } = await (await send('/api/v1/canvas', owner, { title: 'Webhook fixture' })).json()
  const path = '/api/v1/canvas/' + canvas.id
  const hookPath = path + '/webhooks'
  const settings = { action: 'create', target: 'https://hooks.example.test/events', events: ['frame.created'] }
  const shared = await send(path + '/share', owner, { action: 'generate', role: 'edit' })
  assert.equal(shared.status, 201)
  const shareLink = new URL((await shared.json()).link).pathname
  assert.equal((await send(shareLink, visitor)).status, 200)
  assert.equal((await send(hookPath, visitor, settings)).status, 404)
  assert.equal((await send(hookPath, owner, { ...settings, target: 'https://127.0.0.1/events' })).status, 422)
  const create = await send(hookPath, owner, settings)
  assert.equal(create.status, 201)
  const subscription = await create.json()
  assert.match(subscription.secret, /^[a-f0-9]{64}$/)
  assert.doesNotMatch(await (await send(hookPath, owner)).text(), new RegExp(subscription.secret))
  const stored = database.prepare('SELECT secret FROM webhook_subscriptions WHERE id = ?').get(subscription.id)?.secret
  assert.ok(stored instanceof Uint8Array)
  assert.equal(Buffer.from(stored).includes(Buffer.from(subscription.secret)), false)
  const frameWrite = await send(path + '/frames', owner, { action: 'create', page: canvas.pages[0].id,
    title: 'Private content', source: '<main>Do not deliver this source</main>' })
  assert.equal(frameWrite.status, 201)
  clock = Date.now() + 1000
  async function waitFor(count: number) {
    for (let tries = 0; tries < 100 && sent.length < count; tries++) await delay(30)
    assert.equal(sent.length, count)
  }
  function signature(delivery: typeof sent[number], secret: string) {
    return 'sha256=' + createHmac('sha256', secret).update(delivery.headers['x-designdesk-timestamp'] + '.' + delivery.body).digest('hex')
  }
  await waitFor(1)
  const first = sent[0]!
  assert.equal(first.url, settings.target)
  assert.equal(first.headers['x-designdesk-signature'], signature(first, subscription.secret))
  assert.equal(JSON.parse(first.body).type, 'frame.created')
  assert.doesNotMatch(first.body, /Private content|Do not deliver/)
  const rotate = await send(hookPath, owner, { action: 'rotate', id: subscription.id })
  assert.equal(rotate.status, 200)
  const rotated = (await rotate.json()).secret
  assert.notEqual(rotated, subscription.secret)
  clock += 31_000
  await waitFor(2)
  const retry = sent[1]!
  assert.equal(retry.body, first.body)
  assert.equal(retry.headers['x-designdesk-delivery-id'], first.headers['x-designdesk-delivery-id'])
  assert.equal(retry.headers['x-designdesk-event-id'], first.headers['x-designdesk-event-id'])
  assert.equal(retry.headers['x-designdesk-signature'], signature(retry, rotated))
  assert.notEqual(retry.headers['x-designdesk-signature'], signature(retry, subscription.secret))

  const issued = await send(path + '/agent-connections', owner, { action: 'issue', label: 'Agent hook', scope: 'edit' })
  const grant = await issued.json()
  const agent = await fetch(origin + '/api/v1/mcp', { method: 'POST', headers: {
    authorization: 'Bearer ' + grant.token, 'content-type': 'application/json',
  }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'manage_webhooks', arguments: settings } }) })
  const { result } = await agent.json()
  assert.equal(result.isError, false)
  assert.match(result.structuredContent.secret, /^[a-f0-9]{64}$/)
  assert.equal((await send(path + '/agent-connections', owner, { action: 'revoke', id: grant.id })).status, 200)
  assert.equal(database.prepare('SELECT count(*) AS n FROM webhook_subscriptions').get()?.n, 1)

  assert.equal((await send(hookPath, owner, { action: 'test', id: subscription.id })).status, 200)
  config.webhookHosts.delete('hooks.example.test')
  await delay(1200)
  assert.equal(sent.length, 2)
  const { subscriptions } = await (await send(hookPath, owner)).json()
  assert.ok(subscriptions[0].deliveries.some((item: { state: string }) => item.state === 'cancelled'))
})

test('live screen sync scopes keys, refreshes stable routes and preserves manual changes', async t => {
  const config = readConfig({})
  const database = openDatabase(':memory:')
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })
  const send = (route: string, cookie: string, body?: object) => fetch(origin + route, {
    method: body ? 'POST' : 'GET', redirect: 'manual', headers: { origin, cookie, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  async function register(email: string) {
    const response = await send('/register', '', { email, name: 'Capture fixture', password: 'Capture fixture passphrase' })
    assert.equal(response.status, 303)
    return response.headers.getSetCookie()[0]!.split(';')[0]!
  }
  const owner = await register('sync-owner@example.test')
  const editor = await register('sync-editor@example.test')
  const { canvas } = await (await send('/api/v1/canvas', owner, { title: 'Live app' })).json()
  const path = '/api/v1/canvas/' + canvas.id
  const page = canvas.pages[0].id
  const keys = path + '/capture-connections'
  assert.equal((await send(path + '/access', owner, { action: 'grant', email: 'sync-editor@example.test', role: 'edit' })).status, 200)
  const issue = { action: 'issue', label: 'App capture runner', page }
  assert.equal((await send(keys, editor, issue)).status, 403)
  const response = await send(keys, owner, issue)
  assert.equal(response.status, 201)
  const key = await response.json()
  assert.doesNotMatch(await (await send(keys, owner)).text(), /dd_capture_/)
  const capture = (input: object, current = key.token) => fetch(origin + '/api/v1/capture-sync', {
    method: 'POST', headers: { authorization: 'Bearer ' + current, 'content-type': 'application/json' }, body: JSON.stringify(input),
  })
  const screen = (route: string, source: string) => ({ route, title: route, source, width: 600, height: 400 })
  const initial = { screens: [screen('/', '<main>Home</main>'), screen('/settings', '<main>Settings</main>')],
    links: [{ from: '/', to: '/settings', label: 'Open settings' }] }
  assert.equal((await capture(initial, 'invalid')).status, 401)
  const created = await (await capture(initial)).json()
  assert.equal(created.page, page)
  assert.deepEqual(created.screens.map((result: { status: string }) => result.status), ['created', 'created'])
  const home = created.screens[0].frame
  const settings = created.screens[1].frame
  const prototypeResponse = await send(path + '/prototype', owner)
  const proto = await prototypeResponse.json()
  assert.deepEqual(proto.hotspots.map((item: { frame: string, target: string }) => [item.frame, item.target]), [[home, settings]])

  const repeated = await (await capture(initial)).json()
  assert.deepEqual(repeated.screens.map((result: { status: string }) => result.status), ['unchanged', 'unchanged'])
  assert.equal(repeated.navigation.changed, false)
  assert.equal((await capture({ screens: [screen('/rollback', '<p>Rollback</p>')], links: [{ from: '/rollback', to: '/unknown', label: 'Broken' }] })).status, 422)
  assert.equal(database.prepare('SELECT count(*) AS n FROM frames').get()?.n, 2)

  const next = await (await capture({ screens: [screen('/', '<main onclick="alert(1)">New home<script>unsafe()</script></main>')] })).json()
  assert.deepEqual(next.screens[0], { route: '/', frame: home, revision: 1, status: 'updated' })
  const newFrame = (await (await send(path + '/frames/' + home, owner)).json()).frame
  assert.equal(newFrame.source, '<main>New home</main>')
  const history = (await (await send(path + '/frames/' + home + '/history', owner)).json()).history
  assert.equal(history[0].agent, 'App capture runner')
  assert.equal((await send(path + '/frames', editor, { action: 'edit', frame: home, revision: 1, source: '<p>Human edit</p>' })).status, 200)
  assert.equal((await send(path + '/prototype', owner, { revision: proto.revision, operation: 'hotspot', id: proto.hotspots[0].id,
    frame: home, label: 'Manually named', action: 'navigate', trigger: 'click', target: settings })).status, 200)

  const preserved = await (await capture(initial)).json()
  assert.deepEqual(preserved.screens[0], { route: '/', frame: home, revision: 2, status: 'skipped', reason: 'LOCAL_CHANGE' })
  assert.equal(preserved.navigation.preserved, 1)
  const editedPrototype = await (await send(path + '/prototype', owner)).json()
  assert.equal(editedPrototype.hotspots[0].label, 'Manually named')
  assert.equal((await (await send(path + '/frames/' + home, owner)).json()).frame.source, '<p>Human edit</p>')
  assert.equal((await send(keys, owner, { action: 'revoke', id: key.id })).status, 200)
  assert.equal((await capture({ screens: [screen('/revoked', '<p>Revoked</p>')] })).status, 401)
  assert.equal(database.prepare('SELECT count(*) AS n FROM frames').get()?.n, 2)
})

test('website capture imports only selected static pages and commits the batch atomically', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'designdesk-website-test-'))
  const config = readConfig({ RENDER_SPOOL: directory, WEBSITE_CAPTURE_HOSTS: 'design.example.test' })
  const database = openDatabase(':memory:')
  const site = 'https://design.example.test'
  const downloads: string[] = []
  const server = createApp(database, config, { async downloadWebsite(url) {
    downloads.push(url.href)
    if (url.pathname === '/') return Buffer.from(`<title>Source site</title><main>
      <a href="/chosen#top">Chosen page</a><a href="/omitted">Omitted page</a><a href="/redirect">Redirecting page</a>
      <a href="https://127.0.0.1/private">Private page</a><a href="https://outside.example.test/">Outside page</a></main>`)
    if (url.pathname === '/redirect') throw new RequestError(422, 'WEBSITE_SOURCE_UNAVAILABLE', 'The selected address must return HTML directly.')
    assert.equal(url.pathname, '/chosen')
    return Buffer.from(`<title>Chosen page</title><style>main { color: #234567 }</style><main onclick="alert(1)">
      <h1>Authorized source</h1><a href="/omitted">Information</a>
      <script>alert('active script')</script><form>Private form</form><img src="https://outside.example.test/tracker.png"></main>`)
  } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
    rmSync(directory, { force: true, recursive: true })
  })
  const send = (path: string, cookie: string, body?: object | URLSearchParams) => fetch(origin + path, {
    method: body ? 'POST' : 'GET', redirect: 'manual', headers: {
      origin, cookie, ...(body instanceof URLSearchParams ? {} : { 'content-type': 'application/json' }),
    }, body: body instanceof URLSearchParams ? body : body ? JSON.stringify(body) : undefined,
  })
  const registration = await send('/register', '', {
    email: 'capture-editor@example.test', name: 'Capture editor', password: 'Capture fixture passphrase',
  })
  const cookie = registration.headers.getSetCookie()[0]!.split(';')[0]!
  const { canvas } = await (await send('/api/v1/canvas', cookie, { title: 'Capture fixture' })).json()
  const canvasPath = '/api/v1/canvas/' + canvas.id
  const route = canvasPath + '/website-capture'
  const page = canvas.pages[0].id
  const seed = site + '/'
  const chosen = site + '/chosen'
  const base = { page, url: seed }
  assert.equal((await send(route, '', { ...base, operation: 'discover' })).status, 401)
  assert.equal((await send(route, cookie, { ...base, url: 'https://127.0.0.1/', operation: 'discover' })).status, 422)
  assert.equal(downloads.length, 0)
  const discovery = await send(route, cookie, { ...base, operation: 'discover' })
  assert.equal(discovery.status, 200)
  assert.deepEqual((await discovery.json()).links.map((link: { url: string }) => link.url), [seed, chosen, site + '/omitted', site + '/redirect'])
  assert.deepEqual(downloads, [seed])

  const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  png.writeUInt32BE(1280, 16)
  png.writeUInt32BE(720, 20)
  async function renderSnapshot() {
    for (let index = 0; index < 100; index++) {
      const name = readdirSync(directory)[0]
      if (name) {
        const job = join(directory, name)
        try {
          renameSync(join(job, 'request.json'), join(job, 'claimed.json'))
          const html = readFileSync(join(job, 'frame.html'), 'utf8')
          assert.match(html, /Authorized source/)
          assert.match(html, /<span>Information<\/span>/)
          assert.match(html, /Content-Security-Policy/)
          assert.doesNotMatch(html, /active script|onclick|Private form|tracker\.png/)
          writeFileSync(join(job, 'result.png'), png)
          return
        } catch (failure) {
          if ((failure as NodeJS.ErrnoException).code !== 'ENOENT') throw failure
        }
      }
      await delay(20)
    }
    throw new Error('The app did not submit a website render')
  }
  assert.equal((await send(route, cookie, { ...base, operation: 'import', urls: [site + '/not-discovered'] })).status, 422)
  const invalid = send(route, cookie, { ...base, operation: 'import', urls: [chosen, site + '/redirect'] })
  await renderSnapshot()
  const invalidResult = await invalid
  assert.equal(invalidResult.status, 422)
  assert.equal((await invalidResult.json()).error.code, 'WEBSITE_SOURCE_UNAVAILABLE')
  assert.equal(database.prepare('SELECT count(*) AS n FROM frames').get()?.n, 0)

  const inspect = send(route.replace('/api/v1', ''), cookie, new URLSearchParams({ page, url: seed, inspect: chosen }))
  await renderSnapshot()
  const preview = await inspect
  assert.equal(preview.status, 200)
  assert.match(preview.headers.get('content-security-policy') ?? '', /img-src 'self' data:/)
  assert.equal(preview.headers.get('referrer-policy'), 'same-origin')
  assert.match(await preview.text(), /data:image\/png;base64,[A-Za-z0-9+/]+[=]*"/)

  const issued = await send(canvasPath + '/agent-connections', cookie, { action: 'issue', label: 'Site review', scope: 'edit' })
  assert.equal(issued.status, 201)
  const { token } = await issued.json()
  const agentPreview = fetch(origin + '/api/v1/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'inspect_website', arguments: { url: chosen } } }),
  })
  await renderSnapshot()
  const { result: inspected } = await (await agentPreview).json()
  assert.equal(inspected.structuredContent.url, chosen)
  assert.equal(inspected.content[1].mimeType, 'image/png')

  const importing = send(route, cookie, { ...base, operation: 'import', urls: [chosen] })
  await renderSnapshot()
  const imported = await importing
  assert.equal(imported.status, 201)
  const { frames } = await imported.json()
  assert.equal(frames.length, 1)
  assert.equal(frames[0].title, 'Chosen page')
  assert.match(String(database.prepare('SELECT source FROM frames').get()?.source), /Authorized source/)
  assert.equal(downloads.includes(site + '/omitted'), false)
  assert.deepEqual(readdirSync(directory), [])
})

test('asset ingestion sanitizes ticketed vectors and gates URL imports by host and live editor access', async t => {
  for (const address of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '100.64.0.1', '172.16.0.1', '192.168.0.1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAssetAddress(address), false)
  }
  assert.equal(isPublicAssetAddress('1.1.1.1'), true)
  assert.throws(() => readConfig({ ASSET_IMPORT_HOSTS: '*.example.test' }), /exact DNS hostnames/)
  assert.throws(() => readConfig({ ASSET_IMPORT_USE_PROXY: 'true', HTTPS_PROXY: 'file:///tmp/invalid' }), /trusted HTTP/)
  const database = openDatabase(':memory:')
  const config = readConfig({ ASSET_IMPORT_HOSTS: 'assets.example.test' })
  let begin!: () => void
  let release!: () => void
  const started = new Promise<void>(resolve => { begin = resolve })
  const blocked = new Promise<void>(resolve => { release = resolve })
  const urls: string[] = []
  const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  const server = createApp(database, config, { downloadAsset: async url => {
    urls.push(url.href)
    if (url.pathname === '/wait.png') {
      begin()
      await blocked
    }
    return { bytes: png, type: 'image/png' }
  } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  t.after(async () => {
    release()
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })
  const origin = config.origin.origin
  const send = (route: string, cookie = '', body?: FormData | object) => fetch(origin + route, {
    method: body ? 'POST' : 'GET', redirect: 'manual',
    headers: { origin, cookie, ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }) },
    body: body instanceof FormData ? body : body && JSON.stringify(body),
  })
  async function register(email: string) {
    const response = await send('/register', '', { email, name: 'Vector fixture', password: 'Vector fixture passphrase' })
    assert.equal(response.status, 303)
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0]
    assert.ok(cookie)
    return cookie
  }
  const owner = await register('vector-owner@example.test')
  const editor = await register('vector-editor@example.test')
  const { canvas } = await (await send('/api/v1/canvas', owner, { title: 'Vector fixture' })).json()
  const path = '/api/v1/canvas/' + canvas.id
  const media = path + '/media'
  const editors = await send(path + '/access', owner, { action: 'grant', role: 'edit', email: 'vector-editor@example.test' })
  assert.equal(editors.status, 200)
  const { members } = await editors.json()
  const vector = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 30"><rect width="20" height="30" fill="#137ac0"/></svg>'
  const issued = await send(media + '/tickets', owner, { kind: 'image', size: Buffer.byteLength(vector) })
  assert.equal(issued.status, 201)
  const { ticket } = await issued.json()

  function upload(source: string, grant?: string) {
    const form = new FormData()
    form.set('kind', 'image')
    form.set('name', 'Rect fixture')
    form.set('file', new Blob([source], { type: 'image/svg+xml' }), 'rectangle.svg')
    if (grant) form.set('ticket', grant)
    return send(media, owner, form)
  }
  for (const unsafe of [
    '<svg viewBox="0 0 3 3"><script>test</script></svg>',
    '<svg viewBox="0 0 3 3" onload="test"><path d="M0 0L1 1"/></svg>',
    '<svg viewBox="0 0 3 3"><image href="https://example.test/image.png"/></svg>',
    '<svg viewBox="0 0 3 3"><path fill="url(https://example.test/paint)" d="M0 0"/></svg>',
    '<svg viewBox="0 0 3 3"><foreignObject><p>unsafe</p></foreignObject></svg>',
  ]) {
    assert.equal((await upload(unsafe)).status, 422)
  }
  assert.deepEqual((await (await send(media, owner)).json()).media, [])
  const accepted = await upload(vector, ticket)
  assert.equal(accepted.status, 201)
  const { id } = await accepted.json()
  assert.equal((await upload(vector, ticket)).status, 409)
  const download = await send(media + '/' + id, owner)
  assert.equal(download.headers.get('content-type'), 'image/svg+xml')
  assert.match(download.headers.get('content-disposition') ?? '', /\.svg/)
  assert.match(await download.text(), /width="20" height="30"/)
  assert.equal((await send(media + '/' + id)).status, 401)
  const created = await send(path + '/frames', owner, {
    action: 'create', title: 'Image fill', page: canvas.pages[0].id,
  })
  assert.equal(created.status, 201)
  const { frame } = await created.json()
  assert.equal((await send(media, owner, { operation: 'apply', frame: frame.id, revision: 0, image: id })).status, 200)
  const preview = await send(path.replace('/api/v1', '') + '/frames/' + frame.id + '/preview?export=1', owner)
  assert.match(await preview.text(), /data:image\/svg\+xml;base64,/)

  const fromUrl = (url: string, cookie = owner) => send(media, cookie, { operation: 'import-url', name: 'Remote image', url })
  for (const denied of [
    'http://assets.example.test/file.png', 'https://assets.example.test.evil.test/file.png',
    'https://assets.example.test:8443/file.png', 'https://user:pass@assets.example.test/file.png', 'https://127.0.0.1/file.png',
  ]) assert.equal((await fromUrl(denied)).status, 422)
  assert.deepEqual(urls, [])
  const asset = await fromUrl('https://assets.example.test/image.png')
  assert.equal(asset.status, 201)
  assert.deepEqual(urls, ['https://assets.example.test/image.png'])
  const inFlight = fromUrl('https://assets.example.test/wait.png', editor)
  await started
  assert.equal((await send(path + '/access', owner, { action: 'revoke', member: members[0].id })).status, 200)
  release()
  assert.equal((await inFlight).status, 404)
  assert.equal((await (await send(media, owner)).json()).media.length, 2)
})

test('file import places editable SVG and ordered PDF pages and rolls back a failed batch', async t => {
  const spool = mkdtempSync(join(tmpdir(), 'designdesk-import-test-'))
  const config = readConfig({ RENDER_SPOOL: spool })
  const database = openDatabase(':memory:')
  const server = createApp(database, config)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
    rmSync(spool, { force: true, recursive: true })
  })

  const send = (route: string, cookie = '', body?: FormData | object) => fetch(origin + route, {
    method: body ? 'POST' : 'GET', redirect: 'manual',
    headers: { origin, cookie, ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }) },
    body: body instanceof FormData ? body : body && JSON.stringify(body),
  })
  async function register(email: string) {
    const response = await send('/register', '', { email, name: 'File import fixture', password: 'File import fixture passphrase' })
    assert.equal(response.status, 303)
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0]
    assert.ok(cookie)
    return cookie
  }
  const owner = await register('import-owner@example.test')
  const editor = await register('import-editor@example.test')
  const { canvas } = await (await send('/api/v1/canvas', owner, { title: 'Import fixture' })).json()
  const path = '/api/v1/canvas/' + canvas.id
  const destination = canvas.pages[0].id
  const { members } = await (await send(path + '/access', owner, {
    action: 'grant', email: 'import-editor@example.test', role: 'edit',
  })).json()

  function upload(name: string, input: string, options: { pages?: string, cookie?: string, page?: string } = {}) {
    const body = new FormData()
    body.set('file', new Blob([input]), name)
    body.set('page', options.page ?? destination)
    body.set('pages', options.pages ?? '2,1')
    return send(path + '/import', options.cookie ?? owner, body)
  }
  async function job() {
    for (let attempt = 0; attempt < 100; attempt++) {
      const name = readdirSync(spool)[0]
      if (name) {
        const directory = join(spool, name)
        try {
          const request = JSON.parse(readFileSync(join(directory, 'request.json'), 'utf8'))
          assert.deepEqual(request, { format: 'pdf-import', pages: [2, 1] })
          return directory
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }
      await delay(10)
    }
    throw new Error('PDF import did not reach the worker')
  }
  const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  function finish(directory: string, ...images: Buffer[]) {
    const encoded = images.flatMap(image => {
      const length = Buffer.alloc(4)
      length.writeUInt32BE(image.length)
      return [length, image]
    })
    writeFileSync(join(directory, 'new.pdf-import'), Buffer.concat(encoded))
    renameSync(join(directory, 'new.pdf-import'), join(directory, 'result.pdf-import'))
  }
  const counts = () => ['frames', 'canvas_media'].map(table =>
    database.prepare('SELECT count(*) AS count FROM ' + table + ' WHERE canvas_id = ?').get(canvas.id)?.count)
  const svg = '<svg viewBox="0 0 20 30"><rect width="20" height="30" fill="#137ac0"/></svg>'
  assert.equal((await upload('shape.svg', svg, { cookie: '' })).status, 401)
  assert.equal((await upload('shape.svg', svg, { page: 'unavailable' })).status, 404)
  const vector = await upload('shape.svg', svg)
  assert.equal(vector.status, 201)
  const { frames: [shape] } = await vector.json()
  assert.deepEqual([shape.width, shape.height], [20, 30])
  const framePath = '/canvas/' + canvas.id + '/frames/' + shape.id
  assert.match(await (await send(framePath + '/preview', owner)).text(), /<rect[^>]+#137ac0/)
  assert.equal((await send(path + '/frames', owner, { action: 'edit', frame: shape.id, revision: shape.revision,
    source: svg.replace('#137ac0', '#e54321') })).status, 200)
  assert.match(await (await send(framePath + '/preview', owner)).text(), /<rect[^>]+#e54321/)
  assert.equal((await upload('invalid.svg', '<svg viewBox="0 0 2 2"><image href="external.png"/></svg>')).status, 422)
  assert.equal((await upload('bad.pdf', 'not a PDF')).status, 422)
  assert.equal((await upload('book.pdf', '%PDF-1.7', { pages: '1,2,3,4,5' })).status, 422)
  assert.equal((await upload('book.pdf', '%PDF-1.7', { pages: '2,2' })).status, 422)
  assert.deepEqual(counts(), [1, 0])

  const corrupt = upload('book.pdf', '%PDF-1.7 corrupt')
  writeFileSync(join(await job(), 'failed'), Buffer.from([1]))
  assert.equal((await corrupt).status, 422)
  assert.deepEqual(counts(), [1, 0])

  const rollback = upload('book.pdf', '%PDF-1.7')
  const corruptedPng = Buffer.from(png)
  corruptedPng[corruptedPng.length - 1] = corruptedPng.at(-1)! ^ 1
  finish(await job(), png, corruptedPng)
  assert.equal((await rollback).status, 422)
  assert.deepEqual(counts(), [1, 0])

  const revoked = upload('book.pdf', '%PDF-1.7', { cookie: editor })
  const revokedJob = await job()
  assert.equal((await send(path + '/access', owner, { action: 'revoke', member: members[0].id })).status, 200)
  finish(revokedJob, png, png)
  assert.equal((await revoked).status, 404)
  assert.deepEqual(counts(), [1, 0])

  const pdf = upload('book.pdf', '%PDF-1.7')
  finish(await job(), png, png)
  const imported = await pdf
  assert.equal(imported.status, 201)
  const { frames } = await imported.json()
  assert.deepEqual(frames.map((frame: { title: string }) => frame.title), ['book · Page 2', 'book · Page 1'])
  assert.deepEqual(counts(), [3, 1])
  for (const frame of frames) {
    const preview = await send('/canvas/' + canvas.id + '/frames/' + frame.id + '/preview', owner)
    assert.match(await preview.text(), /data:image\/png;base64,/)
  }
  assert.deepEqual(readdirSync(spool), [])
})

test('hosted model accounts isolate encrypted credentials, route explicit usage, and fail safely on withdrawal or revocation', async t => {
  const config = readConfig({ MODEL_KEYRING: JSON.stringify({ active: 'fixture', keys: { fixture: 'a1'.repeat(32) } }) })
  const database = openDatabase(':memory:')
  const firstKey = 'fixture-first-openai-key'
  const nextKey = 'fixture-next-anthropic-key'
  const firstModel = 'gpt-4.1-mini'
  const nextModel = 'claude-sonnet-4-20250514'
  const calls: { provider: string, model: string, key: string }[] = []
  let missing = false
  let catalogStatus = 200
  let pauseCatalog: (() => Promise<void>) | undefined
  let waiting = false
  let abortObserved = false
  let wake!: () => void
  const invoked = new Promise<void>(resolve => { wake = resolve })
  const fetchModelProvider: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    const openai = url.hostname === 'api.openai.com'
    assert.ok(openai || url.hostname === 'api.anthropic.com')
    assert.equal(options?.redirect, 'error')
    const headers = new Headers(options?.headers)
    const key = openai ? headers.get('authorization')?.replace(/^Bearer /, '') : headers.get('x-api-key')
    if (key !== (openai ? firstKey : nextKey)) return new Response(null, { status: 401 })
    if (url.pathname === '/v1/models') {
      const pause = pauseCatalog
      pauseCatalog = undefined
      await pause?.()
      if (openai && catalogStatus !== 200) return new Response(null, { status: catalogStatus })
      return Response.json({ data: missing && openai ? [] : [{ id: openai ? firstModel : nextModel }, { id: 'unsupported-fixture' }] })
    }
    assert.equal(url.pathname, openai ? '/v1/chat/completions' : '/v1/messages')
    const body = JSON.parse(String(options?.body))
    assert.doesNotMatch(JSON.stringify(body), /fixture-first-openai-key|fixture-next-anthropic-key/)
    calls.push({ provider: url.hostname, model: body.model, key })
    if (waiting) {
      wake()
      return new Promise<Response>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          abortObserved = true
          reject(new Error('Cancelled for fixture'))
        }, { once: true })
      })
    }
    const draft = JSON.stringify({ designs: [{ title: 'Provider draft', source: '<main>Scoped draft</main>' }] })
    return Response.json(openai ? { choices: [{ message: { content: draft } }], usage: { prompt_tokens: 31, completion_tokens: 17 } }
      : { content: [{ type: 'text', text: draft }], usage: { input_tokens: 29, output_tokens: 13 } })
  }
  const server = createApp(database, config, { fetchModelProvider })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })
  const send = (route: string, cookie = '', fields?: object) => fetch(origin + route, {
    method: fields ? 'POST' : 'GET', redirect: 'manual',
    headers: { origin, cookie, 'content-type': 'application/json' }, body: fields ? JSON.stringify(fields) : undefined,
  })
  async function account(email: string) {
    const response = await send('/register', '', { email, name: 'Model fixture', password: 'Model account fixture passphrase' })
    assert.equal(response.status, 303)
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0]
    assert.ok(cookie)
    const { canvas } = await (await send('/api/v1/canvas', cookie, { title: 'Model fixture' })).json()
    return { cookie, tasks: '/api/v1/canvas/' + canvas.id + '/design-tasks', page: String(canvas.pages[0].id) }
  }
  const first = await account('model-first@example.test')
  const next = await account('model-next@example.test')
  const path = '/api/v1/model-accounts'
  assert.equal((await send(path)).status, 401)
  const connect = (owner: typeof first, provider: string, key: string) => send(path, owner.cookie, {
    action: 'connect', provider, label: provider + ' fixture', key,
  })
  assert.equal((await connect(first, 'openai', 'invalid-provider-key')).status, 409)
  const connections = [(await (await connect(first, 'openai', firstKey)).json()).id,
    (await (await connect(next, 'anthropic', nextKey)).json()).id]
  assert.ok(connections.every(Boolean))
  const secretRows = database.prepare('SELECT encrypted FROM model_accounts').all()
  assert.equal(secretRows.length, 2)
  for (const row of secretRows) {
    const encrypted = Buffer.from(row.encrypted as Uint8Array)
    assert.ok(encrypted.length > 28)
    assert.ok(!encrypted.includes(firstKey) && !encrypted.includes(nextKey))
  }
  const settings = async (owner: typeof first) => (await send(path, owner.cookie)).json()
  assert.deepEqual((await settings(first)).accounts.map((item: { id: string }) => item.id), [connections[0]])
  assert.doesNotMatch(JSON.stringify(await settings(first)), /fixture-first-openai-key|encrypted|key_id/)
  const setDefault = (owner: typeof first, connection: string, model: string) =>
    send(path, owner.cookie, { action: 'default', connection, model })
  assert.equal((await setDefault(next, connections[0], firstModel)).status, 409)
  for (const [index, owner] of [first, next].entries()) {
    const model = index === 0 ? firstModel : nextModel
    assert.equal((await setDefault(owner, connections[index], model)).status, 200)
    assert.deepEqual((await settings(owner)).default, { connection: connections[index], model })
  }

  const queue = async (owner: typeof first, runner = 'hosted') => {
    const response = await send(owner.tasks, owner.cookie, { action: 'queue', page: owner.page, brief: 'Design a safe fixture', drafts: 1, runner })
    assert.equal(response.status, 201)
    return (await response.json()).id as string
  }
  async function settled(owner: typeof first, id: string) {
    for (let check = 0; check < 120; check++) {
      const { tasks } = await (await send(owner.tasks, owner.cookie)).json()
      const task = tasks.find((record: { id: string }) => record.id === id)
      if (task.state === 'completed' || task.state === 'failed') return task
      await delay(50)
    }
    throw new Error('Hosted task did not settle')
  }
  const a = await queue(first)
  const b = await queue(next)
  assert.equal((await settled(first, a)).state, 'completed')
  assert.equal((await settled(next, b)).state, 'completed')
  assert.deepEqual(calls.slice().sort((a, b) => a.provider.localeCompare(b.provider)), [
    { provider: 'api.anthropic.com', model: nextModel, key: nextKey },
    { provider: 'api.openai.com', model: firstModel, key: firstKey },
  ])
  assert.equal((await settings(first)).usage[0].input_tokens, 31)
  assert.equal((await settings(next)).usage[0].input_tokens, 29)

  const refresh = (owner: typeof first, revision = 0) =>
    send(path, owner.cookie, { action: 'refresh-catalog', connection: connections[0], revision })
  assert.equal((await refresh(next)).status, 409)
  assert.match(await (await send('/account/models', first.cookie)).text(), /Refresh models/)
  catalogStatus = 503
  assert.equal((await refresh(first)).status, 503)
  assert.deepEqual((await settings(first)).accounts[0].models, [firstModel])
  catalogStatus = 401
  const expired = await queue(first)
  assert.match((await settled(first, expired)).failure, /rejected this key/)
  assert.equal(calls.length, 2)
  catalogStatus = 200

  missing = true
  const withdrawn = await queue(first)
  assert.match((await settled(first, withdrawn)).failure, /no longer available/)
  assert.equal(calls.length, 2)
  const refreshed = await refresh(first)
  assert.equal(refreshed.status, 200)
  assert.deepEqual(await refreshed.json(), { id: connections[0], revision: 0 })
  assert.deepEqual((await settings(first)).accounts[0].models, [])
  assert.match(await (await send('/account/models', first.cookie)).text(), /Hosted default gpt-4\.1-mini · Unavailable/)
  assert.equal((await setDefault(first, connections[0], firstModel)).status, 409)
  missing = false
  assert.equal((await refresh(first)).status, 200)
  assert.deepEqual((await settings(first)).accounts[0].models, [firstModel])

  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  pauseCatalog = () => { entered.resolve(); return resume.promise }
  const staleRefresh = refresh(first)
  await Promise.race([entered.promise, delay(3000, undefined, { ref: false }).then(() => { throw new Error('No catalog request') })])
  const reconnected = await send(path, first.cookie, { action: 'connect', provider: 'openai', label: 'OpenAI renewed',
    key: firstKey, connection: connections[0], revision: 0 })
  resume.resolve()
  assert.equal(reconnected.status, 200)
  assert.equal((await staleRefresh).status, 409)
  assert.deepEqual((await settings(first)).accounts[0].models, [firstModel])

  waiting = true
  const revoked = await queue(next)
  await Promise.race([invoked, delay(4000, undefined, { ref: false }).then(() => { throw new Error('No hosted request to cancel') })])
  assert.equal((await send(path, next.cookie, { action: 'disconnect', connection: connections[1], revision: 0 })).status, 200)
  assert.match((await settled(next, revoked)).failure, /available model account/)
  assert.ok(abortObserved)
  assert.equal((await settings(next)).accounts[0].revoked_at > 0, true)
  assert.equal((await settings(next)).usage.length, 1)
  assert.equal((await send(next.tasks, next.cookie, { action: 'retry-local', task: revoked })).status, 200)

  const local = await queue(next, 'local')
  const { tasks } = await (await send(next.tasks, next.cookie)).json()
  assert.equal(tasks.find((task: { id: string }) => task.id === local).state, 'queued')
  const redirected = tasks.find((task: { id: string }) => task.id === revoked)
  assert.equal(redirected.state, 'queued')
  assert.equal(redirected.model_id, null)
})

test('canvas image tools enforce consent, capabilities, replay and quotas and keep descriptions lease-scoped', { timeout: 15_000 }, async t => {
  const key = 'fixture-image-model-key'
  const config = readConfig({ IMAGE_TOOLS_ENABLED: 'true',
    MODEL_KEYRING: JSON.stringify({ active: 'fixture', keys: { fixture: 'f'.repeat(64) } }) })
  const database = openDatabase(':memory:')
  const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  let describes = 0, generations = 0
  let waitForRevocation = false, providerAborted = false
  let entered: (() => void) | undefined
  let release: Promise<void> | undefined
  const fetchModelProvider: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.openai.com')
    assert.equal(options?.redirect, 'error')
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + key)
    if (url.pathname === '/v1/models') return Response.json({ data: [{ id: 'gpt-image-1' }, { id: 'gpt-4.1-mini' }] })
    const body = JSON.parse(String(options?.body))
    if (url.pathname === '/v1/images/generations') {
      generations++
      assert.deepEqual(body, { model: 'gpt-image-1', prompt: 'A soft background', size: '1024x1024',
        n: 1, quality: 'low', output_format: 'png' })
      if (waitForRevocation) {
        entered?.()
        return new Promise<Response>((_resolve, reject) => options?.signal?.addEventListener('abort', () => {
          providerAborted = true
          reject(new Error('Revoked image request'))
        }, { once: true }))
      }
      return Response.json({ data: [{ b64_json: png.toString('base64') }] })
    }
    assert.equal(url.pathname, '/v1/chat/completions')
    assert.equal(body.model, 'gpt-4.1-mini')
    assert.equal(body.messages[0].content[1].image_url.url, 'data:image/png;base64,' + png.toString('base64'))
    describes++
    entered?.()
    await release
    return Response.json({ choices: [{ message: { content: 'A transparent background with a compact layout.' } }] })
  }
  async function listen(settings: typeof config) {
    const server = createApp(database, settings, { fetchModelProvider })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    settings.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
    t.after(async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    })
    const origin = settings.origin.origin
    return { origin, request: (path: string, cookie: string, body?: object) => fetch(origin + path, {
      method: body ? 'POST' : 'GET', redirect: 'manual', headers: { cookie, origin, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }) }
  }
  const { origin, request } = await listen(config)
  async function register(name: string) {
    const response = await request('/register', '', { email: name + '@example.test', name, password: 'Image fixture passphrase' })
    assert.equal(response.status, 303)
    return response.headers.getSetCookie()[0]!.split(';')[0]!
  }
  const owner = await register('image-owner'), outsider = await register('image-outsider')
  const { canvas } = await (await request('/api/v1/canvas', owner, { title: 'Image tools' })).json()
  const base = '/api/v1/canvas/' + canvas.id, route = base + '/image-tools'
  const disabled = await listen({ ...config, imageTools: false })
  try {
    assert.equal((await disabled.request(route, owner, { action: 'search', query: 'navigation' })).status, 503)
    assert.equal((await disabled.request(base + '/media', owner)).status, 200)
    const search = await request(route, owner, { action: 'search', query: 'navigation' })
    assert.deepEqual((await search.json()).icons.map((icon: { id: string }) => icon.id), ['arrow', 'menu'])
    const imported = await request(route, owner, { action: 'import', icon: 'arrow' })
    assert.equal(imported.status, 200)
    assert.ok((await imported.json()).id)
    assert.equal((await request(route, outsider, { action: 'search', query: 'navigation' })).status, 404)
    const connected = await request('/api/v1/model-accounts', owner, { action: 'connect', provider: 'openai', label: 'Photos', key })
    assert.equal(connected.status, 201)
    const connection = (await connected.json()).id
    const generate = { action: 'generate', requestId: randomUUID(), model: 'gpt-image-1', connection,
      consent: true, name: 'Generated background', prompt: 'A soft background', size: '1024x1024' }
    assert.equal((await request(route, owner, { ...generate, consent: false })).status, 422)
    assert.equal((await request(route, owner, { ...generate, model: 'gpt-4.1-mini' })).status, 422)
    assert.equal(generations, 0)
    const generated = await request(route, owner, generate)
    assert.equal(generated.status, 200)
    const { result: { id: asset } } = await generated.json()
    assert.ok(asset)
    assert.equal((await (await request(route, owner, generate)).json()).result.id, asset)
    assert.equal((await request(route, owner, { ...generate, prompt: 'Different request' })).status, 409)
    assert.equal(generations, 1)
    const description = { action: 'describe', requestId: randomUUID(), model: 'gpt-4.1-mini', connection, consent: true, asset }
    assert.equal((await request(route, owner, { ...description, model: 'gpt-image-1' })).status, 422)
    const inFlight = new Promise<void>(resolve => { entered = resolve })
    let resume!: () => void
    release = new Promise(resolve => { resume = resolve })
    const first = request(route, owner, description)
    await inFlight
    assert.equal((await request(route, owner, description)).status, 202)
    assert.equal((await request(route, owner, { ...description, requestId: randomUUID() })).status, 429)
    resume()
    assert.equal((await first).status, 200)
    const summary = 'A transparent background with a compact layout.'
    assert.equal((await (await request(route, owner)).json()).descriptions[asset], summary)
    assert.equal((await (await request(route, owner, { action: 'status', requestId: description.requestId })).json()).result.description, summary)
    for (let attempt = 0; attempt < 6; attempt++) {
      assert.equal((await request(route, owner, { ...description, requestId: randomUUID() })).status, 200)
    }
    assert.equal((await request(route, owner, { ...description, requestId: randomUUID() })).status, 429)
    assert.equal(describes, 7)
    const task = await request(base + '/design-tasks', owner, { action: 'queue', page: canvas.pages[0].id,
      drafts: 1, brief: 'Reference this image', attachments: [asset] })
    assert.equal(task.status, 201)
    const worker = await request(base + '/agent-connections', owner, { action: 'issue', label: 'Image fixture worker', scope: 'edit', allowTasks: true })
    assert.equal(worker.status, 201)
    const token = (await worker.json()).token
    async function tool(name: string, args: object) {
      const response = await fetch(origin + '/api/v1/mcp', { method: 'POST', headers: {
        authorization: 'Bearer ' + token, 'content-type': 'application/json',
      }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
      assert.equal(response.status, 200)
      return (await response.json()).result
    }
    const claim = (await tool('claim_design_task', {})).structuredContent.task
    const metadata = await tool('read_task_attachment', { task: claim.id, lease: claim.lease, asset })
    assert.deepEqual(metadata.structuredContent, { description: summary, untrusted: true })
    assert.equal((await tool('read_task_attachment', { task: claim.id, lease: randomUUID(), asset })).isError, true)
    assert.equal(generations, 1)

    const separate = await request('/api/v1/canvas', owner, { title: 'Revoked image request' })
    const { canvas: revokedCanvas } = await separate.json()
    const revokedRoute = '/api/v1/canvas/' + revokedCanvas.id + '/image-tools'
    const pending = { ...generate, requestId: randomUUID() }
    const called = Promise.withResolvers<void>()
    entered = called.resolve
    waitForRevocation = true
    const underway = request(revokedRoute, owner, pending)
    await Promise.race([called.promise, delay(3000, undefined, { ref: false }).then(() => { throw new Error('No image provider request') })])
    assert.equal((await request('/api/v1/model-accounts', owner, { action: 'disconnect', connection, revision: 0 })).status, 200)
    assert.equal((await underway).status, 409)
    assert.equal(providerAborted, true)
    assert.deepEqual(await (await request(revokedRoute, owner, pending)).json(), { state: 'retryable', result: null })
    assert.equal(database.prepare('SELECT count(*) AS count FROM canvas_media WHERE canvas_id = ?').get(revokedCanvas.id)?.count, 0)
    assert.equal(generations, 2)
  } finally {
    t.after(() => database.close())
  }
})

test('Slack verifies signed routing, queues one job, and avoids retrying an uncertain thread reply', { timeout: 25_000 }, async t => {
  const database = openDatabase(':memory:')
  const team = 'TEXAMPLE', channel = 'CEXAMPLE', actor = 'UREQUESTER', bot = 'UBOTUSER', app = 'AEXAMPLE'
  const secret = 'f'.repeat(32), botToken = 'xoxb-fixture-not-a-real-token'
  const clock = Date.now()
  const thread = '1760000000.000100'
  let origin = '', server: ReturnType<typeof createApp> | undefined
  async function close() {
    const active = server
    if (!active) return
    server = undefined
    active.closeAllConnections()
    await new Promise<void>((resolve, reject) => active.close(error => error ? reject(error) : resolve()))
  }
  async function listen(config: ReturnType<typeof readConfig>, options?: Parameters<typeof createApp>[2]) {
    server = createApp(database, config, options)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    config.origin = new URL(origin)
  }
  t.after(async () => { await close(); database.close() })
  await listen(readConfig({}))
  const send = (path: string, cookie: string, fields?: object) => fetch(origin + path, {
    method: fields ? 'POST' : 'GET', redirect: 'manual', headers: { origin, cookie, 'content-type': 'application/json' },
    body: fields ? JSON.stringify(fields) : undefined,
  })
  async function register(name: string) {
    const response = await send('/register', '', { email: name + '@example.test', name, password: 'Slack fixture passphrase' })
    assert.equal(response.status, 303)
    return response.headers.getSetCookie()[0]!.split(';')[0]!
  }
  const owner = await register('SlackOwner'), stranger = await register('SlackStranger')
  const { canvas } = await (await send('/api/v1/canvas', owner, { title: 'Slack fixture' })).json()
  const page = canvas.pages[0].id, path = '/api/v1/canvas/' + canvas.id
  const intake = await send(path + '/agent-connections', owner, { action: 'issue', label: 'Slack intake', scope: 'edit', allowIntake: true })
  assert.equal(intake.status, 201)
  const { token: intakeKey, id: intakeID } = await intake.json()
  const worker = await send(path + '/agent-connections', owner, { action: 'issue', label: 'Slack worker', scope: 'edit', allowTasks: true })
  const workerToken = (await worker.json()).token
  assert.equal((await send('/api/v1/integrations/slack', owner)).status, 200)
  await close()
  const config = readConfig({
    SLACK_BOT_TOKEN: botToken, SLACK_SIGNING_SECRET: secret, SLACK_TEAM_ID: team, SLACK_APP_ID: app, SLACK_CHANNEL_ID: channel,
    SLACK_REQUESTER_ID: actor, SLACK_BOT_USER_ID: bot, SLACK_INTAKE_KEY: intakeKey, SLACK_PAGE_ID: page,
  })
  const posts: { channel: string, thread_ts?: string, text: string, unfurl_links: boolean, unfurl_media: boolean }[] = []
  let loseHandoffResponse = false
  let beforeSlackIdentity: (() => Promise<void>) | undefined
  await listen(config, { fetchSlack: async (input, options) => {
    assert.equal(options?.redirect, 'error')
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + botToken)
    if (input === 'https://slack.com/api/auth.test') {
      await beforeSlackIdentity?.()
      return Response.json({ ok: true, team_id: team, user_id: bot })
    }
    assert.equal(input, 'https://slack.com/api/chat.postMessage')
    const post = JSON.parse(String(options?.body))
    posts.push(post)
    if (loseHandoffResponse || post.text.startsWith('DesignDesk finished')) throw new Error('Reply accepted, response lost')
    return Response.json({ ok: true, channel, ts: '1760000000.000101' })
  } })
  const event = { type: 'app_mention', user: actor, channel, ts: '1760000000.000103', thread_ts: thread, text: '<@' + bot + '> Design a signup view' }
  const envelope = { type: 'event_callback', api_app_id: app, team_id: team, event_id: 'EvExample1', event }
  function deliver(payload: object, time = Math.floor(clock / 1000), valid = true) {
    const body = JSON.stringify(payload)
    const signature = valid ? createHmac('sha256', secret).update('v0:' + time + ':' + body).digest('hex') : '0'.repeat(64)
    return fetch(origin + '/api/v1/integrations/slack/events', { method: 'POST', body, headers: {
      'x-slack-request-timestamp': String(time), 'x-slack-signature': 'v0=' + signature, 'content-type': 'application/json',
    } })
  }
  assert.deepEqual(await (await deliver({ type: 'url_verification', challenge: 'fixture-challenge' })).json(), { challenge: 'fixture-challenge' })
  assert.equal((await deliver(envelope, undefined, false)).status, 401)
  assert.equal((await deliver(envelope, Math.floor(clock / 1000) - 301)).status, 401)
  for (const ignored of [{ ...envelope, team_id: 'TOTHER' }, { ...envelope, api_app_id: 'AOTHER' },
    { ...envelope, event: { ...event, channel: 'COTHER' } }, { ...envelope, event: { ...event, user: 'UOTHER' } },
    { ...envelope, event: { ...event, bot_id: 'BSELF' } }, { ...envelope, event: { ...event, type: 'message' } }]) {
    assert.deepEqual(await (await deliver(ignored)).json(), { ignored: true })
  }
  const duplicates = await Promise.all([deliver(envelope), deliver(envelope)])
  const receipts = await Promise.all(duplicates.map(response => response.json()))
  assert.deepEqual(receipts.map(reply => reply.duplicate).sort(), [false, true])
  assert.equal(database.prepare('SELECT count(*) AS count FROM design_tasks').get()?.count, 1)
  async function until(check: () => boolean) {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (check()) return
      await delay(50)
    }
    assert.fail('Slack fixture did not reach the expected state')
  }
  const delivery = (kind: string) => database.prepare('SELECT delivery FROM slack_deliveries WHERE kind = ?').get(kind)?.delivery
  await until(() => delivery('queued') === 'sent')
  assert.equal(posts[0]?.thread_ts, thread)
  assert.equal(posts[0]?.channel, channel)
  assert.equal(posts[0]?.unfurl_links, false)
  async function tool(name: string, args: object) {
    const response = await fetch(origin + '/api/v1/mcp', { method: 'POST', headers: {
      authorization: 'Bearer ' + workerToken, 'content-type': 'application/json',
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    const result = (await response.json()).result
    assert.equal(result.isError, false)
    return result.structuredContent
  }
  const { task } = await tool('claim_design_task', {})
  await tool('complete_design_task', { task: task.id, lease: task.lease, designs: [{ title: 'Signup', source: '<p>Welcome</p>' }] })
  await until(() => posts.length === 2 && delivery('finished') === 'unconfirmed')
  assert.equal(posts[1]?.thread_ts, thread)
  assert.ok(posts.every(post => !post.text.includes('Design a signup view')))
  assert.deepEqual((await (await send('/api/v1/integrations/slack', stranger)).json()).deliveries, [])
  assert.equal((await (await send('/api/v1/integrations/slack', owner)).json()).deliveries.length, 2)
  const createdFrame = await send(path + '/frames', owner, { action: 'create', page, title: 'Handoff source', source: '<p>Review</p>' })
  const frame = (await createdFrame.json()).frame.id
  const approval = await send(path + '/approvals', owner, { action: 'approve', frames: [{ frame, revision: 0 }] })
  assert.equal(approval.status, 200)
  const approvedRevision = (await approval.json()).frames[0].revision
  const automation = await send(path + '/automations', owner, { action: 'create', name: 'Slack handoff', trigger: 'approval', preset: 'record', enabled: false })
  assert.equal(automation.status, 201)
  const { id } = await automation.json()
  const { run } = await (await send(path + '/automations', owner, { action: 'run', id })).json()
  await until(() => database.prepare('SELECT state FROM automation_runs WHERE id = ?').get(run)?.state === 'completed')
  assert.equal((await send(path + '/automations', stranger, { action: 'slack-handoff', run })).status, 403)
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await send(path + '/automations', owner, { action: 'slack-handoff', run })).status, 200)
  }
  await until(() => delivery('handoff') === 'sent')
  assert.equal(posts[2]?.thread_ts, undefined)
  assert.ok(posts[2]?.text.includes('/automations'))
  assert.equal(posts.length, 3)
  async function startAutomaticHandoff(name: string) {
    const flow = await send(path + '/automations', owner, { action: 'create', name, trigger: 'approval', preset: 'slack-handoff', enabled: false })
    assert.equal(flow.status, 201)
    const { id } = await flow.json()
    const started = await send(path + '/automations', owner, { action: 'run', id })
    assert.equal(started.status, 200)
    return (await started.json()).run as string
  }
  loseHandoffResponse = true
  const uncertain = await startAutomaticHandoff('Uncertain Slack handoff')
  const runState = (id: string) => database.prepare('SELECT state, message FROM automation_runs WHERE id = ?').get(id)
  await until(() => runState(uncertain)?.state === 'failed')
  assert.match(String(runState(uncertain)?.message), /Slack delivery is unconfirmed/)
  assert.equal(posts.length, 4)

  const checking = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  beforeSlackIdentity = () => { checking.resolve(); return release.promise }
  const stale = await startAutomaticHandoff('Approval revoked before Slack delivery')
  try {
    await checking.promise
    assert.equal((await send(path + '/approvals', owner, { action: 'revoke-approval', frames: [{ frame, revision: approvedRevision }] })).status, 200)
  } finally {
    beforeSlackIdentity = undefined
    release.resolve()
  }
  await until(() => runState(stale)?.state === 'stopped' &&
    database.prepare('SELECT delivery FROM slack_deliveries WHERE run = ?').get(stale)?.delivery === 'canceled')
  assert.equal(posts.length, 4)
  assert.equal((await send(path + '/agent-connections', owner, { action: 'revoke', id: intakeID })).status, 200)
  assert.equal((await deliver({ ...envelope, event_id: 'EvAfterRevoke' })).status, 403)
})

test('Meta creative imports stay in the selected account and support scheduled handoffs', { timeout: 25_000 }, async t => {
  const database = openDatabase(':memory:')
  let server: ReturnType<typeof createApp> | undefined, origin = '', ownerCookie = '', strangerCookie = ''
  const graphAccount = '123456789', token = 'fixture-meta-read-token-value'
  async function close() {
    const active = server
    if (!active) return
    server = undefined
    active.closeAllConnections()
    await new Promise<void>((resolve, reject) => active.close(error => error ? reject(error) : resolve()))
  }
  async function listen(config: ReturnType<typeof readConfig>, options?: Parameters<typeof createApp>[2]) {
    server = createApp(database, config, options)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    config.origin = new URL(origin)
  }
  t.after(async () => { await close(); database.close() })
  await listen(readConfig({}))
  const send = (path: string, body?: object, cookie = ownerCookie) => fetch(origin + path, { method: body ? 'POST' : 'GET',
    redirect: 'manual', headers: { origin, cookie, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  async function register(name: string) {
    const response = await send('/register', { email: name + '@example.test', name, password: 'Meta import fixture passphrase' }, '')
    assert.equal(response.status, 303)
    return response.headers.getSetCookie()[0]!.split(';')[0]!
  }
  ownerCookie = await register('meta-owner')
  strangerCookie = await register('meta-stranger')
  const owner = String(database.prepare("SELECT id FROM accounts WHERE email = 'meta-owner@example.test'").get()?.id)
  const { canvas } = await (await send('/api/v1/canvas', { title: 'Creative import' })).json()
  const { canvas: other } = await (await send('/api/v1/canvas', { title: 'Other workspace' })).json()
  await close()

  const page = canvas.pages[0].id, route = '/api/v1/canvas/' + canvas.id, endpoint = route + '/meta-creatives'
  const automation = route + '/automations'
  const config = readConfig({ META_GRAPH_VERSION: 'v25.0', META_AD_ACCOUNT_ID: 'act_' + graphAccount, META_READ_TOKEN: token,
    META_DESIGNDESK_OWNER_ID: owner, META_DESIGNDESK_CANVAS_ID: canvas.id, META_MEDIA_HOSTS: 'images.example.test' })
  const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  let ads: unknown[] = [], reads = 0, downloads = 0
  const remote = (id: string, values: object) => ({ account_id: graphAccount, creative: { id, ...values } })
  await listen(config, {
    fetchMeta: async (input, options) => {
      reads++
      const url = new URL(String(input))
      assert.equal(url.origin, 'https://graph.facebook.com')
      assert.equal(url.pathname, '/v25.0/act_' + graphAccount + '/ads')
      assert.equal(url.searchParams.get('limit'), '4')
      assert.equal(url.searchParams.has('access_token'), false)
      assert.match(url.searchParams.get('filtering') ?? '', /ad.updated_time/)
      assert.equal(options?.redirect, 'error')
      assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + token)
      return Response.json({ data: ads, paging: { next: 'https://elsewhere.example.test/never' } })
    },
    async downloadAsset(url) {
      downloads++
      assert.equal(url.origin, 'https://images.example.test')
      return { bytes: png, type: 'image/png' }
    },
  })
  assert.equal((await send(endpoint, { page, requestId: randomUUID() }, strangerCookie)).status, 403)
  assert.equal((await send('/api/v1/canvas/' + other.id + '/meta-creatives', { page: other.pages[0].id, requestId: randomUUID() })).status, 403)
  assert.equal((await send(endpoint, { page: other.pages[0].id, requestId: randomUUID() })).status, 422)
  assert.equal(reads, 0)
  const launch = (requestId = randomUUID()) => send(endpoint, { page, requestId, account: 'act_999999999' })
  const empty = await launch()
  assert.equal(empty.status, 200)
  assert.deepEqual((await empty.json()).result, { frames: [], skipped: 0, seen: 0 })

  ads = [{ ...remote('12345601', { image_url: 'https://images.example.test/ad.png' }), account_id: '999999999' }]
  assert.equal((await launch()).status, 502)
  assert.equal(downloads, 0)
  ads = [
    remote('12345602', { name: 'Missing image and copy' }),
    remote('12345603', { name: 'Unapproved host', image_url: 'https://other.example.test/ad.png' }),
    remote('12345604', { name: 'Editable launch', title: '<script>Offer</script>', body: 'Sale & launch',
      image_url: 'https://images.example.test/ad.png', call_to_action_type: 'LEARN_MORE' }),
  ]
  const id = randomUUID()
  const response = await launch(id)
  assert.equal(response.status, 200)
  const receipt = await response.json()
  assert.equal(receipt.result.skipped, 2)
  assert.equal(receipt.result.seen, 3)
  assert.equal(receipt.result.frames.length, 1)
  const frame = database.prepare('SELECT source, media_document FROM frames WHERE id = ?').get(receipt.result.frames[0].id)
  assert.match(String(frame?.source), /&lt;script&gt;Offer&lt;\/script&gt;/)
  assert.match(String(frame?.source), /Sale &amp; launch/)
  assert.match(String(frame?.source), /learn more/)
  assert.ok(JSON.parse(String(frame?.media_document)).image)
  const readCount = reads
  assert.deepEqual(await (await launch(id)).json(), receipt)
  assert.equal(reads, readCount)
  assert.deepEqual((await (await launch()).json()).result, { frames: [], skipped: 3, seen: 3 })
  assert.equal(downloads, 1)
  assert.doesNotMatch(await (await send(endpoint)).text(), new RegExp(token))

  ads = [remote('12345605', { name: 'Scheduled launch', image_url: 'https://images.example.test/scheduled.png' })]
  const scheduled = await send(automation, { action: 'create', name: 'Meta scheduled handoff', trigger: 'schedule', enabled: true,
    preset: 'meta-handoff', page, zone: 'UTC', time: '00:00', frequency: 'daily' })
  assert.equal(scheduled.status, 201)
  const { id: automationID } = await scheduled.json()
  let run
  for (let attempt = 0; attempt < 160; attempt++) {
    run = database.prepare('SELECT state, handoff, message FROM automation_runs WHERE automation = ?').get(automationID)
    if (run?.state === 'completed' || run?.state === 'failed') break
    await delay(50)
  }
  assert.equal(run?.state, 'completed', String(run?.message))
  const handoff = JSON.parse(String(run?.handoff))
  assert.equal(handoff.frames.length, 1)
  assert.equal(database.prepare('SELECT title FROM frames WHERE id = ?').get(handoff.frames[0])?.title, 'Scheduled launch')
  assert.equal(downloads, 2)
})

test('GitHub ticket handoffs check approval and never repeat an unconfirmed write after restart', { timeout: 30_000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'designdesk-tickets-'))
  const path = join(directory, 'fixture.sqlite')
  const config = readConfig({ INTEGRATION_KEY: '2c'.repeat(32) })
  let database = openDatabase(path)
  let server: ReturnType<typeof createApp> | undefined
  let origin = '', cookie = '', posts = 0
  let beforeWrite: (() => Promise<void>) | undefined
  let loseResponse = true
  const payloads: { title: string, body: string }[] = []
  const repository = 'fixture/design-issues'
  const token = 'github_pat_fixture_only_not_a_real_token'
  const repositoryPath = '/repos/' + repository
  const fetchRepository: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.github.com')
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + token)
    assert.equal(options?.redirect, 'error')
    if (url.pathname === repositoryPath) {
      const check = beforeWrite
      beforeWrite = undefined
      await check?.()
      return Response.json({ id: 123, full_name: repository, has_issues: true })
    }
    assert.equal(url.pathname, repositoryPath + '/issues')
    assert.equal(options?.method, 'POST')
    posts++
    payloads.push(JSON.parse(String(options?.body)))
    if (loseResponse) throw new Error('Connection lost after GitHub accepted this issue')
    return Response.json({ number: 2 }, { status: 201 })
  }
  async function start() {
    const app = createApp(database, config, { fetchRepository })
    app.listen(0, '127.0.0.1')
    await once(app, 'listening')
    origin = 'http://127.0.0.1:' + (app.address() as AddressInfo).port
    config.origin = new URL(origin)
    server = app
  }
  async function stop() {
    const app = server
    if (!app) return
    server = undefined
    app.closeAllConnections()
    await new Promise<void>((resolve, reject) => app.close(error => error ? reject(error) : resolve()))
    database.close()
  }
  t.after(async () => { await stop(); rmSync(directory, { recursive: true, force: true }) })
  await start()
  function send(route: string, fields?: object) {
    return fetch(origin + route, { method: fields ? 'POST' : 'GET', redirect: 'manual',
      headers: { origin, cookie, 'content-type': 'application/json' }, body: fields ? JSON.stringify(fields) : undefined })
  }
  const signed = await send('/register', { email: 'tickets@example.test', name: 'Owner', password: 'Ticket fixture passphrase' })
  assert.equal(signed.status, 303)
  cookie = signed.headers.getSetCookie()[0]!.split(';')[0]!
  const makeCanvas = async (title: string) => (await (await send('/api/v1/canvas', { title })).json()).canvas
  const canvas = await makeCanvas('Ticket handoff')
  const other = await makeCanvas('Other canvas')
  const canvasPath = '/api/v1/canvas/' + canvas.id
  const repositoryRoute = canvasPath + '/repository-import'
  const connection = await send(repositoryRoute, { action: 'connect', repository, token })
  assert.equal(connection.status, 200)
  const { id: ticketGrant } = await connection.json()
  const route = canvasPath + '/automations'
  const preset = { action: 'create', trigger: 'manual', name: 'Ticket handoff', preset: 'ticket-handoff', ticketGrant }
  assert.equal((await send('/api/v1/canvas/' + other.id + '/automations', preset)).status, 404)
  assert.equal((await send(route, { ...preset, steps: ['ticket', 'record'] })).status, 422)
  const configured = await send(route, preset)
  assert.equal(configured.status, 201)
  const { id } = await configured.json()
  const run = async (id: string) => send(route, { action: 'run', id })
  const until = async (id: string, expected: string, ticketState?: string) => {
    for (let tries = 0; tries < 100; tries++) {
      const response = await send(route)
      const { workflows } = await response.json()
      const entry = workflows.find((flow: { id: string }) => flow.id === id)?.history[0]
      if (entry?.state === expected && (!ticketState || entry.handoff?.ticket?.state === ticketState)) return entry
      await delay(50)
    }
    throw new Error('Ticket run did not reach ' + expected)
  }
  assert.equal((await run(id)).status, 200)
  const submitted = await until(id, 'running', 'unconfirmed')
  assert.equal(posts, 1)
  await stop()
  database = openDatabase(path)
  await start()
  const failed = await until(id, 'failed')
  assert.equal(failed.id, submitted.id)
  assert.equal(failed.handoff.ticket.state, 'unconfirmed')
  assert.match(failed.message, /may have created this ticket/)
  assert.equal(posts, 1)
  assert.match(payloads[0]!.body, new RegExp(failed.id))
  assert.doesNotMatch(payloads[0]!.body, /github_pat_/)
  const history = await send('/canvas/' + canvas.id + '/automations')
  assert.equal(history.status, 200)
  const historyHtml = await history.text()
  assert.ok(historyHtml.includes('<code>' + failed.id + '</code>'))
  assert.ok(historyHtml.includes('href="https://github.com/' + repository + '/issues"'))
  assert.equal((await run(id)).status, 409)
  assert.equal((await send(route, { action: 'delete', id })).status, 409)
  assert.equal((await until(id, 'failed')).handoff.ticket.state, 'unconfirmed')
  assert.equal(posts, 1)
  assert.equal((await send(route, { action: 'review-ticket', id, run: failed.id })).status, 200)
  loseResponse = false
  assert.equal((await run(id)).status, 200)
  const created = await until(id, 'completed')
  assert.deepEqual(created.handoff.ticket, { state: 'sent', repository, url: 'https://github.com/' + repository + '/issues/2' })
  assert.equal(posts, 2)

  const { frame } = await (await send(canvasPath + '/frames', {
    action: 'create', page: canvas.pages[0].id, title: 'Review', source: '<p>Private design</p>',
  })).json()
  assert.equal((await send(canvasPath + '/approvals', {
    action: 'approve', frames: [{ frame: frame.id, revision: frame.revision }],
  })).status, 200)
  const approval = await send(route, { ...preset, trigger: 'approval' })
  assert.equal(approval.status, 201)
  const { id: approvalFlow } = await approval.json()
  assert.equal((await run(approvalFlow)).status, 200)
  const approvedTicket = await until(approvalFlow, 'completed')
  assert.equal(posts, 3)
  const { revision } = approvedTicket.handoff.approvals[0]
  const preview = `/canvas/${canvas.id}/frames/${frame.id}/preview?revision=${revision}`
  assert.ok(payloads[2]!.body.split('\n').includes('- ' + origin + preview))

  const guest = await fetch(origin + preview + '&measure=1', { redirect: 'manual' })
  assert.equal(guest.status, 303)
  assert.equal(guest.headers.get('location'), '/signin?next=' + encodeURIComponent(preview))
  const signIn = await fetch(origin + '/signin', { method: 'POST', redirect: 'manual', headers: {
    origin, 'content-type': 'application/json',
  }, body: JSON.stringify({ email: 'tickets@example.test', password: 'Ticket fixture passphrase', next: preview }) })
  assert.equal(signIn.status, 303)
  assert.equal(signIn.headers.get('location'), preview)

  const unconfirmedApproval = await send(route, { ...preset, name: 'Revoked approval', trigger: 'approval' })
  assert.equal(unconfirmedApproval.status, 201)
  const { id: revokedFlow } = await unconfirmedApproval.json()
  beforeWrite = async () => {
    assert.equal((await send(canvasPath + '/frames', {
      action: 'edit', frame: frame.id, revision: 1, source: '<p>Superseded</p>',
    })).status, 200)
  }
  assert.equal((await run(revokedFlow)).status, 200)
  await until(revokedFlow, 'stopped')
  assert.equal(posts, 3)
  const saved = await send(preview)
  assert.equal(saved.status, 200)
  assert.match(await saved.text(), /Private design/)
})
