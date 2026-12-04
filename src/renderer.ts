import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { RequestError } from './http.js'

const maxDimension = 2048
const inputLimit = 8 * 1024 * 1024
const outputLimit = 18 * 1024 * 1024
const signature = Buffer.from('89504e470d0a1a0a', 'hex')

function unavailable(code: string, message: string) {
  return new RequestError(503, code, message)
}

async function readPng(file: string, width: number, height: number) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size < 45 || info.size > outputLimit) throw unavailable('RENDER_FAILED', 'The renderer returned an invalid image.')
    const image = await handle.readFile()
    if (!image.subarray(0, 8).equals(signature) || image.toString('ascii', 12, 16) !== 'IHDR' ||
        image.readUInt32BE(16) !== width || image.readUInt32BE(20) !== height) {
      throw unavailable('RENDER_FAILED', 'The renderer returned unexpected image dimensions.')
    }
    return image
  } finally {
    await handle.close()
  }
}

export function createRenderer(spool: string | undefined, shutdown?: AbortSignal) {
  let active = false
  return {
    enabled: Boolean(spool),
    async png(html: string, width: number, height: number, cancellation: AbortSignal) {
      if (!spool) throw unavailable('RENDER_UNAVAILABLE', 'PNG export needs a configured renderer. HTML export is available.')
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
          width > maxDimension || height > maxDimension) {
        throw new RequestError(422, 'RENDER_DIMENSIONS', 'PNG export supports whole-pixel dimensions up to 2048 × 2048.')
      }
      if (Buffer.byteLength(html) > inputLimit) throw new RequestError(413, 'RENDER_SIZE', 'This frame is too large to render as PNG.')
      if (active) throw unavailable('RENDER_BUSY', 'The renderer is busy. Try exporting again shortly.')
      const signal = AbortSignal.any([cancellation, AbortSignal.timeout(12_000), ...(shutdown ? [shutdown] : [])])
      const job = join(spool, randomUUID())
      active = true
      let created = false
      try {
        await mkdir(job, { mode: 0o700 })
        created = true
        await writeFile(join(job, 'frame.html'), html, { flag: 'wx', mode: 0o600 })
        await writeFile(join(job, 'new.json'), JSON.stringify({ width, height }), { flag: 'wx', mode: 0o600 })
        await rename(join(job, 'new.json'), join(job, 'request.json'))
        while (!signal.aborted) {
          try {
            return await readPng(join(job, 'result.png'), width, height)
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          }
          try {
            const failure = await open(join(job, 'failed'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
            await failure.close()
            throw unavailable('RENDER_FAILED', 'The renderer could not finish this frame. Try again or export HTML.')
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          }
          await delay(100, undefined, { signal })
        }
        throw unavailable('RENDER_TIMEOUT', 'The renderer timed out. Try again or export HTML.')
      } catch (error) {
        if (error instanceof RequestError) throw error
        if (signal.aborted) throw unavailable('RENDER_TIMEOUT', 'The renderer timed out. Try again or export HTML.')
        throw unavailable('RENDER_UNAVAILABLE', 'The render workspace is unavailable. Check the renderer configuration.')
      } finally {
        try {
          if (created) await rm(job, { recursive: true, force: true })
        } catch {
          console.error(JSON.stringify({ event: 'render_cleanup_failed' }))
        } finally {
          active = false
        }
      }
    },
  }
}
