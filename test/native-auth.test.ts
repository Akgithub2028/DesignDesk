import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('native sign-in, design access, editor previews and task monitors enforce instance and scope', async t => {
  let clock = Date.now()
  const spool = await mkdtemp(join(tmpdir(), 'designdesk-native-render-'))
  t.after(() => rm(spool, { recursive: true, force: true }))
  async function instance(renderSpool?: string) {
    const database = openDatabase(':memory:')
    const config = readConfig({ RENDER_SPOOL: renderSpool })
    const server = createApp(database, config, { now: () => clock })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      await new Promise<void>(resolve => server.close(() => resolve()))
      database.close()
    })
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    config.origin = new URL(origin)
    return origin
  }
  const origin = await instance(spool)
  const otherOrigin = await instance()
  const post = (base: string, path: string, fields: object, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(fields),
    })
  const cookie = (response: Response) => response.headers.getSetCookie()[0]?.split(';')[0] ?? ''
  const password = 'native fixture password'
  const email = 'person@example.test'
  const credentials = { email, password, name: 'Native fixture' }
  const session = cookie(await post(origin, '/register', credentials, { origin }))
  const otherSession = cookie(await post(otherOrigin, '/register', credentials, { origin: otherOrigin }))
  assert.ok(session)
  assert.ok(otherSession)
  const start = async (scope?: string) => {
    const response = await post(origin, '/api/v1/native/challenges', { scope })
    assert.equal(response.status, 201)
    const challenge = await response.json()
    assert.equal(challenge.verificationUri, origin + '/native/signin')
    assert.equal(challenge.expiresIn, 300)
    assert.equal(challenge.scope, scope ?? 'browse')
    return challenge
  }
  const approve = (code: string, value = password, access?: string) =>
    post(origin, '/native/signin', { code, password: value, access }, { origin, cookie: session })
  const exchange = (proof: string, base = origin) => post(base, '/api/v1/native/exchange', { proof })
  const expired = await start()
  clock += 300_000
  assert.equal((await approve(expired.code)).status, 422)
  assert.equal((await exchange(expired.proof)).status, 422)

  const challenge = await start()
  const unsigned = await fetch(challenge.verificationUri, { redirect: 'manual' })
  assert.equal(unsigned.headers.get('location'), '/signin?next=%2Fnative%2Fsignin')
  assert.equal((await post(otherOrigin, '/native/signin', { code: challenge.code, password },
    { origin: otherOrigin, cookie: otherSession })).status, 422)
  assert.equal((await exchange(challenge.proof, otherOrigin)).status, 422)
  assert.equal((await exchange(challenge.proof)).status, 202)
  assert.equal((await exchange(challenge.proof)).status, 429)
  assert.equal((await approve(challenge.code, 'wrong password')).status, 401)
  assert.equal((await post(origin, '/native/signin', { code: challenge.code, password },
    { origin: otherOrigin, cookie: session })).status, 403)
  assert.equal((await approve(challenge.code)).status, 200)

  clock += 5000
  const exchanged = await exchange(challenge.proof)
  assert.equal(exchanged.status, 200)
  const { token } = await exchanged.json()
  assert.ok(token)
  assert.equal((await exchange(challenge.proof)).status, 422)
  const authorization = 'Bearer ' + token
  const get = (path: string, base = origin) => fetch(base + path, { headers: { authorization } })
  assert.equal((await get('/api/v1/native/session')).status, 200)
  assert.equal((await get('/api/v1/native/canvases')).status, 200)
  assert.equal((await get('/api/v1/native/session', otherOrigin)).status, 401)
  assert.equal((await get('/api/v1/session')).status, 401)
  assert.equal((await post(origin, '/api/v1/canvas', { title: 'Denied native edit' }, { authorization })).status, 403)

  const owner = cookie(await post(origin, '/register', {
    name: 'Canvas owner', email: 'owner@example.test', password,
  }, { origin }))
  const ownerPost = (path: string, fields: object) => post(origin, path, fields, { origin, cookie: owner })
  const created = await ownerPost('/api/v1/canvas', { title: 'Private editor canvas' })
  assert.equal(created.status, 201)
  const { canvas } = await created.json()
  const canvasPath = '/api/v1/canvas/' + canvas.id
  const frameResponse = await ownerPost(canvasPath + '/frames', {
    action: 'create', page: canvas.pages[0].id, title: 'Preview', source: '<main>Editor fixture</main><script>blocked()</script>',
  })
  assert.equal(frameResponse.status, 201)
  const { frame } = await frameResponse.json()
  const deepLink = '/api/v1/native/canvases/' + canvas.id + '?frame=' + frame.id
  const requestGrant = () => post(origin, '/api/v1/native/editor-grants', { canvas: canvas.id, frame: frame.id }, { authorization })
  const issueGrant = async () => {
    const response = await requestGrant()
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const { grant, expiresIn } = await response.json()
    assert.match(grant, /^[a-f0-9]{64}$/)
    assert.equal(expiresIn, 60)
    return grant as string
  }
  const redeem = (grant: string, base = origin, headers = {}) =>
    post(base, '/api/v1/native/editor-exchange', { grant }, headers)

  assert.equal((await fetch(origin + deepLink)).status, 401)
  assert.equal((await get(deepLink)).status, 404)
  assert.equal((await requestGrant()).status, 404)
  assert.equal((await ownerPost(canvasPath + '/access', { action: 'grant', email, role: 'view' })).status, 200)
  const destination = await get(deepLink)
  assert.equal(destination.status, 200)
  assert.equal((await destination.json()).destination, origin + '/canvas/' + canvas.id + '?frame=' + frame.id)
  assert.equal((await get(deepLink, otherOrigin)).status, 401)

  const firstGrant = await issueGrant()
  assert.equal((await redeem(firstGrant, otherOrigin)).status, 422)
  assert.equal((await redeem(firstGrant, origin, { origin: otherOrigin })).status, 403)
  const claims = await Promise.all([redeem(firstGrant), redeem(firstGrant)])
  assert.deepEqual(claims.map(response => response.status).sort(), [200, 422])
  const preview = await claims.find(response => response.ok)!.json()
  assert.equal(preview.frame, frame.id)
  assert.equal(preview.revision, frame.revision)
  assert.match(preview.document, /Editor fixture/)
  assert.match(preview.document, /Content-Security-Policy/)
  assert.doesNotMatch(preview.document, /blocked\(\)/)

  const expiredGrant = await issueGrant()
  clock += 60_000
  assert.equal((await redeem(expiredGrant)).status, 422)
  const configHome = await mkdtemp(join(tmpdir(), 'designdesk-editor-cli-'))
  t.after(() => rm(configHome, { recursive: true, force: true }))
  const sessions = join(configHome, 'designdesk', 'sessions')
  await mkdir(sessions, { recursive: true, mode: 0o700 })
  const sessionName = createHash('sha256').update(origin).digest('hex') + '.json'
  await writeFile(join(sessions, sessionName), JSON.stringify({ token, expiresAt: clock + 60_000 }), { mode: 0o600 })
  const cliFile = fileURLToPath(new URL('../src/cli.js', import.meta.url))
  const cli = (...args: string[]) => promisify(execFile)(process.execPath, [cliFile, ...args], {
    env: { DESIGNDESK_URL: origin, XDG_CONFIG_HOME: configHome },
  })
  const originalLink = origin + '/canvas/' + canvas.id + '?frame=' + frame.id
  const desktop = JSON.parse((await cli('session')).stdout)
  assert.deepEqual(desktop, { origin, account: { id: (await (await get('/api/v1/native/session')).json()).account.id, name: 'Native fixture' } })
  const opened = await cli('resolve-link', '--url', originalLink, '--account', desktop.account.id)
  assert.deepEqual(JSON.parse(opened.stdout), { destination: originalLink })
  await assert.rejects(cli('resolve-link', '--url', originalLink, '--account', randomUUID()), { code: 3 })
  await assert.rejects(cli('logout', '--account', randomUUID()), { code: 3 })
  await assert.rejects(cli('resolve-link', '--url', originalLink.replace(origin, otherOrigin)), { code: 2 })
  const previewFile = join(configHome, 'preview.html')
  const exported = await cli('editor-preview', '--canvas', canvas.id, '--frame', frame.id, '--file', previewFile)
  assert.deepEqual(JSON.parse(exported.stdout), { canvas: canvas.id, frame: frame.id, revision: frame.revision, file: previewFile })
  assert.match(await readFile(previewFile, 'utf8'), /Editor fixture/)
  await assert.rejects(cli('editor-preview', '--canvas', canvas.id, '--frame', frame.id, '--file', previewFile), { code: 2 })

  const changedFrameGrant = await issueGrant()
  assert.equal((await ownerPost(canvasPath + '/frames', {
    action: 'edit', frame: frame.id, revision: frame.revision, source: '<main>Changed</main>',
  })).status, 200)
  assert.equal((await redeem(changedFrameGrant)).status, 409)
  assert.equal((await redeem(changedFrameGrant)).status, 422)
  const revokedGrant = await issueGrant()
  const { account } = await (await get('/api/v1/native/session')).json()
  assert.equal((await ownerPost(canvasPath + '/access', { action: 'revoke', member: account.id })).status, 200)
  assert.equal((await get(deepLink)).status, 404)
  assert.equal((await redeem(revokedGrant)).status, 404)
  assert.equal((await ownerPost(canvasPath + '/access', { action: 'grant', email, role: 'edit' })).status, 200)
  const disconnectGrant = await issueGrant()

  const nativePath = '/api/v1/native/canvases/' + canvas.id
  assert.equal((await get(nativePath + '/pages')).status, 403)
  assert.equal((await post(origin, '/api/v1/native/challenges', { scope: '*' })).status, 422)
  const nativeDesignChallenge = await start('edit')
  assert.equal((await approve(nativeDesignChallenge.code, password, 'read')).status, 422)
  assert.equal((await approve(nativeDesignChallenge.code, password, 'edit')).status, 200)
  const editSession = await exchange(nativeDesignChallenge.proof)
  assert.equal(editSession.status, 200)
  const editGrant = await editSession.json()
  assert.equal(editGrant.scope, 'edit')
  const editorHeaders = { authorization: 'Bearer ' + editGrant.token }
  const libraryPath = '/api/v1/native/canvases'
  const newCanvas = { action: 'create', title: 'Native 私有 canvas' }
  assert.equal((await post(origin, libraryPath, newCanvas, { authorization })).status, 403)
  assert.equal((await post(origin, libraryPath, newCanvas, { cookie: session, origin })).status, 401)
  assert.equal((await post(origin, libraryPath, newCanvas, { ...editorHeaders, origin: otherOrigin })).status, 403)
  assert.equal((await post(otherOrigin, libraryPath, newCanvas, editorHeaders)).status, 401)
  const own = await post(origin, libraryPath, newCanvas, editorHeaders)
  assert.equal(own.status, 201)
  const { canvas: privateCanvas } = await own.json()
  assert.equal(privateCanvas.workspace_id, null)
  assert.equal(privateCanvas.pages.length, 1)
  const ownPath = libraryPath + '/' + privateCanvas.id
  const ownTitle = { action: 'rename', title: 'Renamed 私有 canvas' }
  assert.equal((await post(origin, ownPath, ownTitle, editorHeaders)).status, 200)
  const copied = await post(origin, ownPath, { action: 'duplicate' }, editorHeaders)
  assert.equal(copied.status, 201)
  const { canvas: duplicate } = await copied.json()
  assert.notEqual(duplicate.id, privateCanvas.id)
  assert.notEqual(duplicate.pages[0].id, privateCanvas.pages[0].id)
  const list = (query: string) => fetch(origin + libraryPath + query, { headers: editorHeaders })
  const owned = await (await list('?ownership=owned&q=canvas')).json()
  assert.deepEqual(new Set(owned.canvases.map((item: { id: string }) => item.id)), new Set([privateCanvas.id, duplicate.id]))
  const shared = await (await list('?ownership=shared')).json()
  assert.deepEqual(shared.canvases.map((item: { id: string }) => item.id), [canvas.id])
  const readDesign = (path: string, base = origin) => fetch(base + nativePath + path, { headers: editorHeaders })
  const mutate = (path: string, fields: object) => post(origin, nativePath + path, fields, editorHeaders)
  assert.equal((await readDesign('/pages', otherOrigin)).status, 401)
  const pages = await (await readDesign('/pages')).json()
  assert.equal(pages.pages[0].id, canvas.pages[0].id)
  const frameSave = { action: 'create', page: pages.pages[0].id, title: 'Native frame', source: '<main>初稿</main>', requestId: randomUUID() }
  assert.equal((await post(origin, nativePath + '/frames', frameSave, { ...editorHeaders, origin: otherOrigin })).status, 403)
  const nativeFrame = await mutate('/frames', frameSave)
  assert.equal(nativeFrame.status, 201)
  const { frame: draft } = await nativeFrame.json()
  assert.equal((await (await mutate('/frames', frameSave)).json()).frame.id, draft.id)
  assert.equal((await (await readDesign('/frames')).json()).frames.length, 2)
  assert.equal((await mutate('/frames', { action: 'edit', frame: draft.id, revision: draft.revision, x: 25 })).status, 200)
  assert.equal((await mutate('/frames', { action: 'edit', frame: draft.id, revision: draft.revision, x: 51 })).status, 409)
  assert.equal((await (await readDesign('/frames/' + draft.id)).json()).frame.x, 25)
  assert.equal((await mutate('/frames', { action: 'undo', frame: draft.id, revision: draft.revision + 1 })).status, 200)
  assert.equal((await (await readDesign('/frames/' + draft.id)).json()).frame.x, draft.x)
  assert.equal((await mutate('/comments', { body: '検討してください', page: pages.pages[0].id, frame: draft.id })).status, 201)
  assert.match(JSON.stringify(await (await readDesign('/comments')).json()), /検討してください/)
  assert.equal((await ownerPost(canvasPath + '/access', { action: 'grant', email, role: 'comment' })).status, 200)
  assert.equal((await post(origin, nativePath, ownTitle, editorHeaders)).status, 403)
  assert.equal((await mutate('/frames', { action: 'edit', frame: draft.id, revision: draft.revision + 2, x: 75 })).status, 403)
  assert.equal((await mutate('/comments', { body: 'Comment role retained' })).status, 201)
  const queue = { action: 'queue', page: canvas.pages[0].id, brief: 'Private monitoring fixture', drafts: 1, requestId: randomUUID() }
  assert.equal((await mutate('/tasks', queue)).status, 403)
  assert.equal((await ownerPost(canvasPath + '/access', { action: 'grant', email, role: 'edit' })).status, 200)
  assert.equal((await mutate('/tasks', { ...queue, requestId: undefined })).status, 422)
  const createdTask = await mutate('/tasks', queue)
  assert.equal(createdTask.status, 201)
  const { id: task } = await createdTask.json()
  const retriedTask = await mutate('/tasks', queue)
  assert.equal(retriedTask.status, 200)
  assert.deepEqual(await retriedTask.json(), { id: task, state: 'queued', repeated: true })
  assert.equal((await mutate('/tasks', { ...queue, brief: 'Different brief' })).status, 409)
  assert.deepEqual(await (await post(origin, '/api/v1/native/read-only', {}, editorHeaders)).json(), { scope: 'read' })
  assert.equal((await post(origin, libraryPath, newCanvas, editorHeaders)).status, 403)
  assert.equal((await post(origin, ownPath, ownTitle, editorHeaders)).status, 403)
  assert.equal((await post(origin, ownPath, { action: 'duplicate' }, editorHeaders)).status, 403)
  assert.equal((await mutate('/frames', { action: 'edit', frame: draft.id, revision: draft.revision + 2, x: 75 })).status, 403)
  assert.equal((await mutate('/comments', { body: 'Denied while read-only' })).status, 403)
  assert.equal((await readDesign('/frames/' + draft.id)).status, 200)
  assert.equal((await mutate('/tasks', { ...queue, requestId: randomUUID() })).status, 403)

  const pngRoute = '/frames/' + draft.id + '/png?revision=' + draft.revision
  assert.equal((await get(nativePath + pngRoute)).status, 403)
  assert.equal((await readDesign(pngRoute, otherOrigin)).status, 401)
  const oversized = await ownerPost(canvasPath + '/frames', { ...frameSave, action: 'create',
    requestId: randomUUID(), width: 2049, height: 2 })
  assert.equal(oversized.status, 201)
  const { frame: largeFrame } = await oversized.json()
  const rejectedExport = await readDesign('/frames/' + largeFrame.id + '/png')
  assert.equal(rejectedExport.status, 422)
  assert.equal((await rejectedExport.json()).error.code, 'RENDER_DIMENSIONS')

  const resize = await ownerPost(canvasPath + '/frames', { action: 'edit', frame: draft.id, revision: draft.revision + 2, width: 2, height: 2 })
  assert.equal(resize.status, 200)
  const { frame: smallFrame } = await resize.json()
  const exportRoute = '/frames/' + draft.id + '/png?revision=' + smallFrame.revision
  assert.equal((await ownerPost(canvasPath + '/frames', { action: 'edit', frame: draft.id,
    revision: smallFrame.revision, source: '<main>Later design</main>' })).status, 200)
  async function renderJob() {
    for (let attempt = 0; attempt < 100; attempt++) {
      const [name] = await readdir(spool)
      if (name) {
        const directory = join(spool, name)
        try {
          await rename(join(directory, 'request.json'), join(directory, 'claimed.json'))
          return directory
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }
      await delay(20)
    }
    assert.fail('The native export did not enqueue a render job.')
  }
  const png = await readFile(new URL('../../test/fixtures/transparent.png', import.meta.url))
  const pending = readDesign(exportRoute)
  const job = await renderJob()
  assert.deepEqual(JSON.parse(await readFile(join(job, 'claimed.json'), 'utf8')), { format: 'png', width: 2, height: 2 })
  const snapshot = await readFile(join(job, 'frame.html'), 'utf8')
  assert.match(snapshot, /初稿/)
  assert.doesNotMatch(snapshot, /Later design/)
  await writeFile(join(job, 'result.png'), png)
  const downloaded = await pending
  assert.equal(downloaded.status, 200)
  assert.equal(downloaded.headers.get('content-type'), 'image/png')
  assert.equal(downloaded.headers.get('x-designdesk-frame-revision'), String(smallFrame.revision))
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), png)

  const taskPath = canvasPath + '/design-tasks'
  const userPost = (path: string, fields: object) => post(origin, path, fields, { origin, cookie: session })
  const listed = '/api/v1/native/canvases/' + canvas.id + '/tasks/'
  const monitor = listed + task + '/monitor'
  const watch = (action: string, route = monitor) => post(origin, route, { action }, { authorization })
  assert.equal((await get(monitor)).status, 404)
  assert.equal((await fetch(origin + monitor)).status, 401)
  assert.equal((await get(monitor, otherOrigin)).status, 401)
  const foreignTask = await ownerPost(taskPath, queue)
  assert.equal(foreignTask.status, 201)
  const { id: foreign } = await foreignTask.json()
  assert.deepEqual((await (await readDesign('/tasks')).json()).tasks.map((item: { id: string }) => item.id), [task])
  assert.equal((await watch('start', listed + foreign + '/monitor')).status, 404)
  const starts = await Promise.all([watch('start'), watch('start')])
  assert.deepEqual(starts.map(reply => reply.status), [200, 200])
  const summary = await (await get(monitor)).json()
  assert.deepEqual(summary, { task, state: 'queued', active: true, updatedAt: clock })
  assert.equal((await userPost(taskPath, { action: 'stop', task })).status, 200)
  assert.equal((await userPost(taskPath, { action: 'retry', task })).status, 200)
  assert.deepEqual(await (await get(monitor)).json(), { task, state: 'stopped', active: false, updatedAt: clock })
  assert.equal((await get(monitor)).status, 404)
  assert.equal((await watch('start')).status, 200)
  assert.deepEqual(await (await watch('stop')).json(), { active: false })
  assert.equal((await get(monitor)).status, 404)

  assert.equal((await watch('start')).status, 200)
  const revokedExport = readDesign(exportRoute)
  const revokedJob = await renderJob()
  assert.equal((await ownerPost(canvasPath + '/access', { action: 'revoke', member: account.id })).status, 200)
  await writeFile(join(revokedJob, 'result.png'), png)
  assert.equal((await revokedExport).status, 404)
  assert.equal((await get(monitor)).status, 404)
  assert.equal((await readDesign('/frames/' + draft.id)).status, 404)
  assert.equal((await ownerPost(canvasPath + '/access', { action: 'grant', email, role: 'edit' })).status, 200)
  assert.equal((await get(monitor)).status, 404)
  assert.equal((await watch('start')).status, 200)
  assert.equal((await post(origin, '/api/v1/native/logout', {}, { authorization })).status, 200)
  assert.equal((await get('/api/v1/native/session')).status, 401)
  assert.equal((await redeem(disconnectGrant)).status, 422)
  assert.equal((await get(monitor)).status, 401)

  const signedOutExport = readDesign(exportRoute)
  const signedOutJob = await renderJob()
  assert.equal((await post(origin, '/api/v1/native/logout', {}, editorHeaders)).status, 200)
  await writeFile(join(signedOutJob, 'result.png'), png)
  assert.equal((await signedOutExport).status, 401)
})
