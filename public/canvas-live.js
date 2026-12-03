for (const board of document.querySelectorAll('[data-page-background]')) {
  board.style.backgroundColor = board.dataset.pageBackground
}

const surface = document.querySelector('[data-live-canvas]')
if (surface && typeof EventSource === 'function') {
  const stream = new EventSource(window.location.pathname + '/events')
  const heading = surface.querySelector('h1')
  const title = surface.querySelector('input[name="title"]')
  const role = surface.dataset.liveCanvas
  let roleChanged = false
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
  window.addEventListener('pagehide', () => stream.close())
  window.addEventListener('pageshow', event => {
    if (event.persisted) window.location.reload()
  })
}

for (const stage of document.querySelectorAll('.frame-stage')) {
  const layouts = [...stage.querySelectorAll('[data-frame-position]')].map(element => ({
    element, geometry: element.dataset.framePosition.split(',').map(Number),
  }))
  const left = Math.min(0, ...layouts.map(({ geometry }) => geometry[0]))
  const top = Math.min(0, ...layouts.map(({ geometry }) => geometry[1]))
  const right = Math.max(680, ...layouts.map(({ geometry: [x, , width] }) => x + width))
  const bottom = Math.max(420, ...layouts.map(({ geometry: [, y, , height] }) => y + height))
  stage.style.width = (right - left + 64) + 'px'
  stage.style.height = (bottom - top + 64) + 'px'
  for (const { element, geometry: [x, y, width, height, rotation] } of layouts) {
    element.style.left = (x - left + 24) + 'px'
    element.style.top = (y - top + 24) + 'px'
    element.style.width = width + 'px'
    element.style.setProperty('--frame-height', height + 'px')
    element.style.transform = 'rotate(' + rotation + 'deg)'
  }
}
