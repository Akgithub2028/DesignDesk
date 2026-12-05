const byId = id => document.getElementById(id)
const dialog = byId('dialog')
const search = byId('search')
const sort = byId('sort')
const cards = byId('cards')
const gallery = location.pathname === '/gallery'
const workspaceId = /^\/workspace\/([a-f0-9-]{36})$/.exec(location.pathname)?.[1]
const canvasId = /^\/canvas\/([a-f0-9-]{36})$/.exec(location.pathname)?.[1]
const scope = new URLSearchParams(location.search).get('scope')
const currentScope = scope === 'owned' || scope === 'shared' ? scope : 'all'
const sampleWorkspace = 'Sample studio'
const samples = [
  { title: 'Fieldwork Studio', role: 'owner', cover: 'fieldwork', mark: 'Fieldwork.', description: 'Website concepts for a coastal architecture practice.' },
  { title: 'Lantern & Co.', role: 'owner', cover: 'lantern', mark: 'Lantern', description: 'An identity and a storefront for a neighborhood bookshop.' },
  { title: 'Common Index', role: 'view', cover: 'index', mark: '00 / 01', description: 'An editorial collection, shared for review.' },
]
const roles = { owner: 'Owned', edit: 'Editor', comment: 'Commenter', view: 'Viewer' }
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
let account
let workspaces = []

function node(tag, className, content) {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (content !== undefined) element.textContent = content
  return element
}

function link(label, href, className) {
  const element = node('a', className, label)
  element.href = href
  return element
}

function button(label, action, className = 'action action-secondary') {
  const element = node('button', className, label)
  element.type = 'button'
  element.addEventListener('click', action)
  return element
}

async function api(path, body) {
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }
  const response = await fetch('/api/v1' + path, options)
  const data = await response.json().catch(() => null)
  if (!response.ok) throw Object.assign(new Error(data?.message || 'The request failed. Try again.'), { status: response.status })
  return data
}

function preference(key, value) {
  try {
    if (value === undefined) return localStorage.getItem('designdesk.workspace.' + key)
    localStorage.setItem('designdesk.workspace.' + key, value)
  } catch {
    // Browsing remains available when browser storage is disabled.
  }
}

function signIn() {
  const next = canvasId || workspaceId || gallery ? location.pathname : '/workspace'
  return link('Sign in', '/signin?next=' + encodeURIComponent(next), 'action action-secondary')
}

function openDialog(title, content) {
  byId('dialog-title').textContent = title
  byId('dialog-content').replaceChildren(content)
  if (!dialog.open) dialog.showModal()
}

function dialogBusy() {
  return Boolean(dialog.querySelector('[aria-busy="true"]'))
}

byId('close-dialog').addEventListener('click', () => {
  if (!dialogBusy()) dialog.close()
})
dialog.addEventListener('cancel', event => {
  if (dialogBusy()) event.preventDefault()
})

function labeled(text, control) {
  const element = node('label', null, text)
  element.append(control)
  return element
}

function input(name, value = '', maxlength = 120) {
  const control = node('input')
  control.name = name
  control.value = value
  control.maxLength = maxlength
  control.required = true
  return control
}

function select(name, options) {
  const control = node('select')
  control.name = name
  for (const [value, text] of options) control.add(new Option(text, value))
  return control
}

function form(fields, label, save) {
  const element = node('form', 'fields')
  const submit = node('button', 'action', label)
  submit.type = 'submit'
  const error = node('p')
  error.setAttribute('role', 'alert')
  element.append(...fields, error, submit)
  element.addEventListener('submit', async event => {
    event.preventDefault()
    if (submit.disabled) return
    error.textContent = ''
    submit.disabled = true
    element.setAttribute('aria-busy', 'true')
    try {
      await save(Object.fromEntries(new FormData(element)))
    } catch (failure) {
      error.textContent = failure.message
    } finally {
      submit.disabled = false
      element.removeAttribute('aria-busy')
    }
  })
  return element
}

function goCanvas(id) {
  const destination = '/canvas/' + encodeURIComponent(id)
  location.assign(destination)
}

function newCanvas() {
  const destination = select('workspaceId', [['', 'Personal'], ...workspaces.map(item => [item.id, item.name])])
  if (workspaceId) destination.value = workspaceId
  openDialog('New canvas', form([labeled('Canvas name', input('title')), labeled('Location', destination)],
    'Create canvas', async fields => goCanvas((await api('/canvas', fields)).canvas.id)))
}

function newWorkspace() {
  openDialog('Create workspace', form([labeled('Workspace name', input('name', '', 80))], 'Create workspace', async fields => {
    const { workspace } = await api('/workspace', fields)
    location.assign('/workspace/' + encodeURIComponent(workspace.id))
  }))
}

function showAccount() {
  const theme = button('', () => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')
  }, 'theme-toggle')
  theme.setAttribute('aria-label', 'Dark mode')
  theme.title = 'Toggle dark mode'
  theme.append(node('i'))

  function setTheme(value) {
    document.documentElement.dataset.theme = value
    theme.setAttribute('aria-pressed', String(value === 'dark'))
    preference('theme', value)
  }

  setTheme(preference('theme') === 'dark' ? 'dark' : 'light')
  byId('account').append(theme)
  if (!account) {
    byId('account').append(signIn())
    return
  }
  const logout = node('form')
  logout.method = 'post'
  logout.action = '/signout'
  const submit = node('button', null, 'Sign out')
  submit.type = 'submit'
  logout.append(submit)
  byId('account').append(node('span', 'account-name', account.name), logout)
}

function showRail() {
  byId('rail').hidden = false
  const collections = [
    ['all', 'All canvases'],
    ['owned', 'Owned by me'],
    ['shared', 'Shared with me'],
  ]
  for (const [value, title] of collections) {
    const item = link(title, value === 'all' ? '/workspace' : '/workspace?scope=' + value)
    if (!workspaceId && value === currentScope) item.setAttribute('aria-current', 'page')
    byId('collections').append(item)
  }
  if (!account) {
    byId('workspaces').append(node('p', 'detail-note', sampleWorkspace))
    return
  }
  const add = byId('add-workspace')
  add.hidden = false
  add.addEventListener('click', newWorkspace)
  for (const workspace of workspaces) {
    const item = link(workspace.name, '/workspace/' + encodeURIComponent(workspace.id))
    if (workspaceId === workspace.id) item.setAttribute('aria-current', 'page')
    byId('workspaces').append(item)
  }
  if (!workspaces.length) byId('workspaces').append(node('p', 'detail-note', 'No workspaces yet.'))
}

function cover(item, asDialog = false) {
  const style = item.cover ? ' cover-' + item.cover : ''
  const art = node('div', 'cover' + style + (asDialog ? ' dialog-sample' : ''))
  art.setAttribute('aria-hidden', 'true')
  art.append(node('span', null, item.mark || item.title.slice(0, 1).toUpperCase()))
  return art
}

function sampleDetails(item) {
  const body = node('div')
  body.append(cover(item, true), node('p', 'detail-note', item.description))
  openDialog(item.title, body)
}

function publicationDetails(item) {
  const body = node('div')
  if (!item.content) {
    body.append(node('p', 'detail-note', 'The publisher shared the listing only.'))
  } else {
    const path = '/gallery/' + encodeURIComponent(item.id)
    const actions = node('div', 'action-row')
    actions.append(link('Open preview', '/api/v1' + path + '/preview', 'action action-secondary'))
    body.append(actions, form([], 'Copy to my canvases', async () => goCanvas((await api(path + '/copy', {})).canvas.id)))
  }
  openDialog(item.title, body)
}

function showCard(item) {
  const article = node('article', 'card')
  let open
  if (!account) open = button('', () => sampleDetails(item), '')
  else if (gallery) open = button('', () => publicationDetails(item), '')
  else open = link('', '/canvas/' + encodeURIComponent(item.id))
  const info = node('div', 'card-info')
  const workspace = workspaces.find(entry => entry.id === item.workspace_id)
  const subtitle = !account ? (gallery ? 'Sample design' : roles[item.role] + ' · Sample')
    : gallery ? (item.content ? 'Available to preview and copy' : 'Listing only')
      : [roles[item.role], workspace?.name, item.updated_at ? date.format(item.updated_at) : null].filter(Boolean).join(' · ')
  info.append(node('h2', null, item.title), node('p', null, subtitle))
  open.append(cover(item), info)
  article.append(open)
  return article
}

function showLibrary() {
  const workspace = workspaces.find(entry => entry.id === workspaceId)
  byId('library').hidden = false
  byId('library-kicker').textContent = gallery ? 'Community' : account ? 'Design workspace' : 'Public workspace preview'
  byId('library-title').textContent = gallery ? 'Explore the gallery.' : workspace?.name || 'Your design library.'
  byId('library-intro').textContent = gallery
    ? (account ? 'Browse published designs and copy the ones shared for reuse.' : 'Explore sample designs from the workspace preview.')
    : (account ? 'Find a canvas, pick up where you left off, or start a new design.' : 'Browse sample canvases and try the library controls.')
  if (account && !gallery) byId('library-action').append(button('+ New canvas', newCanvas, 'action action-light'))
  if (!gallery) showRail()
  const savedSort = preference('sort')
  if (savedSort === 'name') sort.value = savedSort
  const layoutControls = document.querySelectorAll('[data-layout]')
  function setLayout(layout) {
    cards.dataset.layout = layout
    for (const control of layoutControls) control.setAttribute('aria-pressed', String(control.dataset.layout === layout))
    preference('layout', layout)
  }
  setLayout(preference('layout') === 'list' ? 'list' : 'grid')
  for (const control of layoutControls) control.addEventListener('click', () => setLayout(control.dataset.layout))

  let generation = 0
  let timeout
  let lastItems
  const status = byId('results-status')
  function draw(items, searchTerm) {
    let results = items.filter(item => gallery || workspaceId || currentScope === 'all' ||
      (currentScope === 'owned') === (item.role === 'owner'))
    if (!account || gallery) results = results.filter(item => item.title.toLowerCase().includes(searchTerm.toLowerCase()))
    if (sort.value === 'name') results = [...results].sort((left, right) => left.title.localeCompare(right.title))
    status.textContent = results.length + (results.length === 1 ? ' result' : ' results')
    cards.replaceChildren(...results.map(showCard))
    if (results.length) return
    const notice = node('div', 'notice')
    notice.append(node('p', null, searchTerm ? 'No designs match your search.' : gallery ? 'No designs have been published yet.' : 'No canvases in this collection yet.'))
    if (searchTerm) notice.append(button('Clear search', () => {
      search.value = ''
      search.focus()
      update()
    }))
    cards.append(notice)
  }

  async function update() {
    const query = search.value.trim()
    const request = ++generation
    status.textContent = 'Loading canvases…'
    lastItems = undefined
    try {
      let items = samples
      if (account && gallery) items = (await api('/gallery')).publications
      else if (account) {
        const path = workspaceId ? '/workspace/' + encodeURIComponent(workspaceId) : '/canvas'
        items = (await api(path + '?q=' + encodeURIComponent(query))).canvases
      }
      if (request !== generation) return
      lastItems = items
      draw(items, query)
    } catch (failure) {
      if (request !== generation) return
      status.textContent = ''
      const notice = node('div', 'notice')
      notice.append(node('p', null, failure.message))
      if (failure.status === 401) notice.append(signIn())
      else if (workspaceId && failure.status === 404) notice.append(link('Show all canvases', '/workspace', 'action action-secondary'))
      else notice.append(button('Try again', update))
      cards.replaceChildren(notice)
    }
  }

  search.addEventListener('input', () => {
    ++generation
    lastItems = undefined
    status.textContent = 'Loading canvases…'
    clearTimeout(timeout)
    timeout = setTimeout(update, 180)
  })
  sort.addEventListener('change', () => {
    preference('sort', sort.value)
    if (lastItems) draw(lastItems, search.value.trim())
  })
  void update()
}

async function showCanvas() {
  const path = '/canvas/' + encodeURIComponent(canvasId)
  const { canvas } = await api(path)
  const edit = canvas.role === 'owner' || canvas.role === 'edit'
  const heading = node('div', 'detail-heading')
  const text = node('div')
  const title = node('h1', 'detail-title', canvas.title)
  text.append(link('← Canvas library', '/workspace', 'breadcrumb'), title)
  const actions = node('div', 'action-row')
  actions.append(button('Duplicate', () => openDialog('Duplicate canvas', form([], 'Create copy', async () =>
    goCanvas((await api(path + '/duplicate', {})).canvas.id)))))
  if (edit) actions.append(button('Rename', () => openDialog('Rename canvas',
    form([labeled('Canvas name', input('title', canvas.title))], 'Save name', async fields => {
      title.textContent = (await api(path, fields)).canvas.title
      canvas.title = title.textContent
      dialog.close()
    }))))
  if (canvas.role === 'owner') actions.append(button('Share', () => shareCanvas(path), 'action'))
  heading.append(text, actions)

  const pages = node('section', 'detail-panel')
  const pageSelect = select('page', canvas.pages.map(page => [page.id, page.title]))
  const preferredPage = new URLSearchParams(location.search).get('page')
  if (canvas.pages.some(page => page.id === preferredPage)) pageSelect.value = preferredPage
  const frames = node('ul', 'detail-list')
  pages.append(node('h2', null, 'Pages and frames'), labeled('Page', pageSelect), frames)
  let pageRequest = 0
  async function readFrames() {
    const request = ++pageRequest
    frames.replaceChildren(node('li', 'detail-note', 'Loading frames…'))
    try {
      const result = await api(path + '/frames?page=' + encodeURIComponent(pageSelect.value))
      if (request !== pageRequest) return
      frames.replaceChildren(...result.frames.map(frame =>
        node('li', null, frame.title + ' · ' + frame.width + ' × ' + frame.height)))
      if (!result.frames.length) frames.append(node('li', 'detail-note', 'This page has no frames.'))
    } catch (failure) {
      if (request !== pageRequest) return
      const row = node('li', 'detail-note', failure.message + ' ')
      row.append(button('Retry', readFrames))
      frames.replaceChildren(row)
    }
  }
  pageSelect.addEventListener('change', readFrames)
  if (edit && canvas.pages.length) pages.append(button('+ Add frame', () => {
    const page = pageSelect.value
    const requestId = crypto.randomUUID()
    openDialog('Add frame', form([labeled('Frame name', input('title', '', 120))], 'Add frame', async fields => {
      await api(path + '/frames', { ...fields, action: 'create', page, requestId })
      dialog.close()
      await readFrames()
    }))
  }))

  const discussion = node('section', 'detail-panel')
  const comments = node('ul', 'detail-list')
  discussion.append(node('h2', null, 'Comments'), comments)
  function commentLine(comment) {
    const row = node('li')
    row.append(node('strong', null, comment.author), node('p', null, comment.body))
    return row
  }
  async function readComments() {
    comments.replaceChildren(node('li', 'detail-note', 'Loading comments…'))
    try {
      const result = await api(path + '/comments')
      comments.replaceChildren(...result.comments.map(comment => {
        const row = commentLine(comment)
        if (comment.replies?.length) {
          const replies = node('ul', 'detail-list')
          replies.append(...comment.replies.map(commentLine))
          row.append(replies)
        }
        return row
      }))
      if (!result.comments.length) comments.append(node('li', 'detail-note', 'No comments yet.'))
    } catch (failure) {
      const row = node('li', 'detail-note', failure.message + ' ')
      row.append(button('Retry', readComments))
      comments.replaceChildren(row)
    }
  }
  if (canvas.role !== 'view') {
    const body = node('textarea')
    body.name = 'body'
    body.required = true
    body.maxLength = 2000
    discussion.append(form([labeled('Add a comment', body)], 'Post comment', async fields => {
      await api(path + '/comments', { ...fields, action: 'add' })
      body.value = ''
      await readComments()
    }))
  }

  const panels = node('div', 'detail-columns')
  panels.append(pages, discussion)
  byId('detail').replaceChildren(heading, panels)
  byId('detail').hidden = false
  await Promise.all([readFrames(), readComments()])
}

function shareCanvas(path) {
  const body = node('div', 'fields')
  const role = select('role', [['view', 'View'], ['comment', 'Comment'], ['edit', 'Edit']])
  const result = node('div')
  result.setAttribute('aria-live', 'polite')
  body.append(node('p', 'detail-note', 'Creating a new link replaces any existing link.'), form([labeled('Link access', role)], 'Create sharing link', async fields => {
    const data = await api(path + '/share', { action: 'generate', ...fields })
    const field = input('share-link', data.link)
    field.readOnly = true
    result.replaceChildren(labeled('Copy this link', field))
    field.select()
  }), result, form([], 'Revoke current link', async () => {
    await api(path + '/share', { action: 'revoke' })
    result.textContent = 'Sharing link revoked.'
  }))
  openDialog('Share canvas', body)
}

async function start() {
  const message = byId('message')
  try {
    account = (await api('/session').catch(error => {
      if (error.status === 401) return { account: null }
      throw error
    })).account
    showAccount()
    document.querySelector(gallery ? '[data-top="gallery"]' : '[data-top="workspace"]').setAttribute('aria-current', 'page')
    if ((workspaceId || canvasId) && !account) {
      message.replaceChildren(node('p', null, 'Sign in to open this private design.'), signIn())
      return
    }
    if (canvasId) await showCanvas()
    else {
      if (account && !gallery) workspaces = (await api('/workspace')).workspaces
      showLibrary()
    }
    message.textContent = ''
  } catch (failure) {
    message.replaceChildren(node('p', null, failure.message), link('Back to canvas library', '/workspace', 'action action-secondary'))
  }
}

void start()
