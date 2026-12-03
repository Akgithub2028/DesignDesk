import type { Canvas, CanvasMember, MemberRole, Page } from './canvases.js'

function escape(value: string) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

const brand = '<a class="brand" href="/"><span class="mark" aria-hidden="true"></span>DesignDesk</a>'

function html(title: string, content: string) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · DesignDesk</title><link href="/assets/app.css" rel="stylesheet"></head>
<body><a class="skip" href="#main">Skip to content</a>${content}</body></html>`
}

function feedback(error?: string) {
  return error ? `<p class="error" role="alert">${escape(error)}</p>` : ''
}

export function authPage(options: {
  signup: boolean, canSignup: boolean, next: string, email?: string, name?: string, error?: string,
}) {
  const { signup, canSignup, next, email, name, error } = options
  const heading = signup ? 'Create your account' : 'Sign in'
  const other = signup ? 'Sign in' : 'Create an account'
  const link = signup ? '/signin' : '/register'
  return html(heading, `<div class="auth-layout">
    <div class="auth-content">${brand}
    <main id="main" class="auth-form">
      <h1>${heading}</h1>
      <p>${signup ? 'Start a private workspace for your designs.' : 'Open your design workspace.'}</p>
      ${feedback(error)}
      <form method="post" action="${signup ? '/register' : '/signin'}">
        <input type="hidden" name="next" value="${escape(next)}">
        ${signup ? `<label>Name<input autocomplete="name" name="name" required maxlength="80" value="${escape(name ?? '')}"></label>` : ''}
        <label>Email<input type="email" autocomplete="username" name="email" required maxlength="254" value="${escape(email ?? '')}"></label>
        <label>Password<input type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" name="password" required ${signup ? 'minlength="12"' : ''}></label>
        ${signup ? '<small>Use at least 12 characters.</small>' : ''}
        <button class="primary" type="submit">${heading}</button>
      </form>
      ${canSignup || signup ? `<a class="switch" href="${link}?next=${encodeURIComponent(next)}">${other}</a>` : ''}
    </main></div>
    <div class="auth-art" aria-hidden="true">
      <div class="art-frame"><div class="art-object"></div><i></i><i></i><i></i><i></i></div>
    </div>
  </div>`)
}

export function verificationSentPage(sent: boolean, error?: string) {
  const title = error ? 'Email delivery unavailable' : 'Check your email'
  const copy = sent
    ? 'Follow the verification link and enter the password you chose at signup.'
    : 'Use the most recent email, or sign in again after a minute to request a new link.'
  return html(title, `<header class="topbar">${brand}</header>
    <main id="main" class="error-page"><h1>${title}</h1>${feedback(error)}<p>${copy}</p>
    <a href="/signin">Back to sign in</a></main>`)
}

export function verificationPage(active: boolean, error?: string) {
  const title = active ? 'Verify your email' : 'Verification link unavailable'
  return html(title, `<header class="topbar">${brand}</header>
    <main id="main" class="auth-form"><h1>${title}</h1>${feedback(error)}
    ${active ? `<p>Enter the password you chose at signup to finish verifying your email.</p>
      <form method="post" action="/verify-email">
        <label>Password<input required type="password" name="password" autocomplete="current-password"></label>
        <button type="submit" class="primary">Verify email</button>
      </form>` : '<p>The link may have expired or already been used.</p>'}
    <a href="/signin">Sign in to request another link</a></main>`)
}

function shell(title: string, name: string, main: string, sidebar = '') {
  return html(title, `
    <header class="topbar">${brand}
      <div class="account"><span>${escape(name)}</span><form method="post" action="/signout"><button type="submit">Sign out</button></form></div>
    </header>
    <div class="workspace">
      <aside><nav aria-label="Workspace"><a href="/">All canvases</a></nav>${sidebar}</aside>
      ${main}
    </div>`)
}

const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' })

export function dashboard(name: string, canvases: Canvas[], query: string, error?: string, pendingTitle = '') {
  return shell('All canvases', name, `<main id="main" class="gallery">
    <div class="title-row"><h1>All canvases</h1><span class="count">${canvases.length === 100 ? '100+' : canvases.length}</span></div>
    <div class="gallery-tools">
      <form method="get" action="/" role="search">
        <label class="sr-only" for="search">Search by canvas title</label>
        <input id="search" placeholder="Search canvases" name="q" type="search" maxlength="120" value="${escape(query)}">
        <button type="submit">Search</button>
      </form>
      <form method="post" action="/canvas">
        <label class="sr-only" for="new-title">New canvas title</label>
        <input id="new-title" placeholder="Canvas title" name="title" required maxlength="120" value="${escape(pendingTitle)}">
        <button class="primary" type="submit">New canvas</button>
      </form>
    </div>
    ${feedback(error)}
    ${canvases.length ? `<ul class="cards">${canvases.map(canvas => `<li><a class="card" href="/canvas/${canvas.id}">
      <div class="thumbnail" aria-hidden="true"><span></span></div><div class="card-meta"><strong>${escape(canvas.title)}</strong>
      <small>${canvas.role === 'owner' ? '' : 'Shared · '}Edited ${date.format(canvas.updated_at)}</small></div></a></li>`).join('')}</ul>`
    : `<div class="empty"><h2>${query ? 'No matching canvases' : 'Your workspace is empty'}</h2>
      ${query ? '<a href="/">Clear search</a>' : '<p>Give your first canvas a title to get started.</p>'}</div>`}
  </main>`)
}

const roleLabels = { owner: 'Owner', view: 'Viewer', comment: 'Commenter', edit: 'Editor' }

function accessPanel(id: string, members: CanvasMember[], open: boolean) {
  const action = `/canvas/${id}/access`
  return `<details class="canvas-access" id="canvas-access"${open ? ' open' : ''}>
    <summary>Manage access</summary>
    <form method="post" action="${action}" class="access-grant">
      <input type="hidden" name="action" value="grant">
      <label>Account email<input type="email" name="email" maxlength="254" required></label>
      <div class="access-role"><label for="access-role">Role</label><select id="access-role" name="role"><option value="view">Viewer</option><option value="comment">Commenter</option><option value="edit">Editor</option></select></div>
      <button type="submit">Save access</button>
    </form>
    ${members.length ? `<ul class="members">${members.map(member => `<li>
      <div><strong>${escape(member.name)}</strong> <span>${roleLabels[member.role]}</span><br><small>${escape(member.email)}</small></div>
      <form method="post" action="${action}">
        <input type="hidden" name="action" value="revoke">
        <input type="hidden" name="member" value="${member.id}">
        <button type="submit" aria-label="Remove access for ${escape(member.email)}">Remove</button>
      </form></li>`).join('')}</ul>` : '<p>No collaborators yet.</p>'}
  </details>`
}

function sharingPanel(id: string, role: MemberRole | null, open: boolean) {
  const action = `/canvas/${id}/share`
  return `<details class="canvas-access" id="canvas-sharing"${open ? ' open' : ''}>
    <summary>Share by link</summary>
    <p>${role ? `Link active · ${roleLabels[role]} for signed-in visitors` : 'Link sharing is off.'}</p>
    <p>Anyone with the link can view the canvas. Existing collaborators keep their assigned role.</p>
    <form method="post" action="${action}" class="access-grant">
      <input type="hidden" name="action" value="generate">
      <div class="access-role"><label for="share-role">Signed-in link role</label>
        <select id="share-role" name="role">
          <option value="view">Viewer</option><option value="comment">Commenter</option><option value="edit">Editor</option>
        </select>
      </div>
      <button type="submit">${role ? 'Replace link' : 'Create link'}</button>
    </form>
    ${role ? `<p>Replacing the link disables the previous URL.</p>
      <form method="post" action="${action}">
        <input type="hidden" name="action" value="revoke">
        <button type="submit">Disable link</button>
      </form>` : ''}
  </details>`
}

export function shareCreatedPage(link: string, canvas: string) {
  return html('Share link created', `<header class="topbar">${brand}</header>
    <main id="main" class="error-page"><h1>Share link created</h1>
      <p>Copy the link before leaving this page.</p>
      <label>Canvas share URL<input readonly value="${escape(link)}"></label>
      <a href="${escape(canvas)}">Back to canvas</a>
    </main>`)
}

export function sharedCanvasPage(canvas: Canvas & { pages: Page[] }, path: string, signedIn: boolean, error?: string) {
  const credential = signedIn ? '<a href="/">My canvases</a>'
    : `<a href="/signin?next=${encodeURIComponent(path)}">Sign in</a>`
  const editor = canvas.role === 'owner' || canvas.role === 'edit'
  return html(canvas.title, `<header class="topbar">${brand}${credential}</header>
    <main id="main" class="canvas">
      <div class="canvas-toolbar">
        <h1>${escape(canvas.title)}</h1>
        ${editor ? `<form method="post" action="${escape(path)}">
          <label class="sr-only" for="shared-title">Canvas title</label>
          <input id="shared-title" name="title" value="${escape(canvas.title)}" required maxlength="120">
          <button type="submit">Save title</button>
        </form>` : `<span>${roleLabels[canvas.role]}</span>`}
      </div>
      ${feedback(error)}
      <div class="board"><div class="blank-frame">${escape(canvas.pages[0]?.title ?? 'Canvas')}</div></div>
    </main>`)
}

export function canvasPage(name: string, canvas: Canvas & { pages: Page[] }, options: {
  error?: string, pendingTitle?: string, members?: CanvasMember[], accessOpen?: boolean,
  shareRole?: MemberRole | null, shareOpen?: boolean,
} = {}) {
  const { error, pendingTitle, members, accessOpen, shareRole, shareOpen } = options
  const sidebar = `<h2>Pages</h2><ul class="pages">${canvas.pages.map(page => `<li>${escape(page.title)}</li>`).join('')}</ul>`
  return shell(canvas.title, name, `<main id="main" class="canvas" aria-label="${escape(canvas.title)}">
    <div class="canvas-toolbar">
      <h1>${escape(canvas.title)}</h1>
      ${canvas.role === 'owner' || canvas.role === 'edit' ? `<form method="post" action="/canvas/${canvas.id}">
        <label class="sr-only" for="canvas-title">Canvas title</label>
        <input id="canvas-title" name="title" value="${escape(pendingTitle ?? canvas.title)}" required maxlength="120">
        <button type="submit">Save title</button>
      </form>` : `<span>${roleLabels[canvas.role]}</span>`}
    </div>
    ${feedback(error)}
    ${members ? accessPanel(canvas.id, members, accessOpen ?? false) : ''}
    ${shareRole !== undefined ? sharingPanel(canvas.id, shareRole, shareOpen ?? false) : ''}
    <div class="board"><div class="blank-frame">${escape(canvas.pages[0]?.title ?? 'Canvas')}</div></div>
  </main>`, sidebar)
}

export function errorPage(title: string, message: string) {
  return html(title, `<header class="topbar">${brand}</header><main id="main" class="error-page">
    <h1>${escape(title)}</h1><p>${escape(message)}</p><a href="/">Back to canvases</a></main>`)
}
