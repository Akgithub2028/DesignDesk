import { readFileSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { framePreview } from '../frame-preview.js'
import type { Frame } from '../frames.js'
import { send } from '../http.js'

const publicAssets = new URL('../../../public/', import.meta.url)
const fileTypes = new Map([['css', 'text/css'], ['js', 'text/javascript'], ['woff2', 'font/woff2'], ['txt', 'text/plain']])
const files = new Map(
  ['desk.css', 'home.css', 'preview.css', 'desk.js', 'desk-ui.js', 'desk-editor.js',
    'fonts/hanken-grotesk-latin.woff2', 'fonts/inter-latin.woff2', 'fonts/Hanken-Grotesk-OFL.txt', 'fonts/Inter-OFL.txt']
    .map(file => ['/assets/' + file, {
      type: fileTypes.get(file.split('.').at(-1)!)!,
      body: readFileSync(new URL(file, publicAssets)),
    }]),
)

export function browserAsset(response: ServerResponse, path: string) {
  if (path === '/favicon.svg' || path === '/favicon.ico') {
    send(response, 200, 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#151515"/><path d="M12 8h4a8 8 0 0 1 0 16h-4V8Zm3 3v10h1a5 5 0 1 0 0-10h-1Z" fill="#fff"/></svg>')
    return true
  }
  const asset = files.get(path)
  if (!asset) return false
  send(response, 200, asset.type, asset.body)
  return true
}

export function browserShell() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#fafafa"><title>DesignDesk</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/desk.css"><script type="module" src="/assets/desk.js"></script></head>
<body class="desk"><a class="skip-link" href="#desk-main">Skip to content</a>
<div id="desk-app"><main id="desk-main" class="loading" aria-busy="true">Opening DesignDesk…</main></div>
<div id="desk-status" class="toast" role="status" hidden></div>
<dialog id="desk-dialog" class="dialog" aria-labelledby="dialog-title"></dialog>
<noscript>Enable JavaScript to use the DesignDesk workspace.</noscript></body></html>`
}

export function sendBrowserFrame(response: ServerResponse, frame: Frame, download: boolean) {
  if (download) response.setHeader('content-disposition', 'attachment; filename="designdesk-frame.html"')
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'private, no-store',
    'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  })
  response.end(framePreview(frame.source, frame.fill, frame.layer_document, undefined, undefined, download))
}
