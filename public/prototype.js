const player = document.querySelector('[data-prototype]')

if (player) {
  const canvas = player.dataset.prototype
  const stage = player.querySelector('[data-prototype-stage]')
  const tools = player.querySelector('[data-prototype-tools]')
  const backButton = tools.querySelector('[data-prototype-back]')
  const jump = tools.querySelector('[data-prototype-jump]')
  const controls = player.querySelector('[data-prototype-controls]')
  const status = player.querySelector('[data-prototype-status]')
  const cursor = new URL(location.href).searchParams.get('page') ?? player.dataset.page
  const endpoint = new URL('/api/v1/canvas/' + canvas + '/prototype', location.origin)
  if (cursor) endpoint.searchParams.set('page', cursor)
  const past = []
  const overlays = []
  let flow, current, timer, stateSignature
  let exhausted = false
  let automaticSteps = 0
  let transition = 'instant'
  let triggered = new Set()

  function frameUrl(screen) {
    return '/canvas/' + canvas + '/frames/' + screen.id + '/preview?revision=' + screen.revision
  }

  function back() {
    if (overlays.length) overlays.pop()
    else if (past.length) current = past.pop()
    triggered = new Set()
    render()
  }

  function navigate(target) {
    if (target === current || !flow.screens.some(screen => screen.id === target)) return
    if (current && past.length < 100) past.push(current)
    current = target
    overlays.length = 0
    triggered = new Set()
    render()
  }

  function activate(hotspot) {
    if (hotspot.broken) return
    if (hotspot.trigger !== 'delay') automaticSteps = 0
    transition = hotspot.transition ?? 'instant'
    switch (hotspot.action) {
      case 'navigate': navigate(hotspot.target); break
      case 'overlay':
        if (overlays.length < 8 && !overlays.some(layer => layer.target === hotspot.target)) overlays.push(hotspot)
        render()
        break
      case 'back': back(); break
      case 'close': if (overlays.length) back(); break
      case 'link': window.open(hotspot.url, '_blank', 'noopener,noreferrer'); break
      case 'scroll': stage.scrollTo({ top: stage.scrollHeight, behavior: 'instant' }); break
    }
  }

  function visibleActions() {
    const active = overlays.at(-1)?.target ?? current
    return flow.hotspots.filter(hotspot => hotspot.frame === active && !hotspot.broken)
  }

  function render() {
    clearTimeout(timer)
    stage.replaceChildren()
    stage.dataset.transition = transition
    transition = 'instant'
    const base = flow.screens.find(screen => screen.id === current)
    if (!base) {
      status.textContent = 'There are no visible frames in this prototype.'
      return
    }
    status.textContent = base.title
    backButton.disabled = overlays.length === 0 && past.length === 0
    jump.value = current
    const stack = [{ target: base.id }, ...overlays]
    for (const [index, entry] of stack.entries()) {
      const screen = flow.screens.find(frame => frame.id === entry.target)
      if (!screen) continue
      const viewport = document.createElement('div')
      viewport.className = index ? 'prototype-overlay' : 'prototype-screen'
      if (index) {
        viewport.setAttribute('role', 'dialog')
        viewport.setAttribute('aria-label', screen.title)
        viewport.addEventListener('click', event => {
          if (entry.dismiss && index === overlays.length && event.target === viewport) back()
        })
      }
      viewport.inert = index !== stack.length - 1
      const iframe = document.createElement('iframe')
      iframe.sandbox = ''
      iframe.src = frameUrl(screen)
      iframe.title = screen.title + ' preview'
      viewport.append(iframe)
      if (index === stack.length - 1) {
        const buttons = document.createElement('div')
        buttons.className = 'prototype-hotspots'
        for (const hotspot of visibleActions().filter(item => item.trigger === 'click')) {
          const button = document.createElement('button')
          button.type = 'button'
          button.textContent = hotspot.label
          button.addEventListener('click', () => activate(hotspot))
          buttons.append(button)
        }
        viewport.append(buttons)
      }
      stage.append(viewport)
    }
    const pending = visibleActions().filter(item => item.trigger === 'delay' && !triggered.has(item.id))
      .sort((first, second) => first.delay - second.delay)[0]
    if (pending && automaticSteps < 20) timer = setTimeout(async () => {
      const source = overlays.at(-1)?.target ?? current
      try {
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000) })
        if (!response.ok || source !== (overlays.at(-1)?.target ?? current)) return
        const latest = await response.json()
        const verified = latest.hotspots.find(item => item.id === pending.id)
        if (!verified || verified.broken || verified.frame !== source || verified.trigger !== 'delay') return
        automaticSteps++
        triggered.add(verified.id)
        activate(verified)
      } catch {
        status.textContent = 'Connection interrupted. Reconnecting…'
      }
    }, pending.delay)
  }

  async function refresh() {
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000) })
      if (response.status === 401 || response.status === 404 || response.status === 403) {
        clearTimeout(timer)
        stage.replaceChildren()
        tools.hidden = true
        controls.hidden = true
        flow = undefined
        exhausted = true
        status.textContent = 'Prototype access ended.'
        return
      }
      if (!response.ok) throw new Error('Could not load prototype')
      const next = await response.json()
      const signature = JSON.stringify(next)
      if (signature !== stateSignature) {
        stateSignature = signature
        flow = next
        const visible = new Set(next.screens.map(screen => screen.id))
        if (!visible.has(current)) current = next.start
        for (let index = past.length - 1; index >= 0; index--) {
          if (!visible.has(past[index])) past.splice(index, 1)
        }
        for (let index = overlays.length - 1; index >= 0; index--) {
          if (!visible.has(overlays[index].target) || !next.hotspots.some(item => item.id === overlays[index].id && !item.broken)) {
            overlays.splice(index)
            break
          }
        }
        jump.replaceChildren(...next.screens.map(screen => new Option(screen.title, screen.id)))
        render()
      }
    } catch {
      status.textContent = 'Connection interrupted. Reconnecting…'
    } finally {
      if (!exhausted) setTimeout(refresh, 1500)
    }
  }

  backButton.addEventListener('click', back)
  jump.addEventListener('change', () => navigate(jump.value))
  controls.addEventListener('click', () => {
    tools.hidden = !tools.hidden
    controls.textContent = tools.hidden ? 'Show controls' : 'Hide controls'
    controls.setAttribute('aria-expanded', String(!tools.hidden))
  })
  document.addEventListener('keydown', event => {
    if (!flow || event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey ||
      event.target.matches?.('input, select, textarea, [contenteditable]')) return
    if (event.key === 'Escape' && overlays.length) back()
    else {
      const hotspot = visibleActions().find(item => item.trigger === 'key' && item.key === event.key.toLowerCase())
      if (hotspot) activate(hotspot)
    }
  })
  void refresh()
}
