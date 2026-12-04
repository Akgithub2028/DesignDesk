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

type RenderRequest = { format: 'png', width: number, height: number } | { format: 'pdf' } |
  { format: 'pdf-import', pages: number[] }

function unavailable(code: string, message: string) {
  return new RequestError(503, code, message)
}

async function readResult(file: string, request: RenderRequest) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size < 45 || info.size > outputLimit) throw unavailable('RENDER_FAILED', 'The renderer returned an invalid file.')
    const output = await handle.readFile()
    if (request.format === 'pdf-import') return output
    if (request.format === 'pdf') {
      if (output.toString('ascii', 0, 5) !== '%PDF-' || !output.subarray(-16).toString('ascii').trimEnd().endsWith('%%EOF')) {
        throw unavailable('RENDER_FAILED', 'The renderer returned an invalid PDF.')
      }
    } else if (!output.subarray(0, 8).equals(signature) || output.toString('ascii', 12, 16) !== 'IHDR' ||
        output.readUInt32BE(16) !== request.width || output.readUInt32BE(20) !== request.height) {
      throw unavailable('RENDER_FAILED', 'The renderer returned unexpected image dimensions.')
    }
    return output
  } finally {
    await handle.close()
  }
}

function dimensions(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > maxDimension || height > maxDimension) {
    throw new RequestError(422, 'RENDER_DIMENSIONS', 'Export supports whole-pixel frame dimensions up to 2048 × 2048.')
  }
}

export function pdfDocument(frames: Iterable<{ html: string, width: number, height: number }>) {
  const rules = ['body{margin:0;print-color-adjust:exact;-webkit-print-color-adjust:exact}', 'iframe{display:block;border:0;width:100%;height:100%}']
  const pages: string[] = []
  let length = 0
  for (const { html, width, height } of frames) {
    dimensions(width, height)
    const label = 'design' + pages.length
    rules.push(`@page ${label}{size:${width}px ${height}px;margin:0}.${label}{page:${label};width:${width}px;height:${height}px;overflow:hidden}`)
    const escaped = html.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    length += Buffer.byteLength(escaped)
    if (length > inputLimit) throw new RequestError(413, 'RENDER_SIZE', 'The selected frames are too large to export together.')
    pages.push(`<section class="${label}"><iframe sandbox srcdoc="${escaped}"></iframe></section>`)
  }
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src 'unsafe-inline'; frame-src about:; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
    <style>${rules.join('')}</style>${pages.join('')}`
}

export function createRenderer(spool: string | undefined, shutdown?: AbortSignal) {
  let active = false
  async function render(input: string | Buffer, request: RenderRequest, cancellation: AbortSignal) {
    const importing = request.format === 'pdf-import'
    if (!spool) throw unavailable('RENDER_UNAVAILABLE', importing ? 'PDF import needs a configured renderer.'
      : 'This export needs a configured renderer. HTML export is available.')
    if (Buffer.byteLength(input) > inputLimit) throw new RequestError(413, 'RENDER_SIZE', 'The source is too large to render.')
    if (active) throw unavailable('RENDER_BUSY', 'The renderer is busy. Try again shortly.')
    const signal = AbortSignal.any([cancellation, AbortSignal.timeout(12_000), ...(shutdown ? [shutdown] : [])])
    const job = join(spool, randomUUID())
    active = true
    let created = false
    try {
      await mkdir(job, { mode: 0o700 })
      created = true
      await writeFile(join(job, importing ? 'source.pdf' : 'frame.html'), input, { flag: 'wx', mode: 0o600 })
      await writeFile(join(job, 'new.json'), JSON.stringify(request), { flag: 'wx', mode: 0o600 })
      await rename(join(job, 'new.json'), join(job, 'request.json'))
      while (!signal.aborted) {
        try {
          return await readResult(join(job, 'result.' + request.format), request)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        try {
          const failure = await open(join(job, 'failed'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
          let invalidPdf = false
          try {
            const status = Buffer.alloc(1)
            if (importing && (await failure.stat()).isFile()) {
              invalidPdf = (await failure.read(status)).bytesRead === 1 && status[0] === 1
            }
          } finally {
            await failure.close()
          }
          if (invalidPdf) throw new RequestError(422, 'INVALID_PDF', 'Choose a readable, unencrypted PDF and select pages within the document.')
          throw unavailable('RENDER_FAILED', importing ? 'The renderer could not import this PDF. Try a simpler document.'
            : 'The renderer could not finish this export. Try again or export HTML.')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        await delay(100, undefined, { signal })
      }
      throw unavailable('RENDER_TIMEOUT', 'The renderer timed out. Try a smaller selection.')
    } catch (error) {
      if (error instanceof RequestError) throw error
      if (signal.aborted) throw unavailable('RENDER_TIMEOUT', 'The renderer timed out. Try a smaller selection.')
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
  }
  return {
    enabled: Boolean(spool),
    png(html: string, width: number, height: number, cancellation: AbortSignal) {
      dimensions(width, height)
      return render(html, { format: 'png', width, height }, cancellation)
    },
    pdf(html: string, cancellation: AbortSignal) {
      return render(html, { format: 'pdf' }, cancellation)
    },
    async importPdf(bytes: Buffer, pages: number[], cancellation: AbortSignal) {
      const output = await render(bytes, { format: 'pdf-import', pages }, cancellation)
      let offset = 0
      const invalid = () => unavailable('RENDER_FAILED', 'The renderer returned an invalid PDF import.')
      const images = pages.map(() => {
        if (offset + 4 > output.length) throw invalid()
        const size = output.readUInt32BE(offset)
        offset += 4
        if (size < 45 || size > 5 * 1024 * 1024 || offset + size > output.length) throw invalid()
        const image = output.subarray(offset, offset + size)
        offset += size
        if (!image.subarray(0, 8).equals(signature) || image.toString('ascii', 12, 16) !== 'IHDR') throw invalid()
        const width = image.readUInt32BE(16), height = image.readUInt32BE(20)
        if (!width || !height || width > 1536 || height > 1536) throw invalid()
        return { bytes: image, width, height }
      })
      if (offset !== output.length) throw invalid()
      return images
    },
  }
}
