for (const panel of document.querySelectorAll('[data-layer-tools]')) {
  const nodes = [...panel.querySelectorAll('[data-layer-node]')]
  const checks = nodes.map(node => node.querySelector(':scope > label input'))
  const form = panel.querySelector('[data-group-form]')
  const status = panel.querySelector('[data-layer-status]')
  const search = panel.querySelector('[data-layer-search]')
  const clipboard = form.elements.namedItem('payload')
  const layers = JSON.parse(panel.dataset.layerDocument)
  const selectionKey = 'designdesk-layer-selection:' + panel.dataset.layerLinkBase
  let rangeStart
  let saving = false

  function show(message) {
    if (!panel.isConnected) return
    status.textContent = message
    status.hidden = !message
  }

  function openNode(node) {
    node.querySelector(':scope > details').open = true
    for (let details = node.parentElement.closest('details'); details && panel.contains(details); details = details.parentElement.closest('details')) {
      details.open = true
    }
  }

  const retained = sessionStorage.getItem(selectionKey)?.split(',') ?? []
  sessionStorage.removeItem(selectionKey)
  for (const check of checks) {
    if (retained.includes(check.value)) check.checked = true
    if (check.checked) openNode(check.closest('[data-layer-node]'))
    check.addEventListener('click', event => {
      if (event.shiftKey && rangeStart) {
        const visible = checks.filter(input => input.checkVisibility())
        const endpoints = [visible.indexOf(rangeStart), visible.indexOf(check)].sort((left, right) => left - right)
        if (endpoints[0] >= 0) visible.slice(endpoints[0], endpoints[1] + 1).forEach(input => { input.checked = check.checked })
      }
      rangeStart = check
    })
  }

  search?.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase()
    for (const node of nodes.toReversed()) {
      const match = node.dataset.layerName.toLowerCase().includes(query)
      const descendant = node.querySelector('[data-layer-node]:not([hidden])')
      node.hidden = Boolean(query && !match && !descendant)
      const details = node.querySelector(':scope > details')
      if (query && descendant && !details.open) {
        details.open = true
        details.dataset.searchOpened = ''
      } else if (!query && 'searchOpened' in details.dataset) {
        details.open = false
        delete details.dataset.searchOpened
      }
    }
  })

  panel.addEventListener('layer-marquee', event => {
    const { left, top, right, bottom, additive } = event.detail
    const geometry = JSON.parse(panel.dataset.layerBounds)
    const found = new Set(checks.filter(check => {
      const box = geometry[check.value]
      return box && box[2] >= left && box[0] <= right && box[3] >= top && box[1] <= bottom
    }).map(check => check.value))
    for (const check of checks) {
      const node = check.closest('[data-layer-node]')
      const parent = node.parentElement.closest('[data-layer-node]')
      const matching = found.has(check.value) && (!parent || !found.has(parent.dataset.layerNode))
      if (matching) openNode(node)
      if (matching || !additive) check.checked = matching
    }
    show(found.size ? 'Layers selected. Review the selection in Layers.' : 'No layers intersect the selection.')
  })

  function selected() {
    return checks.filter(check => check.checked).map(check => check.value)
  }

  function selectedLayers(nodes, ids) {
    return nodes.flatMap(layer => ids.has(layer.id) ? [layer] : layer.kind === 'group' ? selectedLayers(layer.children, ids) : [])
  }

  function payload(ids) {
    return JSON.stringify({ type: 'designdesk-layers', version: 1, layers: selectedLayers(layers, new Set(ids)) })
  }

  async function copy(value, message) {
    try {
      await navigator.clipboard.writeText(value)
      show(message)
      return true
    } catch {
      let fallback = panel.querySelector('[data-copy-fallback]')
      if (!fallback) {
        const label = document.createElement('label')
        label.textContent = 'Text to copy'
        fallback = document.createElement('textarea')
        fallback.dataset.copyFallback = ''
        fallback.readOnly = true
        label.append(fallback)
        status.after(label)
      }
      fallback.value = value
      fallback.select()
      show('Clipboard access was denied. Copy the selected text manually.')
      return false
    }
  }

  form.querySelector('[data-layer-copy]')?.addEventListener('click', () => {
    const ids = selected()
    if (!ids.length) return show('Select at least one layer.')
    void copy(payload(ids), 'Selected layers copied.')
  })
  form.querySelector('[data-layer-copy-link]')?.addEventListener('click', () => {
    const [id, ...rest] = selected()
    if (!id || rest.length) return show('Select one layer to copy its link.')
    void copy(new URL(panel.dataset.layerLinkBase + '&element=' + id, location.origin).href, 'Layer link copied.')
  })
  form.querySelector('[data-layer-copy-source]')?.addEventListener('click', () => {
    void copy(panel.dataset.layerSource, 'Frame source copied.')
  })
  form.querySelector('[data-layer-read-clipboard]')?.addEventListener('click', async () => {
    try {
      clipboard.value = await navigator.clipboard.readText()
    } catch {
      show('Clipboard access was denied. Paste copied layers into the field.')
    }
  })

  form.addEventListener('submit', async event => {
    const operation = event.submitter?.value
    const ids = selected()
    form.elements.namedItem('layers').value = ids.join(',')
    if (!['duplicate', 'cut', 'reparent', 'paste'].includes(operation)) return
    event.preventDefault()
    if (saving) return
    if (operation !== 'paste' && !ids.length) return show('Select at least one layer.')
    const fields = Object.fromEntries(new FormData(form))
    fields.operation = operation
    fields.layers = ids
    fields.revision = Number(fields.revision)
    if (operation !== 'paste') delete fields.payload
    saving = true
    try {
      if (operation === 'cut' && !(await copy(payload(ids), 'Removing the copied layers…'))) return
      const response = await fetch('/api/v1' + form.getAttribute('action'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      })
      const result = await response.json()
      if (!response.ok) return show(result.error?.message ?? 'Layer changes could not be saved.')
      const next = JSON.parse(result.frame?.layer_document ?? result.layerDocument ?? '[]')
      if (operation === 'reparent') sessionStorage.setItem(selectionKey, ids.join(','))
      if (operation === 'paste' || operation === 'duplicate') {
        const previous = new Set(checks.map(check => check.value))
        const additions = []
        function findNew(children) {
          for (const child of children) {
            if (!previous.has(child.id)) additions.push(child.id)
            else if (child.kind === 'group') findNew(child.children)
          }
        }
        findNew(next)
        sessionStorage.setItem(selectionKey, additions.join(','))
      }
      history.replaceState(null, '', panel.dataset.layerLinkBase + '#layer-tools')
      location.reload()
    } catch {
      show('Layer changes could not be saved. Reload the canvas and try again.')
    } finally {
      saving = false
    }
  })
}
