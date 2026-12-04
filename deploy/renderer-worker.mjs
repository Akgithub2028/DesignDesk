import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { mkdtemp, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const spool = '/jobs'
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const maxImageBytes = 18 * 1024 * 1024

async function readInput(path, limit) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > limit) throw new Error('Invalid job file')
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

async function render(job) {
  const request = join(job, 'request.json')
  const claimed = join(job, 'claimed.json')
  try {
    await rename(request, claimed)
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  let work
  try {
    const { format = 'png', width, height } = JSON.parse(await readInput(claimed, 256))
    if (format !== 'png' && format !== 'pdf') throw new Error('Invalid render format')
    if (format === 'png' && (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
        width < 1 || height < 1 || width > 2048 || height > 2048)) {
      throw new Error('Invalid frame dimensions')
    }
    work = await mkdtemp(join(tmpdir(), 'render-'))
    const page = join(work, 'frame.html')
    const output = join(work, 'output.' + format)
    const outputArgs = format === 'png' ? ['--screenshot=' + output, '--window-size=' + width + ',' + height, '--default-background-color=00000000']
      : ['--print-to-pdf=' + output, '--no-pdf-header-footer']
    await writeFile(page, await readInput(join(job, 'frame.html'), 8 * 1024 * 1024))
    await run('/usr/bin/chromium', [
      '--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--hide-scrollbars',
      '--no-first-run', '--disable-gpu', '--force-device-scale-factor=1', '--virtual-time-budget=1500',
      '--user-data-dir=' + join(work, 'profile'), ...outputArgs,
      pathToFileURL(page).href,
    ], { timeout: 8000, killSignal: 'SIGKILL', maxBuffer: 128 * 1024, cwd: work, env: {
      PATH: '/usr/bin:/bin', HOME: work, XDG_CONFIG_HOME: work, LANG: 'C.UTF-8',
    } })
    const result = await readInput(output, maxImageBytes)
    await writeFile(join(job, 'new.' + format), result, { flag: 'wx', mode: 0o600 })
    await rename(join(job, 'new.' + format), join(job, 'result.' + format))
  } catch {
    // The client may already have disconnected and removed its job.
    await writeFile(join(job, 'failed'), '', { flag: 'wx', mode: 0o600 }).catch(() => undefined)
  } finally {
    if (work) await rm(work, { recursive: true, force: true })
  }
}

for (;;) {
  for (const entry of await readdir(spool, { withFileTypes: true })) {
    if (entry.isDirectory() && idPattern.test(entry.name)) await render(join(spool, entry.name))
  }
  await delay(125)
}
