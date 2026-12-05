import { randomUUID } from 'node:crypto'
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
const maxImportBytes = 5 * 1024 * 1024

class InvalidPdf extends Error {}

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

async function rasterizePdf(job, work, pages) {
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > 4 || new Set(pages).size !== pages.length ||
      pages.some(page => !Number.isSafeInteger(page) || page < 1 || page > 100)) throw new InvalidPdf()
  const file = join(work, 'source.pdf')
  const bytes = await readInput(join(job, 'source.pdf'), maxImportBytes)
  if (bytes.toString('ascii', 0, 5) !== '%PDF-') throw new InvalidPdf()
  await writeFile(file, bytes)
  const deadline = performance.now() + 8_000
  const environment = { PATH: '/usr/bin:/bin', HOME: work, LANG: 'C' }
  const execute = async (program, args) => {
    const remaining = Math.floor(deadline - performance.now())
    if (remaining < 1) throw new Error('PDF rendering timed out')
    try {
      return await run(program, args, { timeout: remaining, killSignal: 'SIGKILL',
        maxBuffer: 128 * 1024, cwd: work, env: environment })
    } catch (error) {
      if (error.code === 1 && !error.killed) throw new InvalidPdf()
      throw error
    }
  }
  const { stdout, stderr } = await execute('/usr/bin/pdfinfo', [file])
  const total = Number(/^Pages:\s+(\d+)$/m.exec(stdout)?.[1])
  if (stderr || !/^Encrypted:\s+no$/m.test(stdout) || !Number.isSafeInteger(total) ||
      total > 100 || pages.some(page => page > total)) throw new InvalidPdf()
  const images = []
  let size = 0
  for (const number of pages) {
    const page = String(number)
    const output = join(work, 'page-' + page)
    const result = await execute('/usr/bin/pdftocairo', [
      '-png', '-transp', '-cropbox', '-scale-to', '1536', '-f', page, '-l', page, '-singlefile', file, output,
    ])
    if (result.stderr) throw new InvalidPdf()
    const image = await readInput(output + '.png', maxImportBytes)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(image.length)
    size += length.length + image.length
    if (size > maxImageBytes) throw new Error('PDF import exceeds output limit')
    images.push(length, image)
    await rm(output + '.png')
  }
  return Buffer.concat(images, size)
}

async function publish(job, format, result) {
  await writeFile(join(job, 'new.' + format), result, { flag: 'wx', mode: 0o600 })
  await rename(join(job, 'new.' + format), join(job, 'result.' + format))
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
    const { format = 'png', width, height, pages } = JSON.parse(await readInput(claimed, 256))
    if (format === 'pdf-import') {
      work = await mkdtemp(join(tmpdir(), 'pdf-import-'))
      await publish(job, format, await rasterizePdf(job, work, pages))
      return
    }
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
    await publish(job, format, result)
  } catch (error) {
    // The client may already have disconnected and removed its job.
    await writeFile(join(job, 'failed'), error instanceof InvalidPdf ? Buffer.from([1]) : '', {
      flag: 'wx', mode: 0o600,
    }).catch(() => undefined)
  } finally {
    if (work) await rm(work, { recursive: true, force: true })
  }
}

let heartbeatAt = 0
async function heartbeat() {
  if (Date.now() < heartbeatAt + 5_000) return
  const draft = join(spool, '.renderer-heartbeat-' + randomUUID())
  try {
    await writeFile(draft, '', { flag: 'wx', mode: 0o600 })
    await rename(draft, join(spool, '.renderer-heartbeat'))
    heartbeatAt = Date.now()
  } finally {
    await rm(draft, { force: true })
  }
}

for (;;) {
  const entries = await readdir(spool, { withFileTypes: true })
  await heartbeat()
  for (const entry of entries) {
    if (entry.isDirectory() && idPattern.test(entry.name)) await render(join(spool, entry.name))
  }
  await delay(125)
}
