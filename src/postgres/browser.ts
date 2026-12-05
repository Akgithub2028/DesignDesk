import { readFileSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { framePreview } from '../frame-preview.js'
import type { Frame } from '../frames.js'
import { send } from '../http.js'

const publicAssets = new URL('../../../public/', import.meta.url)
const files = new Map<string, { type: string, body: string }>(
  ['desk.css', 'desk.js', 'desk-ui.js', 'desk-editor.js'].map(file => ['/assets/' + file, {
    type: file.endsWith('.css') ? 'text/css' : 'text/javascript',
    body: readFileSync(new URL(file, publicAssets), 'utf8'),
  }]),
)

export function browserAsset(response: ServerResponse, path: string) {
  const asset = files.get(path)
  if (!asset) return false
  send(response, 200, asset.type, asset.body)
  return true
}

export function browserShell() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#fafafa"><title>DesignDesk</title>
<link rel="stylesheet" href="/assets/desk.css"><script type="module" src="/assets/desk.js"></script></head>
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
