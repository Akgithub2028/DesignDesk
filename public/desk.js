import { announce, api, ask, bindForm, dialog, editedAt, escape, icon, initials, modal, openSettings, setTheme, shortcut } from './desk-ui.js'
import { openEditor } from './desk-editor.js'

const root = document.querySelector('#desk-app')
const mark = '<span class="desk-mark" aria-hidden="true">D</span>'
const path = location.pathname
const params = new URLSearchParams(location.search)

if (root) {
  setTheme(localStorage.getItem('designdesk-theme') || 'system')
  const start = async () => {
    const { account } = await api('/session')
    if (path.startsWith('/canvas/')) await openEditor(root, account, path.split('/')[2])
    else await dashboard(account)
  }
  start().catch(error => {
    if (error.status === 401) location.assign('/signin?next=' + encodeURIComponent(path + location.search))
    else root.innerHTML = `<main id="desk-main" class="loading"><p>${escape(error.message)}</p><a href="/app">All canvases</a></main>`
  })
} else if (document.body.dataset.sharedEvents) {
  const frames = document.querySelectorAll('.shared-frame iframe')
  function fitShared() {
    frames.forEach(frame => {
      const width = Number(frame.getAttribute('width'))
      const height = Number(frame.getAttribute('height'))
      const scale = Math.min(1, (innerWidth - 54) / width, (innerHeight - 210) / height)
      const window = frame.parentElement
      window.style.width = width * scale + 'px'
      window.style.height = height * scale + 'px'
      frame.style.transform = `scale(${scale})`
    })
  }
  fitShared()
  window.addEventListener('resize', fitShared)
  const events = new EventSource(document.body.dataset.sharedEvents)
  events.addEventListener('canvas', event => {
    document.querySelector('[data-shared-title]').textContent = JSON.parse(event.data).title
  })
  events.addEventListener('revoked', () => {
    events.close()
    document.querySelector('.demo-viewport').textContent = 'This canvas is unavailable.'
  })
  events.addEventListener('continue', event => location.assign(JSON.parse(event.data).location))
  addEventListener('pagehide', () => events.close(), { once: true })
} else if (document.body.classList.contains('demo')) {
  const preview = document.querySelector('.demo-frame')
  const reset = document.querySelector('[data-demo-zoom="0"]')
  let zoom = 1
  document.querySelectorAll('[data-demo-zoom]').forEach(button => button.addEventListener('click', () => {
    const step = Number(button.dataset.demoZoom)
    zoom = step ? Math.max(.5, Math.min(2, zoom + step * .15)) : 1
    preview.style.width = `min(${680 * zoom}px, ${76 * zoom}vw)`
    reset.textContent = Math.round(zoom * 100) + '%'
  }))
}

async function dashboard(account) {
  const workspaceId = path.startsWith('/workspace/') ? path.split('/')[2] : null
  const community = path === '/gallery'
  const [{ workspaces }, data] = await Promise.all([
    api('/workspace'),
    api(community ? '/gallery' : workspaceId ? '/workspace/' + workspaceId : '/canvas'),
  ])
  let canvases = data.canvases ?? []
  const publications = data.publications ?? []
  const view = ['owned', 'shared'].includes(params.get('view')) ? params.get('view') : 'all'
  let layout = localStorage.getItem('designdesk-card-layout') === 'list' ? 'list' : 'grid'
  let search = ''
  const firstName = account.name.trim().split(/\s+/u)[0]
  const nav = (id, glyph, label, href) => `<a class="rail-item" data-view="${id}" href="${href}">${icon(glyph)}${escape(label)}</a>`

  root.innerHTML = `<div class="dashboard">
    <aside class="rail" id="desk-rail" aria-label="Workspace navigation">
      <header class="rail-head"><a href="/app" aria-label="DesignDesk home">${mark}</a><div>
        ${shortcut('search', 'Search canvases', 'data-search-toggle')}${shortcut('panel', 'Toggle navigation', 'data-rail-toggle aria-controls="desk-rail" aria-expanded="true"')}
      </div></header>
      <nav>
        ${nav('all', 'grid', 'All canvases', '/app')}
        ${nav('owned', 'user', 'Owned by me', '/app?view=owned')}
        ${nav('shared', 'people', 'Shared with me', '/app?view=shared')}
        <div class="rail-section">Workspaces</div>
        ${workspaces.map(workspace => nav(workspace.id, 'folder', workspace.name, '/workspace/' + workspace.id)).join('')}
        <button type="button" class="rail-item" data-create-workspace>${icon('plus')}Create workspace</button>
        <div class="rail-section">Explore</div>
        ${nav('community', 'globe', 'Community', '/gallery')}
      </nav>
      <button type="button" class="rail-account rail-item" data-settings><span class="avatar">${initials(account.name)}</span><span>${escape(account.name)}</span></button>
    </aside>
    <main id="desk-main" class="dashboard-main">
      <header class="dash-top">
        <div>${shortcut('panel', 'Toggle navigation', 'data-rail-toggle aria-controls="desk-rail" aria-expanded="true"')}
        <form role="search" class="search-box" hidden>${icon('search')}<input type="search" maxlength="120" aria-label="Search canvases" placeholder="Search canvases"></form></div>
        <div>
          ${!community ? `<button type="button" data-import>${icon('import')}Import</button>
          <button type="button" class="primary" data-new>${icon('plus')}New canvas</button>` : ''}
        </div>
      </header>
      ${community || workspaceId ? `<div class="collection-header"><h1>${escape(community ? 'Community' : data.workspace.name)}</h1>
        ${data.workspace && data.workspace.role !== 'member' ? '<button type="button" data-workspace-members>Manage members</button>' : ''}</div>` : `
      <section class="dash-hero" aria-labelledby="desk-heading">
        <div class="wave" aria-hidden="true"></div>
        ${mark}
        <h1 id="desk-heading">What are we designing, <span>${escape(firstName)}?</span></h1>
        <div class="quick-actions">
          <button type="button" data-new>${icon('frame')}Start a canvas</button>
          <button type="button" data-import>${icon('import')}Import a design</button>
          <button type="button" data-create-workspace>${icon('folder')}Create a workspace</button>
          <a class="button" href="/gallery">${icon('globe')}Explore community</a>
        </div>
        <form class="composer" data-composer>
          <label class="visually-hidden" for="canvas-title">Canvas name</label>
          <textarea id="canvas-title" name="title" maxlength="120" placeholder="Name your next canvas…" required rows="2"></textarea>
          <div class="composer-actions"><button type="button" class="quiet" data-import>${icon('import')}Import HTML</button>
          <button type="submit" class="primary composer-submit" aria-label="Create canvas">${icon('arrow')}</button></div>
        </form>
      </section>`}
      <section class="collection" aria-label="${community ? 'Community canvases' : 'Canvases'}">
        <div class="collection-tools">
          <label class="visually-hidden" for="desk-sort">Sort canvases</label>
          <select id="desk-sort"><option value="edited">Last edited</option><option value="name">Name</option></select>
          <div class="segmented">${shortcut('grid', 'Grid view', 'data-layout="grid"')}${shortcut('list', 'List view', 'data-layout="list"')}</div>
        </div>
        <div data-cards></div>
      </section>
    </main>
  </div>`
  const cards = root.querySelector('[data-cards]')
  const searchForm = root.querySelector('.search-box')
  const searchInput = searchForm.querySelector('input')
  const sort = root.querySelector('#desk-sort')
  const current = workspaceId || (community ? 'community' : view)
  root.querySelector(`[data-view="${current}"]`)?.setAttribute('aria-current', 'page')

  function renderCards() {
    const entries = (community ? publications : canvases).filter(item =>
      (!search || item.title.toLowerCase().includes(search.toLowerCase())) &&
      (workspaceId || community || view === 'all' || (view === 'owned') === (item.role === 'owner')))
    if (sort.value === 'name') entries.sort((a, b) => a.title.localeCompare(b.title))
    cards.className = 'canvas-cards ' + layout
    root.querySelectorAll('[data-layout]').forEach(button => button.setAttribute('aria-pressed', button.dataset.layout === layout))
    if (!entries.length) {
      cards.innerHTML = `<div class="empty-collection">${icon(search ? 'search' : 'frame')}<strong>${search ? 'No matching canvases' : community ? 'No published canvases' : 'No canvases yet'}</strong>
        ${!search && !community && view !== 'shared' ? '<button type="button" data-new>New canvas</button>' : ''}</div>`
      return
    }
    cards.innerHTML = entries.map(item => `<article class="canvas-card">
      <${community ? 'button type="button"' : 'a href="/canvas/' + item.id + '"'} class="card-link" ${community ? 'data-publication="' + item.id + '"' : ''}>
        <span class="card-preview">${community && item.content ? `<iframe title="Published preview" loading="lazy" tabindex="-1" sandbox src="/api/v1/gallery/${item.id}/preview"></iframe>`
          : item.preview_frame ? `<iframe title="Canvas preview" loading="lazy" tabindex="-1" sandbox src="/canvas/${item.id}/frames/${item.preview_frame}/preview"></iframe>` : icon('frame')}</span>
        <span class="card-label"><span><strong>${escape(item.title)}</strong><small>${community ? 'Published canvas' : editedAt(item.updated_at)}</small></span>
        ${!community ? `<span class="avatar">${item.role === 'owner' ? initials(account.name) : icon('people')}</span>` : ''}</span>
      </${community ? 'button' : 'a'}>
      ${!community ? shortcut('dots', 'Canvas actions', `data-card-menu="${item.id}"`) : ''}
    </article>`).join('')
  }

  async function create(title, source) {
    const { canvas } = await api('/canvas', { title, workspaceId })
    if (source !== undefined) {
      try {
        await api('/canvas/' + canvas.id + '/frames', { action: 'create', page: canvas.pages[0].id, title, source, width: 720, height: 480 })
      } catch (error) {
        // The canvas already exists. Keep the import form open with a way to recover it.
        const link = document.createElement('a')
        link.href = '/canvas/' + canvas.id
        link.textContent = 'Open created canvas'
        dialog.querySelector('form').after(link)
        throw error
      }
    }
    location.assign('/canvas/' + canvas.id)
  }

  async function canvasActions(id) {
    const canvas = canvases.find(item => item.id === id)
    modal(canvas.title, `<div class="stack"><a class="button" href="/canvas/${id}">Open canvas</a><button type="button" data-duplicate>Duplicate</button>
      ${canvas.role === 'owner' || canvas.role === 'edit' ? '<button type="button" data-rename>Rename</button>' : ''}
      ${canvas.role === 'owner' ? '<button type="button" data-move>Move to workspace</button><button type="button" class="danger" data-delete>Delete canvas</button>' : ''}</div>`)
    dialog.querySelector('[data-duplicate]').onclick = () => run(api('/canvas/' + id + '/duplicate', {}).then(result => {
      location.assign('/canvas/' + result.canvas.id)
    }))
    dialog.querySelector('[data-rename]')?.addEventListener('click', () => ask('Rename canvas', 'Name', canvas.title, async title => {
      const result = await api('/canvas/' + id, { title })
      canvases = canvases.map(item => item.id === id ? { ...item, ...result.canvas } : item)
      renderCards()
    }))
    dialog.querySelector('[data-delete]')?.addEventListener('click', () => {
      modal('Delete canvas?', `<p>“${escape(canvas.title)}” and its pages will be removed.</p><form><button type="submit" class="danger">Delete canvas</button></form>`)
      bindForm(dialog, async () => {
        await api('/canvas/' + id + '/delete', { confirm: 'delete' })
        canvases = canvases.filter(item => item.id !== id)
        renderCards()
        dialog.close()
      })
    })
    dialog.querySelector('[data-move]')?.addEventListener('click', () => {
      modal('Move canvas', `<form><label>Workspace<select name="workspaceId"><option value="">Personal</option>${workspaces.map(workspace =>
        `<option value="${workspace.id}" ${canvas.workspace_id === workspace.id ? 'selected' : ''}>${escape(workspace.name)}</option>`).join('')}</select></label>
        <button type="submit" class="primary">Move canvas</button></form>`)
      bindForm(dialog, async fields => {
        await api('/canvas/' + id + '/move', fields)
        location.reload()
      })
    })
  }

  const run = promise => promise.catch(error => announce(error.message))
  const railMedia = matchMedia('(max-width: 740px)')
  const setRailExpanded = () => {
    const toggled = root.querySelector('.dashboard').classList.contains('rail-toggled')
    root.querySelectorAll('[data-rail-toggle]').forEach(toggle => toggle.setAttribute('aria-expanded', String(railMedia.matches ? toggled : !toggled)))
  }
  setRailExpanded()
  railMedia.addEventListener('change', setRailExpanded)
  root.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    if (button.hasAttribute('data-new')) ask('New canvas', 'Name', 'Untitled canvas', create)
    if (button.hasAttribute('data-create-workspace')) ask('Create workspace', 'Name', '', async name => {
      const { workspace } = await api('/workspace', { name })
      location.assign('/workspace/' + workspace.id)
    })
    if (button.hasAttribute('data-settings')) openSettings(account)
    if (button.hasAttribute('data-rail-toggle')) {
      root.querySelector('.dashboard').classList.toggle('rail-toggled')
      setRailExpanded()
    }
    if (button.hasAttribute('data-search-toggle')) {
      searchForm.hidden = !searchForm.hidden
      if (!searchForm.hidden) {
        if (railMedia.matches) {
          root.querySelector('.dashboard').classList.remove('rail-toggled')
          setRailExpanded()
        }
        searchInput.focus()
      } else {
        searchInput.value = ''
        search = ''
        renderCards()
      }
    }
    if (button.dataset.layout) {
      layout = button.dataset.layout
      localStorage.setItem('designdesk-card-layout', layout)
      renderCards()
    }
    if (button.dataset.cardMenu) run(canvasActions(button.dataset.cardMenu))
    if (button.dataset.publication) {
      const id = button.dataset.publication
      const publication = publications.find(item => item.id === id)
      if (!publication.content) {
        modal(publication.title, '<p>The owner published the title only.</p>')
        return
      }
      modal(publication.title, `<iframe class="gallery-preview" title="Published preview" sandbox src="/api/v1/gallery/${id}/preview"></iframe>
        <form><button type="submit" class="primary">Copy canvas</button></form>`)
      bindForm(dialog, async () => {
        const { canvas } = await api('/gallery/' + id + '/copy', {})
        location.assign('/canvas/' + canvas.id)
      })
    }
    if (button.hasAttribute('data-workspace-members')) run(workspaceMembers(workspaceId, data.workspace.role))
    if (button.hasAttribute('data-import')) {
      modal('Import a design', '<form><label>HTML file<input name="file" type="file" accept=".html,.htm,text/html" required></label><button type="submit" class="primary">Import canvas</button></form>')
      bindForm(dialog, async () => {
        const file = dialog.querySelector('input').files[0]
        if (file.size > 24 * 1024) throw new Error('Choose an HTML file smaller than 24 KiB.')
        await create(file.name.replace(/\.html?$/i, '').slice(0, 120) || 'Imported design', await file.text())
      })
    }
  })
  searchForm.addEventListener('submit', event => event.preventDefault())
  searchInput.addEventListener('input', () => { search = searchInput.value.trim(); renderCards() })
  sort.addEventListener('change', renderCards)
  const composer = root.querySelector('[data-composer]')
  if (composer) bindForm(composer.parentElement, fields => create(fields.title))
  renderCards()
}

async function workspaceMembers(id, role) {
  const { members, invitations } = await api('/workspace/' + id + '/members')
  modal('Workspace members', `<ul class="plain-list">${[...members, ...invitations].map(member =>
    `<li><span>${escape(member.name || member.email)}</span><small>${escape(member.role)}${member.id ? '' : ' · invited'}</small></li>`).join('')}</ul>
    <form><label>Email<input name="email" type="email" required></label><label>Role<select name="role"><option value="member">Member</option>${role === 'owner' ? '<option value="admin">Admin</option>' : ''}</select></label>
    <button type="submit" value="invite" class="primary">Invite</button><button type="submit" value="remove">Remove access</button></form>`)
  bindForm(dialog, async (fields, action) => {
    await api('/workspace/' + id + '/members', { ...fields, action })
    await workspaceMembers(id, role)
  })
}
