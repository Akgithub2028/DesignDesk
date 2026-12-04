function supportedTab(tab) {
  if (!tab?.id || !tab.url || !/^https?:\/\//.test(tab.url)) {
    throw new Error('Open an ordinary HTTP or HTTPS page and click the extension there.')
  }
  return tab
}

// Chromium executes this function inside the explicitly authorized tab.
function visibleDocument() {
  const width = Math.min(window.innerWidth, 1600)
  const height = Math.min(window.innerHeight, 1600)
  const documentFragment = document.createElement('main')
  const tags = new Set(['article', 'aside', 'b', 'blockquote', 'br', 'caption', 'code', 'dd', 'div', 'dl', 'dt',
    'em', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'kbd', 'label', 'li', 'main', 'mark',
    'nav', 'ol', 'p', 'pre', 'section', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul'])
  const ignored = new Set(['script', 'style', 'form', 'input', 'textarea', 'select', 'option', 'iframe', 'object',
    'noscript', 'template', 'embed', 'img', 'picture', 'canvas', 'svg', 'video', 'audio'])
  const intersects = rect => rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 &&
    rect.left < width && rect.top < height
  let visited = 0
  function copy(node, target, depth) {
    if (++visited > 2000 || depth > 25) return
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.data.trim()) return
      const range = document.createRange()
      range.selectNodeContents(node)
      if (intersects(range.getBoundingClientRect())) target.append(document.createTextNode(node.data.slice(0, 1024)))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE || ignored.has(node.localName) || node.isContentEditable || node.hidden) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return
    if (style.display !== 'contents' && !intersects(node.getBoundingClientRect())) return
    const element = document.createElement(tags.has(node.localName) ? node.localName : 'span')
    for (const property of ['color', 'background-color', 'font-size', 'font-weight', 'text-align', 'white-space']) {
      element.style.setProperty(property, style.getPropertyValue(property))
    }
    for (const child of node.childNodes) {
      copy(child, element, depth + 1)
      if (visited > 2000) break
    }
    target.append(element)
  }
  if (!document.body || !width || !height) return null
  for (const node of document.body.childNodes) {
    copy(node, documentFragment, 0)
    if (visited > 2000) break
  }
  const text = documentFragment.textContent.trim().replace(/\s+/gu, ' ')
  if (!text || visited > 2000) return null
  return {
    url: location.href, title: (document.title || location.pathname).replace(/[\p{Cc}]/gu, ' ').trim().slice(0, 120),
    route: location.pathname, source: documentFragment.outerHTML, width, height, excerpt: text.slice(0, 1500),
  }
}

async function active(browser) {
  return supportedTab((await browser.tabs.query({ active: true, currentWindow: true }))[0])
}

export async function readCapture(browser) {
  const tab = await active(browser)
  const [entry] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: visibleDocument })
  const capture = entry?.result
  if (!capture || capture.url !== tab.url) throw new Error('The tab changed or did not contain a supported visible document.')
  if (new TextEncoder().encode(capture.source).length > 24 * 1024) throw new Error('The visible page exceeds the 24 KiB capture limit.')
  if (capture.route.length > 256 || capture.route.startsWith('//')) throw new Error('This page has an unsupported route path.')
  return { tabId: tab.id, ...capture }
}

export function captureOrigin(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('Enter the DesignDesk instance origin.')
  }
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use a bare HTTPS DesignDesk origin or a local HTTP origin.')
  }
  return url
}

export async function submitCapture(browser, staged, origin, token, transmit = fetch) {
  if (!staged) throw new Error('Read the current tab before sending a capture.')
  if (!/^dd_capture_[a-f0-9]{64}$/.test(token)) throw new Error('Enter a current DesignDesk capture key.')
  const destination = captureOrigin(origin)
  const allowed = await browser.permissions.request({ origins: [`${destination.protocol}//${destination.hostname}/*`] })
  if (!allowed) throw new Error('Destination access was denied. No capture was sent.')
  const tab = await active(browser)
  if (tab.id !== staged.tabId || tab.url !== staged.url) throw new Error('The active tab changed. Read it again before sending.')
  const [permission] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href })
  if (permission?.result !== staged.url) throw new Error('Tab access expired. Read the current tab again.')
  const { route, title, source, width, height } = staged
  const reply = await transmit(new URL('/api/v1/capture-sync', destination), {
    method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ screens: [{ route, title, source, width, height }] }),
  })
  const result = await reply.json()
  if (!reply.ok) throw new Error(result.error?.message || 'DesignDesk rejected the capture.')
  const saved = result.screens?.[0]
  const id = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value)
  if (!saved || !id(result.canvas) || !id(result.page)) throw new Error('DesignDesk returned an invalid capture response.')
  const link = new URL('/canvas/' + result.canvas, destination)
  link.searchParams.set('page', result.page)
  if (id(saved.frame)) link.searchParams.set('frame', saved.frame)
  return { link: link.href, status: saved.status, reason: saved.reason }
}
