for (const stage of document.querySelectorAll('.frame-stage')) {
  const layouts = [...stage.querySelectorAll('[data-frame-position]')].map(element => ({
    element, geometry: element.dataset.framePosition.split(',').map(Number),
  }))
  const guides = [...stage.querySelectorAll('[data-guide]')].map(element => {
    const [axis, position] = element.dataset.guide.split(',')
    return { element, axis, position: Number(position) }
  })
  const horizontal = guides.filter(guide => guide.axis === 'x').map(guide => guide.position)
  const vertical = guides.filter(guide => guide.axis === 'y').map(guide => guide.position)
  const left = Math.min(0, ...horizontal, ...layouts.map(({ geometry }) => geometry[0]))
  const top = Math.min(0, ...vertical, ...layouts.map(({ geometry }) => geometry[1]))
  const right = Math.max(680, ...horizontal, ...layouts.map(({ geometry: [x, , width] }) => x + width))
  const bottom = Math.max(420, ...vertical, ...layouts.map(({ geometry: [, y, , height] }) => y + height))
  for (const { element, axis, position } of guides) {
    if (axis === 'x') element.style.left = (position - left + 24) + 'px'
    else element.style.top = (position - top + 24) + 'px'
  }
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

for (const viewport of document.querySelectorAll('[data-viewport]')) {
  const board = viewport.querySelector('.frame-board')
  const stage = viewport.querySelector('.frame-stage')
  const readout = viewport.querySelector('[data-zoom-level]')
  const panButton = viewport.querySelector('[data-pan]')
  const pointers = new Map()
  let scale = 1
  let panning = false
  let start

  function zoom(requested, anchorX = board.clientWidth / 2, anchorY = board.clientHeight / 2) {
    const next = Math.min(4, Math.max(.25, requested))
    const x = (board.scrollLeft + anchorX) / scale
    const y = (board.scrollTop + anchorY) / scale
    scale = next
    stage.style.zoom = String(scale)
    board.scrollLeft = x * scale - anchorX
    board.scrollTop = y * scale - anchorY
    readout.textContent = Math.round(scale * 100) + '%'
  }

  function fit(frame) {
    const width = frame?.offsetWidth ?? stage.offsetWidth
    const height = frame?.offsetHeight ?? stage.offsetHeight
    zoom(Math.min(board.clientWidth / (width + 32), board.clientHeight / (height + 32)))
    board.scrollLeft = frame ? (frame.offsetLeft + width / 2) * scale - board.clientWidth / 2 : 0
    board.scrollTop = frame ? (frame.offsetTop + height / 2) * scale - board.clientHeight / 2 : 0
  }

  for (const control of viewport.querySelectorAll('[data-zoom]')) {
    control.addEventListener('click', () => {
      switch (control.dataset.zoom) {
        case 'in': zoom(scale * 1.25); break
        case 'out': zoom(scale / 1.25); break
        case 'reset': zoom(1); break
        case 'fit': fit(); break
        case 'selection': fit(stage.querySelector('.selected-frame')); break
      }
    })
  }
  panButton.addEventListener('click', () => {
    panning = !panning
    panButton.setAttribute('aria-pressed', String(panning))
    board.classList.toggle('is-panning', panning)
    board.focus({ preventScroll: true })
  })

  board.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    const rect = board.getBoundingClientRect()
    zoom(scale * Math.exp(-event.deltaY / 240), event.clientX - rect.left, event.clientY - rect.top)
  }, { passive: false })

  function cancelGesture() {
    if (!start) return
    zoom(start.scale, 0, 0)
    board.scrollTo(start.x, start.y)
    for (const id of pointers.keys()) {
      if (board.hasPointerCapture(id)) board.releasePointerCapture(id)
    }
    pointers.clear()
    start = undefined
  }

  board.addEventListener('keydown', event => {
    if (event.target !== board) return
    const distance = event.shiftKey ? 160 : 48
    switch (event.key) {
      case '+':
      case '=': zoom(scale * 1.25); break
      case '-': zoom(scale / 1.25); break
      case '0': fit(); break
      case 'ArrowLeft': board.scrollLeft -= distance; break
      case 'ArrowRight': board.scrollLeft += distance; break
      case 'ArrowUp': board.scrollTop -= distance; break
      case 'ArrowDown': board.scrollTop += distance; break
      case 'Escape': cancelGesture(); break
      default: return
    }
    event.preventDefault()
  })

  board.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2 || (!panning && event.pointerType !== 'touch')) return
    if (!panning && event.target.closest('a')) return
    if (!pointers.size) start = { scale, x: board.scrollLeft, y: board.scrollTop }
    event.preventDefault()
    board.focus({ preventScroll: true })
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    board.setPointerCapture(event.pointerId)
  })

  board.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId)
    if (!previous) return
    const next = { x: event.clientX, y: event.clientY }
    if (pointers.size === 2) {
      const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)[1]
      const before = Math.hypot(previous.x - other.x, previous.y - other.y)
      const after = Math.hypot(next.x - other.x, next.y - other.y)
      const rect = board.getBoundingClientRect()
      if (before >= 1) zoom(scale * after / before, (previous.x + other.x) / 2 - rect.left, (previous.y + other.y) / 2 - rect.top)
      board.scrollLeft += (previous.x - next.x) / 2
      board.scrollTop += (previous.y - next.y) / 2
    } else {
      board.scrollLeft += previous.x - next.x
      board.scrollTop += previous.y - next.y
    }
    pointers.set(event.pointerId, next)
  })
  function releasePointer(event) {
    pointers.delete(event.pointerId)
    if (!panning && event.target.closest('a')) return
    if (!pointers.size) start = undefined
  }
  board.addEventListener('pointerup', releasePointer)
  board.addEventListener('lostpointercapture', releasePointer)
  board.addEventListener('pointercancel', cancelGesture)
}
