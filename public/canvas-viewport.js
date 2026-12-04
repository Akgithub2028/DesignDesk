for (const stage of document.querySelectorAll('.frame-stage')) {
  const layouts = [...stage.querySelectorAll('[data-frame-position]')].map(element => ({
    element, geometry: element.dataset.framePosition.split(',').map(Number),
  }))
  const pins = [...stage.querySelectorAll('[data-comment-pin]')].map(element => ({
    element, position: element.dataset.commentPin.split(',').map(Number),
  }))
  const guides = [...stage.querySelectorAll('[data-guide]')].map(element => {
    const [axis, position] = element.dataset.guide.split(',')
    return { element, axis, position: Number(position) }
  })
  const horizontal = guides.filter(guide => guide.axis === 'x').map(guide => guide.position)
  const vertical = guides.filter(guide => guide.axis === 'y').map(guide => guide.position)
  const [pageLeft, pageTop, pageRight, pageBottom] = stage.dataset.layerBounds.split(',').map(Number)
  const left = Math.min(pageLeft, ...pins.map(pin => pin.position[0]), ...horizontal, ...layouts.map(({ geometry }) => geometry[0]))
  const top = Math.min(pageTop, ...pins.map(pin => pin.position[1]), ...vertical, ...layouts.map(({ geometry }) => geometry[1]))
  const right = Math.max(680, pageRight, ...pins.map(pin => pin.position[0]), ...horizontal, ...layouts.map(({ geometry: [x, , width] }) => x + width))
  const bottom = Math.max(420, pageBottom, ...pins.map(pin => pin.position[1]), ...vertical, ...layouts.map(({ geometry: [, y, , height] }) => y + height))
  for (const { element, position: [x, y] } of pins) {
    element.style.left = (x - left + 24) + 'px'
    element.style.top = (y - top + 24) + 'px'
  }
  for (const { element, axis, position } of guides) {
    if (axis === 'x') element.style.left = (position - left + 24) + 'px'
    else element.style.top = (position - top + 24) + 'px'
  }
  stage.querySelector('.page-layer-artwork > g')?.setAttribute('transform', `translate(${24 - left} ${24 - top})`)
  stage.dataset.originX = String(24 - left)
  stage.dataset.originY = String(24 - top)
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

function drawRuler(surface, axis, length, scale, zero) {
  if (length < 1) return
  const horizontal = axis === 'x'
  const width = horizontal ? length : surface.clientWidth
  const height = horizontal ? surface.clientHeight : length
  const resolution = Math.min(2, window.devicePixelRatio)
  const bitmapWidth = Math.round(width * resolution)
  const bitmapHeight = Math.round(height * resolution)
  if (surface.width !== bitmapWidth || surface.height !== bitmapHeight) {
    surface.width = bitmapWidth
    surface.height = bitmapHeight
  }

  const context = surface.getContext('2d')
  if (!context) return
  context.setTransform(resolution, 0, 0, resolution, 0, 0)
  context.clearRect(0, 0, width, height)
  context.strokeStyle = '#8a8579'
  context.fillStyle = '#4b463e'
  context.font = '10px system-ui'
  context.textBaseline = 'middle'
  context.textAlign = horizontal ? 'left' : 'right'

  // Choose a 1/2/5 decade step with enough screen space for labels.
  const ideal = 64 / scale
  const power = 10 ** Math.floor(Math.log10(ideal))
  const major = ([1, 2, 5, 10].find(unit => unit * power >= ideal)) * power
  const minor = major / 5
  const first = Math.ceil(-zero / (minor * scale))
  const last = Math.floor((length - zero) / (minor * scale))
  context.beginPath()
  for (let index = first; index <= last; index++) {
    const position = Math.round(zero + index * minor * scale) + .5
    const label = index % 5 === 0
    const depth = label ? 9 : 4
    if (horizontal) {
      context.moveTo(position, height)
      context.lineTo(position, height - depth)
      if (label) context.fillText(String(index * minor), position + 3, 8)
    } else {
      context.moveTo(width, position)
      context.lineTo(width - depth, position)
      if (label) context.fillText(String(index * minor), width - depth - 2, position)
    }
  }
  context.stroke()
}

for (const viewport of document.querySelectorAll('[data-viewport]')) {
  const board = viewport.querySelector('.frame-board')
  const stage = viewport.querySelector('.frame-stage')
  const readout = viewport.querySelector('[data-zoom-level]')
  const panButton = viewport.querySelector('[data-pan]')
  const measureButton = viewport.querySelector('[data-measure]')
  const measurementReadout = viewport.querySelector('[data-measurement]')
  const rulers = [...viewport.querySelectorAll('[data-ruler]')]
  const layout = viewport.querySelector('.viewport-layout')
  const guideForm = viewport.closest('main').querySelector('[data-add-guide]')
  const origin = { x: Number(stage.dataset.originX), y: Number(stage.dataset.originY) }
  const distanceFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
  const pointers = new Map()
  const guidePreview = document.createElement('div')
  guidePreview.hidden = true
  guidePreview.setAttribute('aria-hidden', 'true')
  const measureLine = document.createElement('div')
  measureLine.hidden = true
  measureLine.className = 'canvas-measure-line'
  measureLine.setAttribute('aria-hidden', 'true')
  stage.append(guidePreview, measureLine)

  let scale = 1
  let tool
  let start
  let guideDrag
  let measureDrag
  let keyboardStart
  let redraw = 0

  function refreshRulers() {
    if (redraw) return
    redraw = requestAnimationFrame(() => {
      redraw = 0
      const stageRect = stage.getBoundingClientRect()
      const boardRect = board.getBoundingClientRect()
      for (const ruler of rulers) {
        const axis = ruler.dataset.ruler
        const horizontal = axis === 'x'
        const zero = horizontal ? stageRect.left - boardRect.left : stageRect.top - boardRect.top
        drawRuler(ruler, axis, horizontal ? board.clientWidth : board.clientHeight, scale, zero + origin[axis] * scale)
      }
      if (keyboardStart) showMeasurement(keyboardStart, boardCenter())
    })
  }
  const observer = new ResizeObserver(refreshRulers)
  observer.observe(board)
  board.addEventListener('scroll', refreshRulers, { passive: true })
  refreshRulers()

  function worldPoint(clientX, clientY) {
    const rect = stage.getBoundingClientRect()
    return { x: (clientX - rect.left) / scale - origin.x, y: (clientY - rect.top) / scale - origin.y }
  }

  function boardCenter() {
    const rect = board.getBoundingClientRect()
    return worldPoint(rect.left + board.clientWidth / 2, rect.top + board.clientHeight / 2)
  }

  function showMeasurement(from, to) {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const length = Math.hypot(dx, dy)
    measureLine.hidden = false
    measureLine.style.left = (from.x + origin.x) + 'px'
    measureLine.style.top = (from.y + origin.y) + 'px'
    measureLine.style.width = length + 'px'
    measureLine.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)'
    measurementReadout.textContent = distanceFormat.format(length) + ' px'
  }

  function clearMeasurement() {
    if (measureDrag) {
      const id = measureDrag.id
      measureDrag = undefined
      if (board.hasPointerCapture(id)) board.releasePointerCapture(id)
    }
    keyboardStart = undefined
    layout.classList.remove('keyboard-measure')
    measureLine.hidden = true
    measurementReadout.textContent = 'Drag to measure, or press Enter and use the arrow keys.'
  }

  function setTool(next) {
    cancelGuide()
    cancelGesture()
    clearMeasurement()
    tool = tool === next ? undefined : next
    panButton.setAttribute('aria-pressed', String(tool === 'pan'))
    measureButton.setAttribute('aria-pressed', String(tool === 'measure'))
    board.classList.toggle('is-panning', tool === 'pan')
    board.classList.toggle('is-measuring', tool === 'measure')
    measurementReadout.hidden = tool !== 'measure'
    board.focus({ preventScroll: true })
  }

  function cancelGuide() {
    if (!guideDrag) return
    const { ruler, id } = guideDrag
    guideDrag = undefined
    guidePreview.hidden = true
    if (ruler.hasPointerCapture(id)) ruler.releasePointerCapture(id)
  }

  function guidePosition(event, axis) {
    const point = worldPoint(event.clientX, event.clientY)[axis]
    const position = event.altKey ? Math.round(point * 100) / 100 : Math.round(point)
    return Math.max(-8192, Math.min(8192, position))
  }

  if (guideForm) for (const ruler of rulers) {
    const axis = ruler.dataset.ruler
    ruler.classList.add('can-guide')
    ruler.addEventListener('pointerdown', event => {
      if (event.button !== 0 || guideDrag || pointers.size || measureDrag) return
      event.preventDefault()
      guideDrag = { ruler, id: event.pointerId }
      guidePreview.className = 'canvas-guide guide-preview guide-' + axis
      ruler.setPointerCapture(event.pointerId)
      board.focus({ preventScroll: true })
    })
    ruler.addEventListener('pointermove', event => {
      if (guideDrag?.id !== event.pointerId) return
      const position = guidePosition(event, axis)
      guidePreview.hidden = false
      guidePreview.style[axis === 'x' ? 'left' : 'top'] = (position + origin[axis]) + 'px'
    })
    ruler.addEventListener('pointerup', event => {
      if (guideDrag?.id !== event.pointerId) return
      const rect = board.getBoundingClientRect()
      const inside = event.clientX >= rect.left && event.clientX < rect.left + board.clientWidth &&
        event.clientY >= rect.top && event.clientY < rect.top + board.clientHeight
      cancelGuide()
      if (!inside) return
      guideForm.elements.namedItem('axis').value = axis
      guideForm.elements.namedItem('position').value = String(guidePosition(event, axis))
      guideForm.requestSubmit(guideForm.querySelector('[value="add-guide"]'))
    })
    ruler.addEventListener('pointercancel', event => {
      if (guideDrag?.id === event.pointerId) cancelGuide()
    })
    ruler.addEventListener('lostpointercapture', event => {
      if (guideDrag?.id === event.pointerId) cancelGuide()
    })
  }

  function zoom(requested, anchorX = board.clientWidth / 2, anchorY = board.clientHeight / 2) {
    const next = Math.min(4, Math.max(.25, requested))
    const x = (board.scrollLeft + anchorX) / scale
    const y = (board.scrollTop + anchorY) / scale
    scale = next
    stage.style.zoom = String(scale)
    board.scrollLeft = x * scale - anchorX
    board.scrollTop = y * scale - anchorY
    readout.textContent = Math.round(scale * 100) + '%'
    refreshRulers()
  }
  viewport.addEventListener('follow-viewport', event => {
    zoom(event.detail.zoom)
    board.scrollLeft = event.detail.scrollLeft
    board.scrollTop = event.detail.scrollTop
  })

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
  panButton.addEventListener('click', () => setTool('pan'))
  measureButton.addEventListener('click', () => setTool('measure'))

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
      case 'Enter': {
        if (tool !== 'measure' || measureDrag) return
        const point = boardCenter()
        if (keyboardStart) {
          showMeasurement(keyboardStart, point)
          keyboardStart = undefined
          layout.classList.remove('keyboard-measure')
        } else {
          keyboardStart = point
          layout.classList.add('keyboard-measure')
          showMeasurement(point, point)
        }
        break
      }
      case 'Escape':
        cancelGuide()
        cancelGesture()
        if (tool === 'measure') clearMeasurement()
        break
      default: return
    }
    event.preventDefault()
  })

  board.addEventListener('pointerdown', event => {
    if (event.defaultPrevented || event.button !== 0 || guideDrag || measureDrag) return
    if (tool === 'measure') {
      event.preventDefault()
      board.focus({ preventScroll: true })
      keyboardStart = undefined
      layout.classList.remove('keyboard-measure')
      const point = worldPoint(event.clientX, event.clientY)
      measureDrag = { id: event.pointerId, from: point }
      board.setPointerCapture(event.pointerId)
      showMeasurement(point, point)
      return
    }
    if (pointers.size >= 2 || (tool !== 'pan' && event.pointerType !== 'touch')) return
    if (tool !== 'pan' && event.target.closest('a')) return
    if (!pointers.size) start = { scale, x: board.scrollLeft, y: board.scrollTop }
    event.preventDefault()
    board.focus({ preventScroll: true })
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    board.setPointerCapture(event.pointerId)
  })

  board.addEventListener('pointermove', event => {
    if (measureDrag?.id === event.pointerId) {
      showMeasurement(measureDrag.from, worldPoint(event.clientX, event.clientY))
      return
    }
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
    if (!pointers.size) start = undefined
  }
  board.addEventListener('pointerup', event => {
    if (measureDrag?.id === event.pointerId) {
      showMeasurement(measureDrag.from, worldPoint(event.clientX, event.clientY))
      measureDrag = undefined
    }
    releasePointer(event)
  })
  board.addEventListener('lostpointercapture', event => {
    if (measureDrag?.id === event.pointerId) clearMeasurement()
    releasePointer(event)
  })
  board.addEventListener('pointercancel', event => {
    if (measureDrag?.id === event.pointerId) clearMeasurement()
    cancelGesture()
  })
}
