const clampFrameValue = (value, min, max) => Math.round(Math.min(max, Math.max(min, value)) * 100) / 100

function rotateVector(x, y, radians) {
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

function geometryForDrag(gesture, point) {
  const dx = point.x - gesture.start.x
  const dy = point.y - gesture.start.y
  const { x, y, width, height, rotation } = gesture.initial
  switch (gesture.tool) {
    case 'draw':
      return { x: Math.min(point.x, x), y: Math.min(point.y, y),
        width: Math.abs(dx), height: Math.abs(dy), rotation: 0 }
    case 'move':
      return { x: x + dx, y: y + dy, width, height, rotation }
    case 'rotate': {
      const centerX = x + width / 2
      const centerY = y + height / 2
      const start = Math.atan2(gesture.start.y - centerY, gesture.start.x - centerX)
      const end = Math.atan2(point.y - centerY, point.x - centerX)
      const degrees = rotation + (end - start) * 180 / Math.PI
      return { x, y, width, height, rotation: ((degrees % 360 + 540) % 360) - 180 }
    }
    case 'resize': {
      const angle = rotation * Math.PI / 180
      const local = rotateVector(dx, dy, -angle)
      const nextWidth = clampFrameValue(width + local.x, 1, 4096)
      const nextHeight = clampFrameValue(height + local.y, 1, 4096)
      const halfX = (nextWidth - width) / 2
      const halfY = (nextHeight - height) / 2
      const offset = rotateVector(halfX, halfY, angle)
      return { x: x + offset.x - halfX, y: y + offset.y - halfY,
        width: nextWidth, height: nextHeight, rotation }
    }
  }
}

for (const viewport of document.querySelectorAll('[data-frame-editor]')) {
  const board = viewport.querySelector('.frame-board')
  const stage = viewport.querySelector('.frame-stage')
  const draw = viewport.querySelector('[data-draw-frame]')
  const fit = viewport.querySelector('[data-fit-content]')
  const status = viewport.querySelector('[data-frame-status]')
  const selected = viewport.querySelector('[data-edit-frame]')
  const ghost = document.createElement('div')
  ghost.className = 'frame-gesture-preview'
  ghost.hidden = true
  ghost.setAttribute('aria-hidden', 'true')
  stage.append(ghost)

  const originX = Number(stage.dataset.originX)
  const originY = Number(stage.dataset.originY)
  let gesture
  let busy = false

  function message(text) {
    status.textContent = text
    status.hidden = !text
  }

  function point(event) {
    const box = stage.getBoundingClientRect()
    const scale = Number(stage.style.zoom) || 1
    return { x: (event.clientX - box.left) / scale - originX, y: (event.clientY - box.top) / scale - originY }
  }

  function drawing(enabled) {
    draw.setAttribute('aria-pressed', String(enabled))
    board.classList.toggle('is-drawing-frame', enabled)
  }

  function cancel() {
    if (!gesture) return
    const id = gesture.id
    gesture = undefined
    ghost.hidden = true
    if (board.hasPointerCapture(id)) board.releasePointerCapture(id)
  }

  draw.addEventListener('click', () => {
    if (busy) return
    cancel()
    const enable = draw.getAttribute('aria-pressed') === 'false'
    if (enable) {
      viewport.querySelector('[data-pan][aria-pressed="true"], [data-measure][aria-pressed="true"]')?.click()
      board.focus({ preventScroll: true })
    }
    drawing(enable)
    message(enable ? 'Drag on the canvas to draw a frame. Press Escape to cancel.' : '')
  })
  for (const tool of viewport.querySelectorAll('[data-pan], [data-measure]')) {
    tool.addEventListener('click', () => {
      if (draw.getAttribute('aria-pressed') === 'true') {
        cancel()
        drawing(false)
        message('')
      }
    })
  }

  async function saveFrame(fields) {
    busy = true
    message('Saving frame…')
    try {
      const response = await fetch(viewport.dataset.frameEditor, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(fields),
      })
      const result = await response.json()
      if (!response.ok) {
        message(result.error?.message ?? 'The frame could not be saved.')
        return
      }
      const next = new URL(window.location.href)
      next.searchParams.set('page', result.page)
      next.searchParams.set('frame', result.frame.id)
      window.location.assign(next)
    } catch {
      message('The frame could not be saved. Reload to check the latest version.')
    } finally {
      busy = false
    }
  }

  function editFrame(fields) {
    return saveFrame({
      action: 'edit', frame: selected.dataset.editFrame,
      revision: Number(selected.dataset.frameRevision), ...fields,
    })
  }

  board.addEventListener('pointerdown', event => {
    if (event.button !== 0 || gesture || busy || board.matches('.is-panning, .is-measuring')) return
    const handle = event.target.closest('[data-frame-handle]')
    const tool = handle?.dataset.frameHandle ?? (draw.getAttribute('aria-pressed') === 'true' ? 'draw' : null)
    if (!tool || (!handle && event.target.closest('a'))) return
    const start = point(event)
    let initial = { ...start, width: 0, height: 0, rotation: 0 }
    if (handle) {
      const [x, y, width, height, rotation] = selected.dataset.framePosition.split(',').map(Number)
      initial = { x, y, width, height, rotation }
    }
    gesture = { id: event.pointerId, start, initial, tool, changed: false,
      clientX: event.clientX, clientY: event.clientY }
    event.preventDefault()
    board.focus({ preventScroll: true })
    board.setPointerCapture(event.pointerId)
  }, { capture: true })

  function draft(event) {
    const values = geometryForDrag(gesture, point(event))
    return {
      x: clampFrameValue(values.x, -8192, 8192),
      y: clampFrameValue(values.y, -8192, 8192),
      width: clampFrameValue(values.width, 1, 4096),
      height: clampFrameValue(values.height, 1, 4096),
      rotation: clampFrameValue(values.rotation, -360, 360),
    }
  }

  board.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return
    if (!gesture.changed && Math.hypot(event.clientX - gesture.clientX, event.clientY - gesture.clientY) < 3) return
    gesture.changed = true
    const { x, y, width, height, rotation } = draft(event)
    ghost.hidden = false
    ghost.style.left = (x + originX) + 'px'
    ghost.style.top = (y + originY) + 'px'
    ghost.style.width = width + 'px'
    ghost.style.height = height + 'px'
    ghost.style.transform = 'rotate(' + rotation + 'deg)'
  })

  board.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return
    const box = board.getBoundingClientRect()
    const inside = event.clientX >= box.left && event.clientX < box.left + board.clientWidth &&
      event.clientY >= box.top && event.clientY < box.top + board.clientHeight
    const tool = gesture.tool
    const fields = gesture.changed && inside ? draft(event) : null
    cancel()
    if (!fields) return
    if (tool === 'draw') {
      drawing(false)
      void saveFrame({ action: 'create', page: viewport.dataset.framePage, title: 'Untitled frame', ...fields })
    } else if (tool === 'move') {
      const snap = viewport.closest('main').querySelector('input[name="snap"]')?.checked && !event.altKey
      void editFrame({ x: fields.x, y: fields.y, snap: Boolean(snap) })
    } else {
      void editFrame(fields)
    }
  })
  for (const event of ['pointercancel', 'lostpointercapture']) {
    board.addEventListener(event, pointer => {
      if (gesture?.id === pointer.pointerId) cancel()
    })
  }
  board.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    cancel()
    if (draw.getAttribute('aria-pressed') === 'true') {
      drawing(false)
      message('')
    }
  })

  fit?.addEventListener('click', () => {
    if (gesture || busy) return
    drawing(false)
    busy = true
    message('Measuring frame content…')
    const preview = selected.querySelector('iframe')
    const probe = document.createElement('iframe')
    probe.className = 'frame-measure-probe'
    probe.setAttribute('sandbox', 'allow-scripts')
    probe.setAttribute('aria-hidden', 'true')
    probe.setAttribute('tabindex', '-1')
    probe.title = 'Frame content measurement'
    probe.width = preview.width
    probe.height = '1'
    const source = new URL(preview.src)
    source.searchParams.set('measure', '1')
    source.searchParams.set('revision', selected.dataset.frameRevision)
    probe.src = source.href

    const timeout = setTimeout(() => {
      cleanup()
      message('Frame content could not be measured.')
    }, 5000)

    function cleanup() {
      clearTimeout(timeout)
      window.removeEventListener('message', measured)
      probe.remove()
      busy = false
    }
    function measured(event) {
      if (event.source !== probe.contentWindow || event.origin !== 'null' ||
          event.data?.type !== 'designdesk-frame-size') return
      const { width, height } = event.data
      cleanup()
      if (![width, height].every(value => Number.isInteger(value) && value >= 1 && value <= 4096)) {
        message('The measured content exceeds the frame size limits.')
        return
      }
      void editFrame({ width, height })
    }

    window.addEventListener('message', measured)
    viewport.append(probe)
  })
}
