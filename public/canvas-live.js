for (const board of document.querySelectorAll('[data-page-background]')) {
  board.style.backgroundColor = board.dataset.pageBackground
}

const surface = document.querySelector('[data-live-canvas]')
if (surface && typeof EventSource === 'function') {
  const endpoint = new URL(window.location.pathname + '/events', location.origin)
  if (surface.dataset.livePage) endpoint.searchParams.set('page', surface.dataset.livePage)
  let stream
  const heading = surface.querySelector('h1')
  const title = surface.querySelector('input[name="title"]')
  const status = surface.querySelector('[data-live-status]')
  const presenceControls = surface.querySelector('[data-presence-controls]')
  const follow = presenceControls?.querySelector('[data-follow-editor]')
  const board = surface.querySelector('.frame-board')
  const stage = board?.querySelector('.frame-stage')
  const followKey = 'designdesk-follow:' + location.pathname
  const role = surface.dataset.liveCanvas
  let roleChanged = false
  let designChanged = false
  let reloading = false
  let presence = []
  let following = sessionStorage.getItem(followKey) ?? ''
  let cursor = { x: 0, y: 0 }

  function followViewport() {
    const editor = presence.find(item => item.id === following)
    if (!editor || !board || reloading || designChanged) return
    if (editor.page !== surface.dataset.livePage) {
      if (surface.dataset.savingDesign || surface.matches(':focus-within') &&
        document.activeElement?.matches('form input, form textarea')) {
        statusMessage('The editor you are following moved to another page. Finish your current edit to follow.')
        return
      }
      const next = new URL(location.pathname, location.origin)
      next.searchParams.set('page', editor.page)
      location.assign(next)
      reloading = true
    } else {
      board.closest('[data-viewport]').dispatchEvent(new CustomEvent('follow-viewport', { detail: editor }))
    }
  }

  follow?.addEventListener('change', () => {
    following = follow.value
    if (following) sessionStorage.setItem(followKey, following)
    else sessionStorage.removeItem(followKey)
    followViewport()
  })

  function renderPresence(values) {
    if (!follow || !stage) return
    presence = values
    presenceControls.hidden = !values.length && !following
    for (const option of [...follow.options]) {
      if (option.value && !values.some(item => item.id === option.value)) option.remove()
    }
    for (const item of values) {
      const option = [...follow.options].find(entry => entry.value === item.id)
      if (option) option.text = item.name
      else follow.add(new Option(item.name, item.id))
    }
    follow.value = following
    if (follow.selectedIndex < 0) follow.selectedIndex = 0
    stage.querySelectorAll('.remote-cursor').forEach(marker => marker.remove())
    for (const item of values.filter(editor => editor.page === surface.dataset.livePage)) {
      const marker = document.createElement('span')
      marker.className = 'remote-cursor'
      marker.textContent = item.name
      marker.style.left = (Number(stage.dataset.originX) + item.x) + 'px'
      marker.style.top = (Number(stage.dataset.originY) + item.y) + 'px'
      stage.append(marker)
    }
    followViewport()
  }

  if (stage && board && ['edit', 'owner'].includes(role)) {
    board.addEventListener('pointermove', event => {
      const box = stage.getBoundingClientRect()
      const scale = Number(stage.style.zoom) || 1
      cursor = { x: (event.clientX - box.left) / scale - Number(stage.dataset.originX),
        y: (event.clientY - box.top) / scale - Number(stage.dataset.originY) }
    })
    const publish = () => {
      if (!surface.isConnected || roleChanged || reloading || following || document.hidden ||
          !surface.dataset.livePage || stream.readyState !== EventSource.OPEN) return
      void fetch('/api/v1' + location.pathname + '/presence', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...cursor, page: surface.dataset.livePage, zoom: Number(stage.style.zoom) || 1,
          scrollLeft: Math.max(0, board.scrollLeft), scrollTop: Math.max(0, board.scrollTop) }),
      }).catch(() => {})
    }
    const timer = setInterval(publish, 1500)
    window.addEventListener('pagehide', () => clearInterval(timer), { once: true })
  }

  function statusMessage(message, reload = false) {
    if (!status) return
    status.hidden = !message
    status.textContent = message
    if (reload) {
      const link = document.createElement('a')
      link.href = location.href
      link.textContent = 'Reload canvas'
      status.append(' ', link)
    }
  }

  function refreshDesign() {
    if (!designChanged || roleChanged || reloading) return
    const drafts = [...surface.querySelectorAll('form input, form textarea, form select')].some(field => {
      if (field.matches('[type="hidden"], [type="checkbox"], [type="radio"], [data-layer-search]')) return false
      if (field instanceof HTMLSelectElement) {
        return [...field.options].some(option => option.selected !== option.defaultSelected) &&
          !(field.selectedIndex === 0 && [...field.options].every(option => !option.defaultSelected))
      }
      return field.value !== field.defaultValue
    })
    if (drafts || surface.dataset.savingDesign) {
      statusMessage('A newer revision is available.', true)
      return
    }
    reloading = true
    location.reload()
  }

  function connect() {
    const stream = new EventSource(endpoint)
    stream.addEventListener('open', () => {
      if (!designChanged) statusMessage('')
    })
    stream.addEventListener('error', () => statusMessage('Connection interrupted. Reconnecting…'))
    stream.addEventListener('canvas', event => {
      const snapshot = JSON.parse(event.data)
      if (heading) heading.textContent = snapshot.title
      if (snapshot.role !== role && !roleChanged) {
        roleChanged = true
        surface.querySelectorAll('form').forEach(form => form.remove())
        const notice = document.createElement('p')
        notice.setAttribute('role', 'status')
        notice.textContent = 'Your canvas permissions changed. '
        const reload = document.createElement('a')
        reload.href = window.location.pathname + window.location.search
        reload.textContent = 'Reload canvas'
        notice.append(reload)
        surface.prepend(notice)
      }
      if (title && title.value === title.defaultValue) title.value = snapshot.title
      if (title) title.defaultValue = snapshot.title
      if (snapshot.revision && snapshot.revision !== surface.dataset.designRevision) {
        designChanged = true
        refreshDesign()
      }
      if (snapshot.presence && !roleChanged) renderPresence(snapshot.presence)
    })
    stream.addEventListener('continue', event => {
      stream.close()
      window.location.assign(JSON.parse(event.data).location)
    })
    stream.addEventListener('revoked', () => {
      stream.close()
      document.title = 'Canvas unavailable · DesignDesk'
      document.querySelectorAll('.workspace aside').forEach(sidebar => sidebar.remove())
      surface.removeAttribute('aria-label')
      surface.replaceChildren()
      const notice = document.createElement('h1')
      notice.textContent = 'Canvas access ended'
      surface.append(notice)
    })
    return stream
  }

  stream = connect()
  window.addEventListener('offline', () => {
    stream.close()
    statusMessage('Connection interrupted. Reconnecting…')
  })
  window.addEventListener('online', () => {
    if (stream.readyState === EventSource.CLOSED) stream = connect()
  })
  window.addEventListener('pagehide', () => stream.close())
  window.addEventListener('pageshow', event => {
    if (event.persisted) window.location.reload()
  })
}
