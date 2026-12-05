import { announce, api, ask, bindForm, dialog, escape, icon, initials, modal, openSettings, shortcut } from './desk-ui.js'

const roleOptions = '<option value="view">Can view</option><option value="comment">Can comment</option><option value="edit">Can edit</option>'
const tools = [
  ['select', 'select', 'Select (V)'],
  ['hand', 'hand', 'Pan (H)'],
  ['frame', 'frame', 'Frame (F)'],
  ['rect', 'rect', 'Rectangle (R)'],
  ['ellipse', 'circle', 'Ellipse (O)'],
  ['text', 'text', 'Text (T)'],
  ['comment', 'comment', 'Comment (C)'],
]
const stageOrigin = 8576
const stageSize = 21400

export async function openEditor(root, account, id) {
  const url = '/canvas/' + id
  const initial = new URLSearchParams(location.search)
  let { canvas } = await api(url)
  let page = canvas.pages.find(item => item.id === initial.get('page'))?.id || canvas.pages[0]?.id
  let selected = initial.get('frame')
  let selectedLayer = initial.get('element')
  let frames = []
  let layers = []
  let frameLayers = []
  let threads = []
  let presence = []
  let activeTool = 'select'
  let zoom = 1
  let updating = false
  let requestVersion = 0
  let stream
  let latestEvent
  let lastPointer = { x: 0, y: 0 }
  let lastPresence = 0
  let pageRevision = canvas.pageRevision
  let panel = ''
  let drag
  const editable = () => canvas.role === 'owner' || canvas.role === 'edit'
  const commentable = () => canvas.role !== 'view'
  const selection = () => frames.find(frame => frame.id === selected)
  const revisionId = () => crypto.randomUUID()
  const run = work => work.catch(error => announce(error.message))

  root.innerHTML = `<main id="desk-main" class="editor">
    <div class="viewport" tabindex="0" aria-label="Canvas workspace"><div class="canvas-space"><div class="world"></div></div></div>
    <header class="editor-top">
      <div class="floating document-bar">
        <a class="icon-button" href="/app" aria-label="All canvases" title="All canvases">${icon('folder')}</a>
        <button type="button" class="quiet document-name" data-action="rename-canvas"></button>
        <span class="saved-state"></span>
      </div>
      <div class="floating people-bar"><span class="avatar">${initials(account.name)}</span><span class="online-count">1 online</span></div>
      <div class="floating editor-actions">
        <button type="button" class="quiet" data-action="import" aria-label="Import">${icon('import')}<span>Import</span></button>
        <button type="button" class="quiet" data-action="export" aria-label="Export">${icon('export')}<span>Export</span></button>
        <button type="button" class="quiet" data-action="share" aria-label="Share">${icon('export')}<span>Share</span></button>
      </div>
    </header>
    <aside class="floating layer-panel" aria-label="Layers">
      <div class="panel-title">${icon('layers')}<strong>Layers</strong>${shortcut('panel', 'Toggle layers', 'data-action="layers"')}</div>
      <div class="layer-contents"><div class="section-row"><span>Pages</span>${shortcut('plus', 'New page', 'data-action="new-page"')}</div>
      <div class="page-list"></div>
      <div class="section-row"><span>Layers</span>${shortcut('plus', 'New frame', 'data-tool="frame"')}</div>
      <div class="layer-list"></div>
      <label class="layer-search">${icon('search')}<input type="search" aria-label="Search layers" placeholder="Search layers"></label></div>
    </aside>
    <div class="floating tool-palette" role="toolbar" aria-label="Canvas tools">
      ${tools.map(([tool, glyph, label]) => shortcut(glyph, label, `data-tool="${tool}" aria-pressed="${tool === 'select'}"`)).join('')}
    </div>
    <div class="floating inspection-tools" role="toolbar" aria-label="Review tools">
      ${shortcut('layers', 'Inspect selection', 'data-action="inspect"')}
      ${shortcut('comment', 'Comments', 'data-action="comments"')}
      ${shortcut('activity', 'Activity', 'data-action="activity"')}
      ${shortcut('clock', 'Frame history', 'data-action="history"')}
    </div>
    <aside class="floating review-panel" hidden aria-label="Selection and review"></aside>
    <div class="floating zoom" aria-label="Zoom controls">
      <button type="button" data-action="zoom-out" aria-label="Zoom out">−</button>
      <button type="button" data-action="zoom-fit" title="Fit canvas">100%</button>
      <button type="button" data-action="zoom-in" aria-label="Zoom in">+</button>
    </div>
    <button class="floating editor-account icon-button" type="button" data-action="settings" aria-label="Settings"><span class="avatar">${initials(account.name)}</span></button>
  </main>`
  const editor = root.querySelector('.editor')
  const viewport = root.querySelector('.viewport')
  const space = root.querySelector('.canvas-space')
  const world = root.querySelector('.world')
  const review = root.querySelector('.review-panel')
  const get = selector => root.querySelector(selector)

  function updateLocation() {
    const params = new URLSearchParams()
    if (page) params.set('page', page)
    if (selected) params.set('frame', selected)
    if (selectedLayer) params.set('element', selectedLayer)
    history.replaceState(null, '', url + (params.size ? '?' + params : ''))
  }

  function setTool(tool) {
    if (['frame', 'rect', 'ellipse', 'text'].includes(tool) && !editable() || tool === 'comment' && !commentable()) return
    activeTool = tool
    viewport.dataset.tool = tool
    root.querySelectorAll('[data-tool]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.tool === tool)))
  }

  function applyZoom(next, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
    const a = (viewport.scrollLeft + x) / zoom
    const b = (viewport.scrollTop + y) / zoom
    zoom = Math.max(.15, Math.min(3, next))
    world.style.transform = `scale(${zoom})`
    space.style.width = `${Math.max(viewport.clientWidth, stageSize * zoom)}px`
    space.style.height = `${Math.max(viewport.clientHeight, stageSize * zoom)}px`
    viewport.scrollLeft = a * zoom - x
    viewport.scrollTop = b * zoom - y
    get('[data-action="zoom-fit"]').textContent = Math.round(zoom * 100) + '%'
  }

  function focusFrame(frame) {
    if (!frame) return
    const node = world.querySelector(`[data-frame="${frame.id}"]`)
    node?.scrollIntoView({ block: 'center', inline: 'center' })
  }

  function fit() {
    const visible = frames.filter(frame => !frame.hidden)
    if (!visible.length) {
      applyZoom(1)
      viewport.scrollTo(stageOrigin - (viewport.clientWidth < 700 ? 45 : 310), stageOrigin - 135)
      return
    }
    const left = Math.min(...visible.map(frame => frame.x))
    const top = Math.min(...visible.map(frame => frame.y))
    const right = Math.max(...visible.map(frame => frame.x + frame.width))
    const bottom = Math.max(...visible.map(frame => frame.y + frame.height))
    const rail = viewport.clientWidth > 940 ? 360 : viewport.clientWidth > 740 ? 305 : 40
    applyZoom(Math.min(1, (viewport.clientWidth - rail - 56) / (right - left), (viewport.clientHeight - 190) / (bottom - top)))
    const centeredLeft = rail + Math.max(0, (viewport.clientWidth - rail - 60 - (right - left) * zoom) / 2)
    const centeredTop = Math.max(126, (viewport.clientHeight - (bottom - top) * zoom) / 2)
    viewport.scrollTo((stageOrigin + left) * zoom - centeredLeft, (stageOrigin + top) * zoom - centeredTop)
  }

  function drawLayer(layer) {
    if (layer.hidden) return null
    const item = document.createElement('div')
    item.className = 'world-layer'
    item.dataset.layer = layer.id
    item.style.left = stageOrigin + layer.x + 'px'
    item.style.top = stageOrigin + layer.y + 'px'
    item.style.transform = `rotate(${layer.rotation || 0}deg)`
    item.style.opacity = layer.opacity ?? 1
    if (layer.kind === 'text') {
      item.textContent = layer.text
      item.style.color = layer.fill
      item.style.fontFamily = layer.font
      item.style.fontSize = layer.size + 'px'
    } else if (layer.kind === 'rect' || layer.kind === 'ellipse') {
      item.style.width = layer.width + 'px'
      item.style.height = layer.height + 'px'
      item.style.backgroundColor = layer.fill
      item.style.border = layer.strokeWidth + 'px solid ' + (layer.stroke === 'none' ? 'transparent' : layer.stroke)
      item.style.borderRadius = layer.kind === 'ellipse' ? '50%' : layer.radius + 'px'
    } else if (layer.kind === 'group') {
      item.classList.add('world-group')
      item.style.left = (stageOrigin + (layer.x || 0)) + 'px'
      item.style.top = (stageOrigin + (layer.y || 0)) + 'px'
      for (const child of layer.children) {
        const node = drawLayer(child)
        if (!node) continue
        node.style.left = (parseFloat(node.style.left) - stageOrigin) + 'px'
        node.style.top = (parseFloat(node.style.top) - stageOrigin) + 'px'
        item.append(node)
      }
    } else if (layer.kind === 'path') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      const shape = document.createElementNS(svg.namespaceURI, layer.closed ? 'polygon' : 'polyline')
      shape.setAttribute('points', layer.points.map(point => point.join(',')).join(' '))
      shape.setAttribute('fill', layer.fill)
      shape.setAttribute('stroke', layer.stroke)
      shape.setAttribute('stroke-width', layer.strokeWidth)
      svg.append(shape)
      item.append(svg)
    }
    return item
  }

  function renderWorld() {
    const old = new Map(Array.from(world.querySelectorAll('.world-frame'), element => [element.dataset.frame, element]))
    for (const node of world.querySelectorAll('.world-layer')) node.remove()
    for (const frame of frames) {
      if (frame.hidden) continue
      let element = old.get(frame.id)
      if (!element) {
        element = document.createElement('article')
        element.className = 'world-frame'
        element.dataset.frame = frame.id
        element.innerHTML = '<button class="frame-label" type="button" data-action="select-frame"></button><iframe tabindex="-1" sandbox loading="lazy"></iframe><span class="resize-handle" aria-hidden="true" hidden></span>'
        world.append(element)
      }
      old.delete(frame.id)
      const label = element.querySelector('button')
      label.textContent = frame.title
      const iframe = element.querySelector('iframe')
      iframe.title = frame.title + ' preview'
      const preview = `${url}/frames/${frame.id}/preview?revision=${frame.revision}`
      if (iframe.getAttribute('src') !== preview) iframe.setAttribute('src', preview)
      element.style.left = stageOrigin + frame.x + 'px'
      element.style.top = stageOrigin + frame.y + 'px'
      element.style.width = frame.width + 'px'
      element.style.height = frame.height + 'px'
      element.style.transform = `rotate(${frame.rotation}deg)`
      element.style.backgroundColor = frame.fill
      element.classList.toggle('selected', frame.id === selected)
      element.querySelector('.resize-handle').hidden = frame.id !== selected || !editable() || Boolean(frame.locked) || frame.rotation !== 0
    }
    for (const element of old.values()) element.remove()
    for (const layer of layers) {
      const node = drawLayer(layer)
      if (node) world.append(node)
    }
    world.querySelectorAll('[data-layer]').forEach(node => node.classList.toggle('selected', node.dataset.layer === selectedLayer))
    let empty = editor.querySelector('.editor-empty')
    if (!frames.length && !layers.length) {
      if (!empty) {
        empty = document.createElement('div')
        empty.className = 'editor-empty'
        empty.innerHTML = `${icon('frame')}<strong>This page is empty</strong>${editable() ?
          '<button class="button" type="button" data-action="add-default">Add a frame</button>' : ''}`
        editor.append(empty)
      }
    } else empty?.remove()
    viewport.style.setProperty('--page-fill', canvas.pages.find(item => item.id === page)?.background || 'var(--paper)')
    drawMarkers()
  }

  function drawMarkers() {
    world.querySelectorAll('.world-marker').forEach(node => node.remove())
    for (const visitor of presence.filter(visitor => visitor.page === page)) {
      const cursor = document.createElement('div')
      cursor.className = 'world-marker visitor'
      cursor.style.left = stageOrigin + visitor.x + 'px'
      cursor.style.top = stageOrigin + visitor.y + 'px'
      cursor.textContent = visitor.name
      world.append(cursor)
    }
    for (const thread of threads.filter(item => item.pin?.page === page && !item.resolved)) {
      const pin = document.createElement('button')
      pin.type = 'button'
      pin.className = 'world-marker comment-pin'
      pin.style.left = stageOrigin + thread.pin.x + 'px'
      pin.style.top = stageOrigin + thread.pin.y + 'px'
      pin.dataset.thread = thread.id
      pin.innerHTML = initials(thread.author)
      pin.setAttribute('aria-label', 'Comment by ' + thread.author)
      world.append(pin)
    }
    get('.online-count').textContent = presence.length + 1 + ' online'
  }

  function renderLists() {
    get('.page-list').innerHTML = canvas.pages.map(item => `<div class="tree-row">
      <button type="button" data-page="${item.id}" class="${item.id === page ? 'chosen' : ''}">${icon('sheet')}${escape(item.title)}</button>
      ${editable() ? shortcut('dots', 'Page options', `data-page-options="${item.id}"`) : ''}
    </div>`).join('')
    const query = get('.layer-search input').value.trim().toLowerCase()
    const flatten = (items, frameId = '', depth = 0) => items.flatMap(layer => {
      const row = `<button type="button" class="tree-item nested-${Math.min(depth, 3)} ${layer.id === selectedLayer ? 'chosen' : ''}" data-layer-select="${layer.id}" data-parent-frame="${frameId}">
        ${icon(({ ellipse: 'circle', group: 'folder', path: 'select' })[layer.kind] || layer.kind)}${escape(layer.name)}</button>`
      return [...(!query || layer.name.toLowerCase().includes(query) ? [row] : []), ...(layer.children ? flatten(layer.children, frameId, depth + 1) : [])]
    })
    const entries = frames.flatMap(frame => [
      ...(!query || frame.title.toLowerCase().includes(query) ? [`<button type="button" data-frame-select="${frame.id}" class="tree-item ${frame.id === selected ? 'chosen' : ''}">${icon('frame')}${escape(frame.title)}${frame.hidden ? ' (hidden)' : ''}</button>`] : []),
      ...(frame.id === selected ? flatten(frameLayers, frame.id, 1) : []),
    ])
    get('.layer-list').innerHTML = [...entries, ...flatten(layers)].join('')
    get('.document-name').textContent = canvas.title
    get('.document-name').disabled = !editable()
    get('.saved-state').textContent = editable() ? '— Auto-saved' : 'View only'
    get('[data-action="new-page"]').hidden = !editable()
    get('[data-action="import"]').hidden = !editable()
    get('[data-action="share"]').hidden = !canvas.manage_members
    root.querySelectorAll('[data-tool]').forEach(button => {
      const tool = button.dataset.tool
      button.hidden = ['frame', 'rect', 'ellipse', 'text'].includes(tool) && !editable() || tool === 'comment' && !commentable()
    })
    document.title = canvas.title + ' · DesignDesk'
  }

  async function readFrameLayers() {
    const frame = selection()
    frameLayers = []
    if (!frame) return
    const { frame: full } = await api(url + '/frames/' + frame.id)
    if (selected === full.id) frameLayers = JSON.parse(full.layer_document)
  }

  async function load(refresh = false) {
    const version = ++requestVersion
    const design = refresh ? (await api(url)).canvas : canvas
    if (version !== requestVersion) return
    canvas = design
    const target = design.pages.some(entry => entry.id === page) ? page : design.pages[0]?.id
    const data = target ? await Promise.all([
      api(url + '/pages?page=' + target),
      api(url + '/frames?page=' + target),
    ]) : [{ revision: design.pageRevision }, { frames: [] }]
    if (version !== requestVersion) return
    page = target
    pageRevision = data[0].revision
    layers = JSON.parse(data[0].layerDocument || '[]')
    frames = data[1].frames
    if (!frames.some(frame => frame.id === selected)) selected = null
    await readFrameLayers()
    if (version !== requestVersion) return
    updateLocation()
    renderLists()
    renderWorld()
  }

  async function write(resource, fields) {
    if (updating) throw new Error('Wait for the current save to finish.')
    updating = true
    get('.saved-state').textContent = 'Saving…'
    try {
      return await api(url + resource, { ...fields, requestId: revisionId() })
    } catch (error) {
      if (error.status === 409) await load(true)
      throw error
    } finally {
      updating = false
      get('.saved-state').textContent = editable() ? '— Auto-saved' : 'View only'
    }
  }

  async function frameWrite(action, fields = {}, frame = selection()) {
    const result = await write('/frames', { frame: frame?.id, revision: frame?.revision, action, ...fields })
    latestEvent = null
    if (result.frame) selected = result.frame.id
    await load(true)
    return result
  }

  async function pageWrite(action, fields = {}) {
    const oldPage = page
    const result = await write('/pages', { action, page, revision: pageRevision, ...fields })
    page = result.active || page
    await load(true)
    if (oldPage !== page) { fit(); connect() }
  }

  async function selectFrame(id, layer = null, focus = false) {
    selected = id
    selectedLayer = layer
    renderWorld()
    if (focus) focusFrame(selection())
    updateLocation()
    await readFrameLayers()
    renderLists()
    if (panel === 'inspect') await inspect()
  }

  async function switchPage(id) {
    page = id
    selected = null
    selectedLayer = null
    await load()
    fit()
    connect()
    if (panel === 'inspect') await inspect()
  }

  function publishPresence() {
    if (!editable() || !page || document.hidden || Date.now() - lastPresence < 3000) return
    lastPresence = Date.now()
    void api(url + '/presence', {
      page, ...lastPointer, scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop, zoom,
    }).catch(() => {})
  }

  function connect() {
    stream?.close()
    latestEvent = undefined
    if (document.hidden || !page) return
    stream = new EventSource(url + '/events?page=' + page)
    stream.addEventListener('canvas', event => {
      const snapshot = JSON.parse(event.data)
      presence = snapshot.presence || []
      drawMarkers()
      const signature = JSON.stringify([snapshot.title, snapshot.role, snapshot.revision])
      if (signature === latestEvent) return
      latestEvent = signature
      if (updating || drag) {
        setTimeout(() => {
          if (!updating && !drag && latestEvent === signature) void run(load(true))
        }, 350)
        return
      }
      void run(load(true).then(() => panel === 'comments' ? comments(false) : undefined))
    })
    stream.addEventListener('revoked', () => {
      stream.close()
      editor.innerHTML = '<div class="loading"><p>Access to this canvas has ended.</p><a href="/app">All canvases</a></div>'
    })
  }

  function showPanel(name, title, content) {
    panel = name
    review.hidden = false
    review.innerHTML = `<header class="panel-title"><strong>${escape(title)}</strong><button type="button" class="icon-button" aria-label="Close panel" data-action="close-panel">×</button></header><div class="review-content">${content}</div>`
  }

  function findLayer(list, id) {
    for (const layer of list) {
      if (layer.id === id) return layer
      if (layer.children) {
        const child = findLayer(layer.children, id)
        if (child) return child
      }
    }
    return null
  }

  async function inspect() {
    const frame = selection()
    const layer = findLayer(frame ? frameLayers : layers, selectedLayer)
    if (layer) {
      showPanel('inspect', 'Layer', `<form><label>Name<input name="name" value="${escape(layer.name)}" required maxlength="120"></label>
        ${layer.kind === 'text' ? `<label>Text<textarea name="text" maxlength="2000">${escape(layer.text)}</textarea></label>` : ''}
        ${layer.kind === 'group' ? '' : `<div class="pair"><label>X<input name="x" type="number" step="any" value="${layer.x}"></label><label>Y<input name="y" type="number" step="any" value="${layer.y}"></label></div>
          <label>Fill<input name="fill" value="${escape(layer.fill)}"></label>`}
        ${editable() ? '<button class="primary" type="submit">Save layer</button>' : ''}</form>`)
      bindForm(review, async fields => {
        const payload = { operation: 'edit', layer: layer.id, ...fields }
        if (frame) await frameWrite('layer', payload)
        else await pageWrite('layer', payload)
      })
      for (const input of review.querySelectorAll('input, textarea')) input.readOnly = !editable()
      return
    }
    if (!frame) { showPanel('inspect', 'Design', '<p>Select a frame or layer to inspect it.</p>'); return }
    const { frame: full } = await api(url + '/frames/' + frame.id)
    if (selection()?.id !== full.id) return
    showPanel('inspect', 'Design', `<form><label>Name<input name="title" value="${escape(full.title)}" required maxlength="120"></label>
      <div class="pair"><label>X<input name="x" type="number" step="any" value="${full.x}"></label><label>Y<input name="y" type="number" step="any" value="${full.y}"></label></div>
      <div class="pair"><label>W<input name="width" type="number" min="1" max="4096" step="any" value="${full.width}"></label><label>H<input name="height" type="number" min="1" max="4096" step="any" value="${full.height}"></label></div>
      <div class="pair"><label>Rotation<input name="rotation" type="number" min="-360" max="360" step="any" value="${full.rotation}"></label><label>Fill<input name="fill" type="color" value="${escape(full.fill)}"></label></div>
      <label>HTML<textarea class="code-input" name="source" rows="6" spellcheck="false">${escape(full.source)}</textarea></label>
      ${editable() && !full.locked ? '<button type="submit" class="primary">Save frame</button>' : ''}</form>
      <p class="muted">Revision ${full.revision} · ${escape(full.approval)}</p>
      ${editable() ? `<div class="stack"><button type="button" data-action="toggle-lock">${full.locked ? 'Unlock frame' : 'Lock frame'}</button>
        ${!full.locked ? `<button type="button" data-action="toggle-hidden">${full.hidden ? 'Show frame' : 'Hide frame'}</button>
        <button type="button" data-action="approve">${full.approval === 'approved' ? 'Revoke approval' : 'Approve this revision'}</button>
        <button type="button" class="danger" data-action="delete-frame">Delete frame</button>` : ''}</div>` : ''}`)
    bindForm(review, async fields => { await frameWrite('edit', fields, full); await inspect() })
    for (const input of review.querySelectorAll('input, textarea')) input.readOnly = !editable() || Boolean(full.locked)
  }

  async function comments(open = true) {
    const result = await api(url + '/comments')
    threads = result.comments
    drawMarkers()
    if (!open) return
    const entry = item => `<div class="comment-entry"><span class="avatar">${initials(item.author)}</span><div><strong>${escape(item.author)}</strong><p>${escape(item.body)}</p></div></div>`
    showPanel('comments', 'Comments', `<div class="threads">${threads.map(thread => `<article id="thread-${thread.id}">
      ${entry(thread)}${thread.replies.map(entry).join('')}
      ${thread.anchor ? `<a href="${url + escape(thread.anchor)}">Go to comment</a>` : ''}
      ${thread.resolved ? '<small>Resolved</small>' : ''}
      <div class="thread-actions">
      ${!thread.resolved && commentable() ? `<button type="button" data-thread-action="reply" data-thread-id="${thread.id}">Reply</button>` : ''}
      ${thread.canResolve ? `<button type="button" data-thread-action="${thread.resolved ? 'reopen' : 'resolve'}" data-thread-id="${thread.id}">${thread.resolved ? 'Reopen' : 'Resolve'}</button>` : ''}
      </div></article>`).join('') || '<p class="muted">No comments yet.</p>'}</div>
      ${commentable() ? '<button type="button" class="primary" data-action="new-comment">Add comment</button>' : ''}`)
  }

  function commentAt(position = {}) {
    modal('Add comment', '<form><label>Comment<textarea name="body" required rows="4" maxlength="2000"></textarea></label><button type="submit" class="primary">Post comment</button></form>')
    bindForm(dialog, async fields => {
      await api(url + '/comments', { ...fields, page, ...position })
      dialog.close()
      await comments()
    })
  }

  async function share() {
    const [{ members }, link] = await Promise.all([api(url + '/access'), canvas.role === 'owner' ? api(url + '/share') : null])
    modal('Share canvas', `<form id="share-member"><label>Add collaborator<input name="email" type="email" placeholder="Email address" required></label>
      <div class="pair"><select name="role" aria-label="Access role">${roleOptions}</select><button type="submit" class="primary">Grant access</button></div></form>
      <h3>People with access</h3><ul class="plain-list">${members.map(person => `<li><div><strong>${escape(person.name)}</strong><small>${escape(person.email)} · ${escape(person.role)}</small></div>
        <button type="button" data-revoke="${person.id}">Remove</button></li>`).join('') || '<li>No collaborators yet.</li>'}</ul>
      ${link ? `<section class="share-link"><h3>Link access</h3><p class="muted">${link.role ? 'A link is active · ' + escape(link.role) : 'Restricted to people with access'}</p>
        <label>New link role<select id="link-role">${roleOptions}</select></label>
        <button type="button" data-link="generate">${link.role ? 'Replace link' : 'Create link'}</button>
        ${link.role ? '<button type="button" data-link="revoke">Revoke link</button>' : ''}
        <p data-link-result hidden><label>Share link<input readonly></label><button type="button" data-copy>Copy link</button></p>
        <hr><button type="button" data-publication>Community publishing</button>
      </section>` : ''}`)
    bindForm(dialog, async fields => {
      await api(url + '/access', { action: 'grant', ...fields })
      await share()
    })
    dialog.querySelectorAll('[data-revoke]').forEach(button => button.onclick = () => run(api(url + '/access', {
      action: 'revoke', member: button.dataset.revoke,
    }).then(share)))
    dialog.querySelectorAll('[data-link]').forEach(button => button.onclick = () => run((async () => {
      const result = await api(url + '/share', { action: button.dataset.link, role: dialog.querySelector('#link-role').value })
      await share()
      if (result.link) {
        const output = dialog.querySelector('[data-link-result]')
        const input = output.querySelector('input')
        output.hidden = false
        input.value = result.link
        input.select()
        output.querySelector('[data-copy]').onclick = () => run(navigator.clipboard.writeText(input.value).then(() => announce('Link copied.')))
      }
    })()))
    dialog.querySelector('[data-publication]')?.addEventListener('click', () => {
      modal('Community publishing', '<form><p>Publishing shares your canvas title with signed-in DesignDesk users.</p><label class="check-row"><input type="checkbox" name="includeContent"> Also allow viewing and copying the design</label><button type="submit" value="publish" class="primary">Publish canvas</button><button type="submit" value="unpublish">Unpublish</button></form>')
      bindForm(dialog, async (fields, action) => {
        await api(url + '/publication', { ...fields, action })
        dialog.close()
        announce(action === 'publish' ? 'Canvas published.' : 'Canvas unpublished.')
      })
    })
  }

  async function showHistory() {
    const frame = selection()
    if (!frame) { showPanel('history', 'History', '<p>Select a frame to see its revisions.</p>'); return }
    const { history } = await api(url + '/frames/' + frame.id + '/history')
    showPanel('history', 'History', `<ul class="plain-list">${history.map(version => `<li><div><strong>Revision ${version.revision}</strong>
      <small>${escape(version.operation)} · ${escape(version.author || 'DesignDesk')}</small></div>
      <button type="button" data-revision="${version.revision}">View</button></li>`).join('')}</ul>`)
  }

  function previewRevision(revision) {
    const frame = selection()
    if (!frame) return
    modal('Revision ' + revision, `<iframe class="gallery-preview" title="Saved revision" sandbox src="${url}/frames/${frame.id}/preview?revision=${revision}"></iframe>
      ${editable() ? '<form><button type="submit" class="primary">Restore revision</button></form>' : ''}`)
    if (editable()) bindForm(dialog, async () => {
      await frameWrite('restore', { version: revision }, frame)
      dialog.close()
      await showHistory()
    })
  }

  function pageOptions(id) {
    const item = canvas.pages.find(entry => entry.id === id)
    modal('Page options', `<form><label>Name<input name="title" value="${escape(item.title)}" maxlength="120" required></label>
      <label>Background<input type="color" name="background" value="${escape(item.background || '#fafafa')}"></label>
      <button type="submit" value="rename" class="primary">Rename page</button>
      <button type="submit" value="background">Set background</button><button type="submit" value="duplicate">Duplicate page</button>
      ${canvas.pages.length > 1 ? `<label>Move frames to<select name="destination">${canvas.pages.filter(page => page.id !== id).map(page =>
        `<option value="${page.id}">${escape(page.title)}</option>`).join('')}</select></label><button type="submit" class="danger" value="delete">Delete page</button>` : ''}</form>`)
    bindForm(dialog, async (fields, action) => {
      if (action === 'delete' && !window.confirm('Delete this page and move its frames to the selected page?')) return
      await pageWrite(action, { ...fields, page: id, confirm: 'delete' })
      dialog.close()
    })
  }

  function pagePosition(event) {
    const bounds = viewport.getBoundingClientRect()
    return {
      x: Math.round((event.clientX - bounds.left + viewport.scrollLeft) / zoom - stageOrigin),
      y: Math.round((event.clientY - bounds.top + viewport.scrollTop) / zoom - stageOrigin),
    }
  }

  const clampPosition = position => ({
    x: Math.max(-8192, Math.min(8192, position.x)),
    y: Math.max(-8192, Math.min(8192, position.y)),
  })

  async function addFrame(position, width = 480, height = 320) {
    await frameWrite('create', { page, title: 'Frame ' + (frames.length + 1), width, height, ...clampPosition(position) })
    setTool('select')
  }

  async function addLayer(kind, position, width, height) {
    const frame = frames.find(item => item.id === selected && !item.hidden && !item.locked)
    const names = { rect: 'Rectangle', ellipse: 'Ellipse', text: 'Text' }
    const payload = {
      operation: 'add', kind, name: names[kind],
      ...clampPosition(frame ? { x: position.x - frame.x, y: position.y - frame.y } : position),
      width, height, fill: kind === 'text' ? '#222222' : '#a99be9',
    }
    if (kind === 'text') {
      ask('Add text', 'Text', '', async text => {
        if (frame) await frameWrite('layer', { ...payload, text }, frame)
        else await pageWrite('layer', { ...payload, text })
        setTool('select')
      })
    } else {
      if (frame) await frameWrite('layer', payload, frame)
      else await pageWrite('layer', payload)
      setTool('select')
    }
  }

  function resizeFrame(frame, dx, dy) {
    return {
      width: Math.max(1, Math.min(4096, frame.width + dx)),
      height: Math.max(1, Math.min(4096, frame.height + dy)),
    }
  }

  viewport.addEventListener('pointerdown', event => {
    if (event.target.closest('[data-thread]') || event.button > 1) return
    const node = event.target.closest('[data-frame]')
    const frame = node && frames.find(item => item.id === node.dataset.frame)
    const layer = event.target.closest('[data-layer]')
    const point = pagePosition(event)
    if (activeTool === 'comment') { commentAt(frame ? { frame: frame.id } : clampPosition(point)); return }
    if (activeTool === 'select' && event.button === 0) {
      if (layer) { void run(selectFrame(null, layer.dataset.layer)); return }
      if (frame) void run(selectFrame(frame.id))
      else { void run(selectFrame(null)); return }
      if (!editable() || frame.locked) return
    }
    viewport.setPointerCapture(event.pointerId)
    drag = {
      tool: event.button === 1 ? 'hand' : event.target.closest('.resize-handle') ? 'resize' : activeTool,
      start: point, clientX: event.clientX, clientY: event.clientY,
      left: viewport.scrollLeft, top: viewport.scrollTop, frame, node,
    }
  })
  viewport.addEventListener('pointermove', event => {
    lastPointer = pagePosition(event)
    publishPresence()
    if (!drag) return
    if (drag.tool === 'hand') {
      viewport.scrollLeft = drag.left - event.clientX + drag.clientX
      viewport.scrollTop = drag.top - event.clientY + drag.clientY
    } else if (drag.tool === 'resize') {
      const size = resizeFrame(drag.frame, lastPointer.x - drag.start.x, lastPointer.y - drag.start.y)
      drag.node.style.width = size.width + 'px'
      drag.node.style.height = size.height + 'px'
    } else if (drag.tool === 'select' && drag.frame) {
      drag.node.style.left = stageOrigin + drag.frame.x + lastPointer.x - drag.start.x + 'px'
      drag.node.style.top = stageOrigin + drag.frame.y + lastPointer.y - drag.start.y + 'px'
    } else {
      const box = world.querySelector('.draw-outline') || world.appendChild(document.createElement('div'))
      box.className = 'draw-outline' + (drag.tool === 'ellipse' ? ' ellipse' : '')
      box.style.left = stageOrigin + Math.min(drag.start.x, lastPointer.x) + 'px'
      box.style.top = stageOrigin + Math.min(drag.start.y, lastPointer.y) + 'px'
      box.style.width = Math.abs(lastPointer.x - drag.start.x) + 'px'
      box.style.height = Math.abs(lastPointer.y - drag.start.y) + 'px'
    }
  })
  viewport.addEventListener('pointerup', event => {
    if (!drag) return
    const { tool, start, frame } = drag
    drag = null
    world.querySelector('.draw-outline')?.remove()
    const end = pagePosition(event)
    const dx = end.x - start.x
    const dy = end.y - start.y
    if (tool === 'hand') return
    if (tool === 'resize') {
      if (dx || dy) void run(frameWrite('edit', resizeFrame(frame, dx, dy), frame).catch(error => { renderWorld(); throw error }))
      else renderWorld()
      return
    }
    if (tool === 'select') {
      if (frame && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
        const move = clampPosition({ x: frame.x + dx, y: frame.y + dy })
        void run(frameWrite('edit', { ...move, snap: true }, frame).catch(error => { renderWorld(); throw error }))
      } else renderWorld()
      return
    }
    const width = Math.min(4096, Math.abs(dx))
    const height = Math.min(4096, Math.abs(dy))
    const drawn = width > 4 && height > 4
    const position = drawn ? { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y) } : start
    if (tool === 'frame') void run(addFrame(position, drawn ? width : undefined, drawn ? height : undefined))
    else void run(addLayer(tool, position, drawn ? width : 120, drawn ? height : 80))
  })
  viewport.addEventListener('pointercancel', () => {
    drag = null
    world.querySelector('.draw-outline')?.remove()
    renderWorld()
  })
  viewport.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    applyZoom(zoom * Math.exp(-event.deltaY / 300), event.clientX, event.clientY)
  }, { passive: false })
  get('.layer-search input').addEventListener('input', renderLists)
  root.addEventListener('keydown', event => {
    if (event.target.matches('input, textarea, select, [contenteditable]') || dialog.open) return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && editable()) {
      event.preventDefault()
      void run(selection() ? frameWrite(event.shiftKey ? 'redo' : 'undo') : pageWrite(event.shiftKey ? 'redo-page' : 'undo-page'))
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const key = event.key.toLowerCase()
    const tool = { v: 'select', h: 'hand', f: 'frame', r: 'rect', o: 'ellipse', t: 'text', c: 'comment' }[key]
    if (tool) setTool(tool)
    if (key === '+' || key === '=') applyZoom(zoom * 1.2)
    if (key === '-') applyZoom(zoom / 1.2)
    if (key === '0') fit()
  })
  root.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    if (button.dataset.tool) { setTool(button.dataset.tool); viewport.focus({ preventScroll: true }); return }
    if (button.dataset.page) return run(switchPage(button.dataset.page))
    if (button.dataset.pageOptions) return pageOptions(button.dataset.pageOptions)
    if (button.dataset.frameSelect) return run(selectFrame(button.dataset.frameSelect, null, true))
    if (button.dataset.layerSelect) return run(selectFrame(button.dataset.parentFrame || null, button.dataset.layerSelect))
    if (button.dataset.thread) return run(comments().then(() => document.querySelector('#thread-' + button.dataset.thread)?.scrollIntoView({ block: 'nearest' })))
    if (button.dataset.revision) return previewRevision(button.dataset.revision)
    if (button.dataset.threadAction) {
      const action = button.dataset.threadAction
      const thread = button.dataset.threadId
      if (action === 'reply') {
        modal('Reply', '<form><label>Reply<textarea name="body" maxlength="2000" required></textarea></label><button type="submit" class="primary">Post reply</button></form>')
        bindForm(dialog, async fields => {
          await api(url + '/comments', { ...fields, thread, action })
          dialog.close()
          await comments()
        })
      } else void run(api(url + '/comments', { action, thread }).then(() => comments()))
      return
    }
    const frame = selection()
    switch (button.dataset.action) {
      case 'settings': openSettings(account); break
      case 'select-frame': void run(selectFrame(button.closest('[data-frame]').dataset.frame)); break
      case 'layers': editor.classList.toggle('layers-collapsed'); break
      case 'zoom-in': applyZoom(zoom * 1.2); break
      case 'zoom-out': applyZoom(zoom / 1.2); break
      case 'zoom-fit': fit(); break
      case 'rename-canvas': ask('Rename canvas', 'Name', canvas.title, async title => {
        canvas = (await api(url, { title })).canvas
        renderLists()
      }); break
      case 'new-page': ask('New page', 'Name', 'Page ' + (canvas.pages.length + 1), title => pageWrite('add', { title })); break
      case 'add-default': void run(addFrame({ x: 24, y: 24 }).then(fit)); break
      case 'inspect': void run(inspect()); break
      case 'comments': void run(comments()); break
      case 'activity': void run(api(url + '/activity').then(({ activity }) => showPanel('activity', 'Activity',
        '<ul class="plain-list">' + (activity.map(item => `<li><span>${escape(item.action || item.kind)}</span><small>${escape(item.author || '')}</small></li>`).join('') || '<li>No activity yet.</li>') + '</ul>'))); break
      case 'history': void run(showHistory()); break
      case 'new-comment': commentAt(frame ? { frame: frame.id } : {}); break
      case 'share': void run(share()); break
      case 'close-panel': panel = ''; review.hidden = true; break
      case 'toggle-lock': if (frame) void run(frameWrite(frame.locked ? 'unlock' : 'lock').then(inspect)); break
      case 'toggle-hidden': if (frame) void run(frameWrite(frame.hidden ? 'show' : 'hide').then(inspect)); break
      case 'approve': if (frame) void run(api(url + '/approvals', {
        action: frame.approval === 'approved' ? 'revoke-approval' : 'approve', frames: [{ frame: frame.id, revision: frame.revision }],
      }).then(() => load(true)).then(inspect)); break
      case 'delete-frame': if (frame) {
        modal('Delete frame?', `<p>Remove “${escape(frame.title)}” from this page?</p><form><button type="submit" class="danger">Delete frame</button></form>`)
        bindForm(dialog, async () => {
          await frameWrite('delete', { confirm: 'delete' }, frame)
          dialog.close()
          await inspect()
        })
      } break
      case 'import':
        modal('Import HTML', '<form><label>HTML file<input type="file" accept=".html,.htm,text/html" required></label><button type="submit" class="primary">Import frame</button></form>')
        bindForm(dialog, async () => {
          const file = dialog.querySelector('input').files[0]
          if (file.size > 24 * 1024) throw new Error('Choose an HTML file smaller than 24 KiB.')
          await frameWrite('create', { page, source: await file.text(), title: file.name.slice(0, 120), x: 24, y: 24, width: 720, height: 480 })
          dialog.close()
          fit()
        })
        break
      case 'export':
        if (!frame) announce('Select a frame to export.')
        else modal('Export frame', `<div class="stack"><a class="button primary" href="${url}/frames/${frame.id}/preview?revision=${frame.revision}&amp;export=1">Download HTML</a></div>`)
        break
    }
  })

  setTool('select')
  await load()
  if (selection()) { applyZoom(viewport.clientWidth < 740 ? .6 : 1); focusFrame(selection()) }
  else fit()
  connect()
  if (commentable()) void run(comments(false))
  document.addEventListener('visibilitychange', connect)
  const heartbeat = setInterval(publishPresence, 6000)
  window.addEventListener('pagehide', () => { stream?.close(); clearInterval(heartbeat) }, { once: true })
}
