import type { InstancePolicy } from './instance-settings.js'
import type { AdminOverview } from './instance-admin.js'
import type { WorkspaceBillingSummary } from './workspace-billing.js'
import type { frameHistory } from './frame-history.js'
import { taskSpecialists } from './task-context.js'
import type { taskSkills } from './task-context.js'
import { modelProviders } from './model-accounts.js'
import type { createModelAccounts } from './model-accounts.js'
import type { createIntegrations } from './integrations.js'
import type { createImageTools } from './image-tools.js'
import type { createLinearDelegation } from './linear-delegation.js'
import type { createMetaCreatives } from './meta-creatives.js'
import type { SlackDeliveryStatus } from './slack-delegation.js'
import type { createRepositoryImport } from './repository-import.js'
import type { createDesignTasks } from './design-tasks.js'
import type { memoryHistory, readMemory } from './design-memory.js'
import type { listMedia } from './frame-media.js'
import type { readComponents } from './components.js'
import type { readSystem } from './design-system.js'
import type { listLibraries } from './libraries.js'
import { createHash, randomUUID } from 'node:crypto'
import { appearance, t } from './experience.js'
import { frameLayers, layerBounds, layerOverlay, layerSelectionBounds } from './layers.js'
import { designRevision } from './live-canvas.js'
import type { Layer } from './layers.js'
import type { Guide } from './guides.js'
import type { Frame, FrameSummary } from './frames.js'
import type { Publication } from './gallery.js'
import type { readPrototype } from './prototypes.js'
import { canComment } from './comments.js'
import type { CanvasComment, taskComment } from './comments.js'
import type { DiscoveryView } from './discovery.js'
import type { Canvas, CanvasMember, MemberRole, Page } from './canvases.js'
import type { Workspace, WorkspaceInvite, WorkspaceMember } from './workspaces.js'
import { webhookEvents } from './webhooks.js'
import type { createWebhooks } from './webhooks.js'
import type { previewStorybook, syncStorybook } from './storybook.js'
import type { createAutomations } from './automations.js'

function escape(value: string) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

const brand = '<a class="brand" href="/"><span class="mark" aria-hidden="true"></span>DesignDesk</a>'

function html(title: string, content: string) {
  return `<!doctype html>
<html lang="${appearance().locale}" data-theme="${appearance().theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · DesignDesk</title><link href="/assets/app.css" rel="stylesheet"></head>
<body><a class="skip" href="#main">${t('Skip to content')}</a>${content}</body></html>`
}

function feedback(error?: string) {
  return error ? `<p class="error" role="alert">${escape(error)}</p>` : ''
}

export function authPage(options: {
  signup: boolean, canSignup: boolean, inviteRequired?: boolean, workspaceStyle?: boolean, canReset: boolean, canUseOidc: boolean, next: string, email?: string, name?: string, error?: string,
}) {
  const { signup, canSignup, inviteRequired, canReset, canUseOidc, next, email, name, error } = options
  const heading = signup ? 'Create your account' : 'Sign in'
  const other = signup ? 'Sign in' : 'Create an account'
  const link = signup ? '/signin' : '/register'
  const form = `      ${signup && inviteRequired ? '<p>Use the email address on your invitation. This pilot has no email password recovery.</p>' : ''}
      ${feedback(error)}
      <form method="post" action="${signup ? '/register' : '/signin'}">
        <input type="hidden" name="next" value="${escape(next)}">
        ${signup ? `<label>Name<input autocomplete="name" name="name" required maxlength="80" value="${escape(name ?? '')}"></label>` : ''}
        <label>Email<input type="email" autocomplete="username" name="email" placeholder="you@example.com" required maxlength="254" value="${escape(email ?? '')}"></label>
        <label>Password<input type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" name="password" placeholder="••••••••" required ${signup ? 'minlength="12"' : ''}></label>
        ${signup ? '<small>Use at least 12 characters.</small>' : ''}
        ${signup && inviteRequired ? '<label>Invitation code<input type="password" name="invitation" autocomplete="off" required minlength="64" maxlength="64" spellcheck="false"></label>' : ''}
        <button class="primary" type="submit">${signup && options.workspaceStyle ? 'Create account' : heading}</button>
      </form>
      ${!signup && canUseOidc ? `<form method="post" action="/auth/oidc">
        <input type="hidden" name="next" value="${escape(next)}">
        <button type="submit">Sign in with identity provider</button>
      </form>` : ''}
      ${canSignup || signup ? `<a class="switch" href="${link}?next=${encodeURIComponent(next)}">${other}</a>` : ''}
      ${!signup && canReset ? '<a class="switch" href="/forgot-password">Forgot password?</a>' : ''}
`
  if (options.workspaceStyle) {
    const shared = next.startsWith('/share/')
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${heading} · DesignDesk</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/desk.css"></head>
<body class="desk auth-screen${shared ? ' auth-shared' : ''}">
${shared ? '<div class="auth-background" aria-hidden="true"><div class="sample-art"></div></div>' : ''}
<main id="main" class="dialog auth-sheet">
${shared ? `<a href="${escape(next)}" class="auth-close" aria-label="Close">×</a>`
  : '<a class="auth-identity" href="/"><span class="desk-mark" aria-hidden="true">D</span>DesignDesk</a>'}
<h1>${signup ? "Create your account." : "Welcome back."}</h1>${form}</main></body></html>`
  }
  return html(heading, `<div class="auth-layout">
    <div class="auth-content">${brand}
    <main id="main" class="auth-form">
      <h1>${heading}</h1>
      <p>${signup ? 'Start a private workspace for your designs.' : 'Open your design workspace.'}</p>
      ${form}
    </main></div>
    <div class="auth-art" aria-hidden="true">
      <div class="art-frame"><div class="art-object"></div><i></i><i></i><i></i><i></i></div>
    </div>
  </div>`)
}

export function integrationsPage(name: string, connections: ReturnType<ReturnType<typeof createIntegrations>['list']>,
  linear: ReturnType<ReturnType<typeof createLinearDelegation>['list']>,
  issue?: { identifier: string, title: string, url: string, description: string }) {
  return shell('Provider connections', name, `<main id="main" class="gallery">
    <h1>Provider connections</h1><a href="/account">Back to account</a>
    ${connections.map(item => `<section class="canvas-access"><h2>${escape(item.label)}</h2>
      <p>${item.connected && item.account ? `Connected as ${escape(item.account.name)}${item.account.workspace ? ` · ${escape(item.account.workspace)}` : ''}`
        : item.enabled ? item.account ? 'Reconnect to restore access.' : 'Disconnected.' : 'Unavailable on this instance.'}</p>
      ${item.enabled || item.account ? `<form method="post" action="/account/integrations">
        <input type="hidden" name="provider" value="${item.provider}">
        ${item.enabled ? `<button name="action" value="connect">${item.connected ? 'Connect a different account' : 'Connect'}</button>` : ''}
        ${item.account ? '<button name="action" value="disconnect">Disconnect</button>' : ''}
      </form>` : ''}</section>`).join('')}
    ${connections.some(connection => connection.provider === 'linear' && connection.connected) ? `<section class="canvas-access">
      <h2>Linear issues and delegation</h2>
      <form method="post" action="/account/integrations/linear">
        <label>Issue ID or identifier <input name="issue" maxlength="36" required placeholder="DES-42"></label>
        <button name="action" value="issue">Find issue</button>
      </form>
      ${issue ? `<p><a href="${escape(issue.url)}">${escape(issue.identifier)} ${escape(issue.title)}</a></p>
        ${issue.description ? `<p>${escape(issue.description)}</p>` : ''}` : ''}
      ${linear.webhook ? `<form method="post" action="/account/integrations/linear">
        <label>Team ID <input name="team" maxlength="36" required value="${escape(linear.team?.id ?? '')}"></label>
        <button name="action" value="select-team">Allow delegation</button>
        ${linear.team ? '<button name="action" value="clear-team" formnovalidate>Remove team access</button>' : ''}
      </form>` : ''}
      ${linear.team ? `<p>Delegations from your Linear account in ${escape(linear.team.name)} can create private design canvases.</p>` : ''}
    </section>` : ''}
    ${linear.recent.length ? `<section class="canvas-access"><h2>Recent Linear designs</h2><ul>${linear.recent.map(run => `<li>
      <a href="${escape(run.issue.url)}">${escape(run.issue.identifier)}</a> · ${escape(run.state)}
      ${run.canvas ? `<a href="/canvas/${escape(run.canvas)}">Open design</a>` : ''}
      ${run.delivery ? ` · Linear reply ${escape(String(run.delivery))}` : ''}</li>`).join('')}</ul></section>` : ''}
  </main>`)
}

export function identityPage(name: string, email: string, hasAvatar: boolean, canUseOidc: boolean, canChangeEmail: boolean, sent: boolean, canDigest = false, digest = false) {
  return html('Account', `<header class="topbar">${brand}</header>
    <main id="main" class="auth-form"><h1>Account</h1><p>${escape(email)}</p><a href="/account/models">Model accounts</a>
    <a href="/account/integrations">Provider connections</a>
    <form method="post" action="/account">
      <input type="hidden" name="action" value="profile">
      <label>Name<input name="name" value="${escape(name)}" maxlength="80" required></label>
      <button type="submit">Save name</button>
    </form>
    ${hasAvatar ? `<img src="/account/avatar" alt="Your avatar" width="64" height="64">
      <form method="post" action="/account"><input type="hidden" name="action" value="remove-avatar">
        <button type="submit">Remove avatar</button>
      </form>` : ''}
    <form method="post" action="/account/avatar" enctype="multipart/form-data">
      <label>Avatar PNG<input name="avatar" type="file" accept="image/png" required></label>
      <small>Up to 128 KiB and 512 by 512 pixels.</small>
      <button type="submit">Save avatar</button>
    </form>
    ${sent ? '<p role="status">Check your new mailbox to confirm the change.</p>' : ''}
    ${canChangeEmail ? `<form method="post" action="/account">
      <input type="hidden" name="action" value="email">
      <label>New email<input type="email" name="email" maxlength="254" required></label>
      <label>Current password<input name="password" type="password" autocomplete="current-password" required></label>
      <button type="submit">Send email confirmation</button>
    </form>` : ''}

    ${canUseOidc ? `<form method="post" action="/auth/oidc">
      <input type="hidden" name="action" value="link">
      <label>Current password<input name="password" type="password" autocomplete="current-password" required></label>
      <button class="primary" type="submit">Connect identity provider</button>
    </form>` : ''}
    <details><summary>Delete account</summary>
      <p>Private canvases will be deleted. Canvases and workspaces with other members will transfer to an eligible collaborator. Existing share links on transferred canvases will expire.</p>
      <form method="post" action="/account">
        <input type="hidden" name="action" value="delete">
        <label>Current password<input name="password" type="password" autocomplete="current-password" required></label>
        <label>Type delete to confirm<input name="confirm" required></label>
        <button type="submit">Delete account permanently</button>
      </form>
    </details>
    <a href="/">Back to canvases</a>  ${canDigest ? `<section><h2>Notifications</h2><form method="post" action="/account">
        <label><input type="checkbox" name="enabled"${digest ? ' checked' : ''}> Email me a digest of missed comments</label>
        <button name="action" value="comment-digest">Save notification preference</button>
      </form></section>` : ''}
      <section><h2>${t('Appearance')}</h2><form method="post" action="/account">
      <label>${t('Theme')}<select name="theme">${(['system', 'light', 'dark'] as const).map(theme =>
        `<option value="${theme}"${appearance().theme === theme ? ' selected' : ''}>${t({ system: 'System', light: 'Light', dark: 'Dark' }[theme])}</option>`).join('')}</select></label>
      <label>${t('Language')}<select name="locale"><option value="en"${appearance().locale === 'en' ? ' selected' : ''}>English</option>
        <option value="pt-BR"${appearance().locale === 'pt-BR' ? ' selected' : ''}>Português do Brasil</option></select></label>
      <button name="action" value="appearance">${t('Save appearance')}</button></form></section>
    </main>`)
}

export function nativeSignInPage(email: string, approved = false, error?: string) {
  return html('Connect native client', `<header class="topbar">${brand}</header>
    <main id="main" class="auth-form"><h1>Connect native client</h1>
      ${approved ? '<p role="status">Client approved. Return to the app that displayed your code.</p>' : `
      <p>Connect a client as ${escape(email)}. Enter the code shown in the app you opened and approve the access it needs.</p>
      ${feedback(error)}
      <form method="post" action="/native/signin">
        <label>Client code<input name="code" maxlength="10" autocapitalize="characters" autocomplete="off" required></label>
        <label>Current password<input name="password" type="password" autocomplete="current-password" required></label>
        <label>Approve up to<select name="access">
          <option value="browse">Find canvases and open editor previews</option>
          <option value="read">Also read frames and comments</option>
          <option value="edit">Also edit frames and post comments</option>
        </select></label>
        <button class="primary" type="submit">Approve client</button>
      </form>`}
      <a href="/">Back to canvases</a>
    </main>`)
}

export function confirmEmailPage(email: string | undefined) {
  return html('Confirm email change', `<header class="topbar">${brand}</header>
    <main id="main" class="auth-form"><h1>Confirm email change</h1>
    ${email ? `<p>Change your account email to ${escape(email)}.</p>
      <form method="post" action="/account/confirm-email">
        <label>Current password<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="primary" type="submit">Confirm email change</button>
      </form>` : '<p>This email change link is unavailable.</p>'}
    <a href="/account">Back to account</a></main>`)
}

export function passwordRecoveryPage(sent: boolean) {
  const title = sent ? 'Check your email' : 'Forgot your password?'
  return html(title, `<header class="topbar">${brand}</header>
    <main id="main" class="auth-form"><h1>${title}</h1>
    ${sent ? '<p>If the address belongs to an eligible account, a reset link will arrive shortly.</p><a href="/forgot-password">Request another link</a>' : `
      <form method="post" action="/forgot-password">
        <label>Email<input required type="email" name="email" maxlength="254" autocomplete="username"></label>
        <button class="primary" type="submit">Send reset link</button>
      </form>`}
      <a href="/signin">Back to sign in</a>
    </main>`)
}

export function passwordResetPage(active: boolean, error?: string) {
  const title = active ? 'Choose a new password' : 'Password reset link unavailable'
  return html(title, `<header class="topbar">${brand}</header>
    <main id="main" class="auth-form"><h1>${title}</h1>${feedback(error)}
    ${active ? `<form method="post" action="/reset-password">
      <label>New password<input required type="password" name="password" minlength="12" autocomplete="new-password"></label>
      <small>Use at least 12 characters.</small>
      <button class="primary" type="submit">Reset password</button>
    </form>` : '<p>The link may have expired or already been used.</p><a href="/forgot-password">Request another link</a>'}
    </main>`)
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
      <div class="account"><a href="/account">${escape(name)}</a><form method="post" action="/signout"><button type="submit">${t('Sign out')}</button></form></div>
    </header>
    <div class="workspace">
      <aside><nav aria-label="${t('Workspace')}"><a href="/">${t('All canvases')}</a><a href="/workspace">${t('Workspaces')}</a><a href="/gallery">${t('Gallery')}</a></nav>${sidebar}</aside>
      ${main}
    </div>`)
}

const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' })

export function dashboard(name: string, canvases: Canvas[], view: DiscoveryView, teams: Workspace[], error?: string, pendingTitle = '', experience?: { welcome: boolean, received: boolean }) {
  const selected = (value: string, active: string) => value === active ? ' selected' : ''
  const filtered = view.query || view.ownership !== 'all' || view.workspace !== 'all'
  return shell('All canvases', name, `<main id="main" class="gallery">
    <div class="title-row"><h1>${t('All canvases')}</h1><span class="count">${canvases.length === 100 ? '100+' : canvases.length}</span></div>
    ${experience?.welcome ? `<section class="canvas-access"><h2>${t('Welcome to DesignDesk')}</h2>
      <form method="post" action="/welcome"><button name="action" value="starter">${t('Explore a starter canvas')}</button>
        <button name="action" value="dismiss">${t('Dismiss welcome')}</button></form>
    </section>` : ''}
    ${experience?.received ? '<p role="status">Feedback received.</p>' : ''}
    ${experience ? `<details class="canvas-access"><summary>${t('Product feedback')}</summary>
      <form method="post" action="/feedback"><input type="hidden" name="id" value="${randomUUID()}">
        <label>Category<select name="category"><option value="idea">Idea</option><option value="problem">Problem</option><option value="other">Other</option></select></label>
        <label>Feedback<textarea name="body" required maxlength="2000"></textarea></label>
        <button type="submit">Send feedback</button>
      </form></details>` : ''}
    <div class="gallery-tools">
      <form class="discovery-filters" method="get" action="/" role="search">
        <label>${t('Search by canvas title')}<input placeholder="${t('Search canvases')}" name="q" type="search" maxlength="120" value="${escape(view.query)}"></label>
        <div class="filter-select"><label for="discovery-ownership">${t('Ownership')}</label><select id="discovery-ownership" name="ownership">
          <option value="all"${selected('all', view.ownership)}>${t('Any owner')}</option>
          <option value="owned"${selected('owned', view.ownership)}>${t('Owned by me')}</option>
          <option value="shared"${selected('shared', view.ownership)}>${t('Shared with me')}</option>
        </select></div>
        <div class="filter-select"><label for="discovery-workspace">${t('Workspace')}</label><select id="discovery-workspace" name="workspace">
          <option value="all"${selected('all', view.workspace)}>${t('All workspaces')}</option>
          <option value="personal"${selected('personal', view.workspace)}>${t('Personal canvases')}</option>
          ${teams.map(team => `<option value="${team.id}"${selected(team.id, view.workspace)}>${escape(team.name)}</option>`).join('')}
        </select></div>
        <div class="filter-select"><label for="discovery-sort">${t('Sort')}</label><select id="discovery-sort" name="sort">
          <option value="recent"${selected('recent', view.sort)}>${t('Recently edited')}</option>
          <option value="title"${selected('title', view.sort)}>${t('Title')}</option>
        </select></div>
        <div class="filter-select"><label for="discovery-layout">${t('View')}</label><select id="discovery-layout" name="layout">
          <option value="grid"${selected('grid', view.layout)}>${t('Grid')}</option>
          <option value="list"${selected('list', view.layout)}>${t('List')}</option>
        </select></div>
        <div class="discovery-actions"><button type="submit">${t('Search')}</button>
          <button type="submit" formmethod="post" formaction="/preferences/discovery">${t('Save view preference')}</button></div>
      </form>
      <form method="post" action="/canvas">
        <label class="sr-only" for="new-title">${t('New canvas title')}</label>
        <input id="new-title" placeholder="${t('Canvas title')}" name="title" required maxlength="120" value="${escape(pendingTitle)}">
        <button class="primary" type="submit">${t('New canvas')}</button>
      </form>
    </div>
    ${feedback(error)}
    ${view.workspaceUnavailable ? '<p role="status">That workspace is unavailable. Showing results across your accessible canvases.</p>' : ''}
    ${canvases.length ? `<ul class="cards${view.layout === 'list' ? ' cards-list' : ''}">${canvases.map(canvas => `<li><a class="card" href="/canvas/${canvas.id}">
      <div class="thumbnail" aria-hidden="true"><span></span></div><div class="card-meta"><strong>${escape(canvas.title)}</strong>
      <small>${canvas.role === 'owner' ? '' : 'Shared · '}Edited ${date.format(canvas.updated_at)}</small></div></a>
      ${canvas.role === 'owner' || canvas.role === 'edit' ?
        `<a href="/canvas/${canvas.id}/design-tasks" aria-label="Design tasks for ${escape(canvas.title)}">Design tasks</a>` : ''}</li>`).join('')}</ul>`
    : `<div class="empty"><h2>${filtered ? 'No matching canvases' : 'Your workspace is empty'}</h2>
      ${filtered ? '<a href="/">Clear filters</a>' : '<p>Give your first canvas a title to get started.</p>'}</div>`}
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

export function shareCreatedPage(link: string, canvas: string, label = 'Canvas share') {
  const heading = label === 'Canvas share' ? 'Share link created' : `${label} link created`
  return html(heading, `<header class="topbar">${brand}</header>
    <main id="main" class="error-page"><h1>${escape(heading)}</h1>
      <p>Copy the link before leaving this page.</p>
      <label>${escape(label)} URL<input readonly value="${escape(link)}"></label>
      <a href="${escape(canvas)}">Back to canvas</a>
    </main>`)
}

function commentPanel(canvas: Canvas, path: string, comments: CanvasComment[],
  target?: { page: string, frame?: string, layer?: string }) {
  const action = escape(path) + '/comments'
  const mayPost = canComment(canvas.role)
  const delegate = (comment: number) => path.startsWith('/canvas/') && (canvas.role === 'owner' || canvas.role === 'edit')
    ? `<a href="${escape(path)}/design-tasks?comment=${comment}">Start task from comment</a>` : ''
  const mention = '<label>Mention collaborator by email<input type="email" name="mention" maxlength="254"></label>'
  const attribution = (comment: Pick<CanvasComment, 'author' | 'mention' | 'createdAt' | 'body'>) =>
    `<strong>${escape(comment.author)}</strong>${comment.createdAt ? ` <time datetime="${new Date(comment.createdAt).toISOString()}">${escape(new Date(comment.createdAt).toLocaleString('en-GB', { timeZone: 'UTC' }))} UTC</time>` : ''}
      <p>${escape(comment.body)}</p>${comment.mention ? `<p>Mentioned ${escape(comment.mention)}</p>` : ''}`
  return `<section class="canvas-access" id="comments"><h2>${t('Comments')}</h2>
    ${mayPost ? `<form method="post" action="${action}">
      ${target ? `<input type="hidden" name="page" value="${escape(target.page)}">${target.frame ? `<input type="hidden" name="frame" value="${escape(target.frame)}">` : ''}${target.layer ? `<input type="hidden" name="layer" value="${escape(target.layer)}">` : ''}` : ''}
      ${target && !target.frame && !target.layer ? `<details><summary>Pin coordinates</summary>
        <label>Pin X<input type="number" name="x" min="-16384" max="16384" step="any"></label>
        <label>Pin Y<input type="number" name="y" min="-16384" max="16384" step="any"></label>
      </details>` : ''}
      <label>Comment<textarea name="body" maxlength="2000" required></textarea></label>
      ${mention}<button type="submit">${t('Post comment')}</button>
    </form>` : ''}
    ${comments.length ? `<ul>${comments.map(comment => `<li id="thread-${comment.id}">${attribution(comment)}
      <a href="${escape(path)}#thread-${comment.id}">Thread link</a>
      ${delegate(comment.id)}
      ${comment.anchor && path.startsWith('/canvas/') ? `<a href="${escape(path + comment.anchor)}">Go to design</a>` : ''}
      ${comment.anchorMissing ? '<p>The original design target is unavailable.</p>' : ''}
      ${comment.resolved ? '<p>Resolved</p>' : ''}
      ${comment.replies.length ? `<ul>${comment.replies.map(reply => '<li>' + attribution(reply) + delegate(reply.id) + '</li>').join('')}</ul>` : ''}
      ${mayPost && !comment.resolved ? `<form method="post" action="${action}">
        <input type="hidden" name="thread" value="${comment.id}">
        <label>Reply<textarea name="body" maxlength="2000" required></textarea></label>${mention}
        <button name="action" value="reply">Post reply</button>
      </form>` : ''}
      ${comment.canResolve ? `<form method="post" action="${action}">
        <input type="hidden" name="thread" value="${comment.id}">
        <button name="action" value="${comment.resolved ? 'reopen' : 'resolve'}">${comment.resolved ? 'Reopen thread' : 'Resolve thread'}</button>
      </form>` : ''}
    </li>`).join('')}</ul>` : '<p>No comments yet.</p>'}
  </section>`
}

export function prototypePage(canvas: Canvas & { pages: Page[] }, flow: ReturnType<typeof readPrototype>,
  editing: boolean, editable: boolean, selection: string | null) {
  const canvasPath = '/canvas/' + canvas.id
  const path = canvasPath + '/prototype'
  const current = flow.hotspots.find(item => item.id === selection)
  const frameOptions = (selected: string | null | undefined) => flow.screens.map(frame =>
    `<option value="${frame.id}"${selected === frame.id ? ' selected' : ''}>${escape(frame.title)}</option>`).join('')
  const revision = `<input type="hidden" name="revision" value="${flow.revision}">`
  const options = (values: string[], selected?: string) => values.map(value =>
    `<option value="${value}"${value === selected ? ' selected' : ''}>${value}</option>`).join('')
  return html(canvas.title + ' prototype', `<header class="topbar">${brand}<a href="${canvasPath}">Back to canvas</a></header>
    <main id="main" class="canvas">
      <h1>${escape(canvas.title)} prototype</h1>
      ${editable ? `<a href="${path}${editing ? '' : '?edit=1'}">${editing ? 'Play prototype' : 'Edit prototype'}</a>` : ''}
      ${editing ? `
        <section class="canvas-access"><h2>Flow start</h2>
          ${canvas.pages.map(page => `<form action="${path}" method="post">
            ${revision}<input type="hidden" name="page" value="${page.id}">
            <label>${escape(page.title)} start<select required name="frame">${flow.screens.filter(frame => frame.page === page.id).map(frame =>
              `<option value="${frame.id}"${frame.id === flow.starts[page.id] ? ' selected' : ''}>${escape(frame.title)}</option>`).join('')}</select></label>
            <button name="operation" value="start">Save start</button>
          </form>`).join('')}
        </section>
        <section class="canvas-access"><h2>Hotspots</h2>
          <ul>${flow.hotspots.map(item => `<li><a href="${path}?edit=1&amp;hotspot=${item.id}">${escape(item.label)}</a>
            ${item.broken ? '<strong> Broken connection</strong>' : ''}
            <form action="${path}" method="post">${revision}<input type="hidden" name="id" value="${item.id}">
              <button name="operation" value="remove">Remove hotspot</button></form></li>`).join('')}</ul>
          <form action="${path}" method="post">
            ${revision}${current ? `<input type="hidden" name="id" value="${current.id}">` : ''}
            <label>Label<input required maxlength="80" name="label" value="${escape(current?.label ?? '')}"></label>
            <label>Source frame<select name="frame" required>${frameOptions(current?.frame)}</select></label>
            <label>Layer ID (optional)<input name="layer" value="${escape(current?.layer ?? '')}"></label>
            <label>Trigger<select name="trigger">${options(['click', 'key', 'delay'], current?.trigger)}</select></label>
            <label>Key<input maxlength="1" name="key" value="${escape(current?.key ?? '')}"></label>
            <label>Delay in milliseconds<input type="number" min="100" max="10000" name="delay" value="${current?.delay || 500}"></label>
            <label>Transition<select name="transition">${options(['instant', 'fade'], current?.transition)}</select></label>
            <label>Action<select name="action">${options(['navigate', 'overlay', 'back', 'close', 'link', 'scroll'], current?.action)}</select></label>
            <label>Destination frame<select name="target"><option value="">None</option>${frameOptions(current?.target)}</select></label>
            <label>External HTTPS URL<input type="url" name="url" value="${escape(current?.url ?? '')}"></label>
            <label><input type="checkbox" name="dismiss"${current?.dismiss ? ' checked' : ''}> Click outside to close overlay</label>
            <button name="operation" value="hotspot">${current ? 'Save hotspot' : 'Add hotspot'}</button>
          </form>
        </section>` : `
        <section data-prototype="${canvas.id}" data-page="${escape(flow.screens.find(frame => frame.id === flow.start)?.page ?? '')}">
          <p role="status" data-prototype-status></p>
          <div data-prototype-tools>
            <button type="button" data-prototype-back>Back</button>
            <label>Frame<select data-prototype-jump></select></label>
            <a href="${canvasPath}#comments">Review comments</a>
          </div>
          <button type="button" data-prototype-controls aria-expanded="true">Hide controls</button>
          <div class="prototype-stage" data-prototype-stage></div>
        </section>
        <script src="/assets/prototype.js" defer></script>`}
    </main>`)
}

const liveScript = '<script src="/assets/canvas-live.js" defer></script>'

export function sharedCanvasPage(canvas: Canvas & { pages: Page[] }, path: string, signedIn: boolean, error?: string, comments: CanvasComment[] = []) {
  const credential = signedIn ? '<a href="/">My canvases</a>'
    : `<a href="/signin?next=${encodeURIComponent(path)}">Sign in</a>`
  const editor = canvas.role === 'owner' || canvas.role === 'edit'
  return html(canvas.title, `<header class="topbar">${brand}${credential}</header>
    <main id="main" class="canvas" data-live-canvas="${canvas.role}">
      <div class="canvas-toolbar">
        <h1>${escape(canvas.title)}</h1>
        ${editor ? `<form method="post" action="${escape(path)}">
          <label class="sr-only" for="shared-title">${t('Canvas title')}</label>
          <input id="shared-title" name="title" value="${escape(canvas.title)}" required maxlength="120">
          <button type="submit">${t('Save title')}</button>
        </form>` : `<span>${roleLabels[canvas.role]}</span>`}
      </div>
      ${feedback(error)}
      <div class="board"><div class="blank-frame">${escape(canvas.pages[0]?.title ?? 'Canvas')}</div></div>
      ${signedIn ? commentPanel(canvas, path, comments) : ''}
    </main>${liveScript}`)
}

export function browserSharedCanvas(canvas: Canvas & { pages: Page[] }, path: string, signedIn: boolean,
  page: Page | undefined, frames: Pick<FrameSummary, 'id' | 'title' | 'width' | 'height'>[], comments: CanvasComment[]) {
  const canRename = canvas.role === 'owner' || canvas.role === 'edit'
  const signIn = '/signin?next=' + encodeURIComponent(path)
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>${escape(canvas.title)} · DesignDesk</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/desk.css"><link rel="stylesheet" href="/assets/preview.css">
<script type="module" src="/assets/desk.js"></script></head>
<body class="desk demo shared-demo" data-shared-events="${escape(path)}/events">
<header class="demo-header">
  <div class="floating demo-title"><a href="/" class="desk-mark" aria-label="DesignDesk home">D</a><strong data-shared-title>${escape(canvas.title)}</strong>
  <span class="view-badge">${escape(roleLabels[canvas.role])}</span></div>
  ${signedIn ? '<a href="/app" class="button floating">My canvases</a>' : `<a href="${signIn}" class="button floating demo-signin">Sign in</a>`}
</header>
<main class="demo-viewport" aria-label="Shared canvas" tabindex="0">
  <div class="shared-content">
    ${canvas.pages.length > 1 ? `<nav class="shared-pages" aria-label="Pages">${canvas.pages.map(item =>
      `<a class="button" href="?page=${item.id}"${item.id === page?.id ? ' aria-current="page"' : ''}>${escape(item.title)}</a>`).join('')}</nav>` : ''}
    <div class="shared-frames">${frames.map(frame => `<figure class="shared-frame">
      <figcaption>${escape(frame.title)}</figcaption>
      <div class="shared-frame-window"><iframe title="${escape(frame.title)} preview" width="${frame.width}" height="${frame.height}" loading="lazy" sandbox referrerpolicy="no-referrer"
        src="${escape(path)}/frames/${frame.id}/preview"></iframe></div>
    </figure>`).join('') || '<p class="shared-empty">This page is empty.</p>'}</div>
    ${canRename ? `<form class="floating shared-comments" method="post" action="${escape(path)}">
      <label>Canvas title<input name="title" value="${escape(canvas.title)}" required maxlength="120"></label>
      <button type="submit">Save title</button></form>` : ''}
    ${signedIn ? '<div class="floating shared-comments">' + commentPanel(canvas, path, comments) + '</div>' : ''}
  </div>
</main>
${signedIn ? '' : `<footer class="demo-sheet"><a class="button primary" href="${signIn}">Sign in</a></footer>`}
</body></html>`
}

function pageTools(canvasId: string, pages: Page[], active: Page | undefined, revision: number) {
  const path = `/canvas/${canvasId}/pages`
  const hidden = `<input type="hidden" name="revision" value="${revision}">`
  const target = active ? `<input type="hidden" name="page" value="${active.id}">` : ''
  const form = (content: string) => `<form action="${path}" method="post">${hidden}${target}${content}</form>`
  const button = (action: string, name: string, disabled = false) =>
    `<button type="submit" name="action" value="${action}"${disabled ? ' disabled' : ''}>${name}</button>`
  const index = pages.findIndex(page => page.id === active?.id)
  return `<details class="canvas-access page-tools"><summary>Edit pages</summary>
    ${form(`<label>New page name<input name="title" required maxlength="120"></label>${button('add', 'Add page')}`)}
    ${active ? `
      ${form(`<label>Current page name<input name="title" value="${escape(active.title)}" required maxlength="120"></label>${button('rename', 'Rename page')}`)}
      ${form(`<label>Page background<input name="background" value="${escape(active.background ?? '')}" placeholder="#F4F1EA" maxlength="7"></label>${button('background', 'Save background')}`)}
      <div class="page-order">
        ${form('<input type="hidden" name="direction" value="up">' + button('move', 'Move page up', index <= 0))}
        ${form('<input type="hidden" name="direction" value="down">' + button('move', 'Move page down', index >= pages.length - 1))}
        ${form(button('duplicate', 'Duplicate page'))}
        ${form(button('undo-page', 'Undo my page edit'))}
        ${form(button('redo-page', 'Redo my page edit'))}
      </div>
      ${pages.length > 1 ? `<details><summary>Delete current page</summary>
        ${form(`<label>Move remaining frames to<select name="destination">
          <option value="">Choose a page if needed</option>
          ${pages.filter(page => page.id !== active.id).map(page => `<option value="${page.id}">${escape(page.title)}</option>`).join('')}
        </select></label><label>Type delete to confirm<input name="confirm" required></label>${button('delete', 'Delete page')}`)}
      </details>` : ''}
    ` : ''}
  </details>`
}

function frameControls(canvasId: string, active: Page, pages: Page[], frame?: Frame) {
  const path = `/canvas/${canvasId}/frames`
  const page = `<input type="hidden" name="page" value="${active.id}">`
  const target = frame ? `<input type="hidden" name="frame" value="${frame.id}">
    <input type="hidden" name="revision" value="${frame.revision}">` : ''
  const form = (action: string, content: string) => `<form action="${path}" method="post">
    ${target}<input type="hidden" name="action" value="${action}">${content}</form>`
  return `<section class="canvas-access frame-controls"><h2>${t('Frames')}</h2>
    ${form('create', page + `<label>${t('New frame name')}<input name="title" maxlength="120" required></label><button type="submit">${t('Add frame')}</button>`)}
    ${frame ? `<h3>${escape(frame.title)}</h3>
      ${frame.locked ? `<p>${t('This frame is locked.')}</p>${form('unlock', '<button type="submit">Unlock frame</button>')}` : `
        ${form('edit', `<label>${t('Frame name')}<input name="title" value="${escape(frame.title)}" maxlength="120" required></label>
          <div class="frame-geometry">
            ${[['x', 'X', frame.x], ['y', 'Y', frame.y], ['width', 'Width', frame.width],
              ['height', 'Height', frame.height], ['rotation', 'Rotation', frame.rotation]].map(([key, label, value]) =>
              `<label>${t(String(label))}<input name="${key}" value="${value}" type="number" step="any" required></label>`).join('')}
            <label>${t('Fill')}<input name="fill" type="color" value="${escape(frame.fill)}"></label>
          </div>
          <label class="snap-toggle"><input type="checkbox" name="snap"> ${t('Snap position to guides')}</label>
          <label>${t('HTML and CSS source')}<textarea name="source" rows="8" spellcheck="false">${escape(frame.source)}</textarea></label>
          <button type="submit">${t('Save frame')}</button>`)}
        ${pages.length > 1 ? form('transfer', `<label>${t('Destination page')}<select name="page" required>
          ${pages.filter(page => page.id !== active.id).map(page => `<option value="${page.id}">${escape(page.title)}</option>`).join('')}
        </select></label><button type="submit">${t('Move frame to page')}</button>`) : ''}
        <div class="page-order">${form('lock', '<button type="submit">Lock frame</button>')}
          ${form(frame.hidden ? 'show' : 'hide', `<button type="submit">${frame.hidden ? 'Show frame' : 'Hide frame'}</button>`)}
        </div>
        <details><summary>${t('Delete frame')}</summary>
          ${form('delete', '<label>Type delete to confirm<input required name="confirm"></label><button type="submit">Delete frame permanently</button>')}
        </details>
      `}
    ` : ''}
  </section>`
}

function layerPanel(canvasId: string, document: string, scope: 'frame' | 'page', id: string, revision: number,
  editable: boolean, page: string, element?: string, source?: string) {
  const layers = frameLayers(document)
  const path = `/canvas/${canvasId}/${scope}s`
  const link = `/canvas/${canvasId}?page=${page}${scope === 'frame' ? '&frame=' + id : ''}`
  const groupOptions: string[] = []
  const hidden = `<input type="hidden" name="${scope}" value="${id}">
    <input type="hidden" name="revision" value="${revision}">`
  const form = (content: string, extra = '', action = 'layer') => `<form method="post" action="${path}"${extra}>
    ${hidden}<input type="hidden" name="action" value="${action}">${content}</form>`
  const numberField = (key: string, title: string, value: number) =>
    `<label>${title}<input name="${key}" type="number" step="any" value="${value}" required></label>`
  const select = (key: string, title: string, current: string, choices: [string, string][]) =>
    `<label>${title}<select name="${key}">${choices.map(([value, label]) =>
      `<option value="${value}"${value === current ? ' selected' : ''}>${label}</option>`).join('')}</select></label>`
  const alignment: [string, string][] = [['start', 'Start'], ['center', 'Center'], ['end', 'End']]
  const layerId = (layer: Layer) => `<input type="hidden" name="layer" value="${layer.id}">`
  function rangeEditor(layer: Extract<Layer, { kind: 'text' }>) {
    return form(`${layerId(layer)}<fieldset><legend>Format text range</legend>
      <label>Choose text<textarea rows="3" readonly data-format-text>${escape(layer.text)}</textarea></label>
      <div class="frame-geometry">${numberField('start', 'Range start', 0)}${numberField('end', 'Range end', layer.text.length)}</div>
      <div class="frame-geometry">${[['bold', 'Bold'], ['italic', 'Italic'], ['underline', 'Underline']].map(([key, label]) =>
        select(key!, label!, '', [['', 'Keep current'], ['on', 'On'], ['off', 'Off']])).join('')}</div>
      <label>Range fill<input name="runFill" placeholder="Keep current"></label>
      ${select('linkMode', 'Link action', '', [['', 'Keep current'], ['set', 'Set link'], ['clear', 'Remove link']])}
      <label>Link destination<input name="link" placeholder="https://example.com" maxlength="2048"></label>
      <button name="operation" value="format">Apply formatting</button>
      </fieldset>`, ' data-format-form')
  }
  function inspect(layer: Layer) {
    if (layer.kind === 'group') return `<p>${layer.children.length} layers · ${layer.flow?.direction ?? 'free'} layout</p>`
    return `<p>Position ${layer.x}, ${layer.y} · ${layer.rotation ?? 0}°</p>
      ${layer.kind === 'text' ? `<p>${escape(layer.text)}</p>` : ''}`
  }
  function list(nodes: Layer[], locked = false): string {
    return `<ul class="layer-list">${nodes.map(layer => {
      if (layer.kind === 'group' && !locked && !layer.locked) {
        groupOptions.push(`<option value="${layer.id}">${escape(layer.name)}</option>`)
      }
      const canEdit = editable && !locked && !layer.locked
      return `<li data-layer-node="${layer.id}" data-layer-name="${escape(layer.name)}">
      <label class="layer-select"><input type="checkbox" form="layer-selection" data-group-layer value="${layer.id}"
        ${element === layer.id ? 'checked' : ''} aria-label="${escape(layer.name)}"></label>
      <details><summary>${escape(layer.name)} · ${layer.kind}</summary>
      ${layer.hidden ? '<p>Hidden from artwork</p>' : ''}
      ${locked || layer.locked ? '<p>Locked for editing</p>' : ''}
      ${canEdit ? form(`${layerId(layer)}
        <label>Layer name<input name="name" value="${escape(layer.name)}" maxlength="120" required></label>
        ${layer.kind !== 'group' ? `<div class="frame-geometry">
          ${numberField('x', 'Layer X', layer.x)}${numberField('y', 'Layer Y', layer.y)}
          ${numberField('rotation', 'Rotation (degrees)', layer.rotation ?? 0)}
          ${numberField('opacity', 'Opacity (0 to 1)', layer.opacity ?? 1)}
          <label>Layer fill<input name="fill" value="${layer.fill}" required></label>
          <label>Layer stroke<input name="stroke" value="${layer.stroke ?? 'none'}" required></label>
          ${numberField('strokeWidth', 'Stroke width', layer.strokeWidth ?? 2)}
          ${layer.kind === 'rect' || layer.kind === 'ellipse'
            ? numberField('width', 'Layer width', layer.width) + numberField('height', 'Layer height', layer.height)
            : ''}${layer.kind === 'rect' ? numberField('radius', 'Corner radius', layer.radius ?? 0) : ''}</div>` :
          `<div class="frame-geometry">
            ${select('direction', 'Group layout', layer.flow?.direction ?? 'free', [['free', 'Free position'], ['row', 'Row'], ['column', 'Column']])}
            ${numberField('gap', 'Group gap', layer.flow?.gap ?? 8)}
            ${numberField('padding', 'Group padding', layer.flow?.padding ?? 0)}
            ${numberField('wrap', 'Wrap after pixels (0 for no wrap)', layer.flow?.wrap ?? 0)}
            ${select('align', 'Group alignment', layer.flow?.align ?? 'start', alignment)}
          </div>`}
        ${layer.kind === 'path' ? `<label>Path points<textarea name="points" rows="4" required>${layer.points.map(point => point.join(',')).join('\n')}</textarea></label>
          <label>Path closure<select name="closed"><option value="off">Open</option><option value="on"${layer.closed ? ' selected' : ''}>Closed</option></select></label>` : ''}
        ${layer.kind === 'text' ? `<label>Layer text<textarea name="text" maxlength="2000">${escape(layer.text)}</textarea></label>
          <div class="frame-geometry">${numberField('size', 'Text size', layer.size)}
          ${select('font', 'Typeface', layer.font ?? 'sans-serif', [['sans-serif', 'Sans serif'], ['serif', 'Serif'], ['monospace', 'Monospace']])}
          ${select('alignment', 'Text alignment', layer.alignment ?? 'start', alignment)}
          ${select('list', 'Text list', layer.list ?? 'none', [['none', 'None'], ['bulleted', 'Bulleted'], ['numbered', 'Numbered']])}</div>` : ''}
        <div class="page-order">
          <button name="operation" value="edit">Save layer</button>
          <button name="operation" value="raise" formnovalidate>Bring forward</button>
          <button name="operation" value="lower" formnovalidate>Send backward</button>
          ${layer.kind === 'group' ? '<button name="operation" value="ungroup">Ungroup</button>' : ''}
          <button name="operation" value="delete" formnovalidate>Delete layer</button>
        </div>`) : inspect(layer)}
      ${canEdit && layer.kind === 'text' && layer.text.length ? rangeEditor(layer) : ''}
      ${layer.kind === 'text' ? (layer.runs ?? []).filter(run => run.style.link).map(run =>
        `<p><a href="${escape(run.style.link!)}" target="_blank" rel="noopener noreferrer">${escape(run.text)}</a></p>`).join('') : ''}
      ${editable && !locked ? form(`${layerId(layer)}<div class="page-order">
        <button name="operation" value="${layer.locked ? 'unlock' : 'lock'}">${layer.locked ? 'Unlock layer' : 'Lock layer'}</button>
        ${canEdit ? `<button name="operation" value="${layer.hidden ? 'show' : 'hide'}">${layer.hidden ? 'Show layer' : 'Hide layer'}</button>` : ''}
        </div>`) : ''}
      <a href="${escape(link)}&amp;element=${layer.id}#layer-tools" data-layer-link>Link to layer</a>
      ${layer.kind === 'group' ? list(layer.children, locked || Boolean(layer.locked)) : ''}
    </details></li>`
    }).join('')}</ul>`
  }
  const tree = layers.length ? list(layers) : '<p>No graphic layers yet.</p>'
  return `<section id="layer-tools" class="canvas-access frame-controls" data-layer-tools data-layer-scope="${scope}"
    data-layer-document="${escape(document)}" data-layer-bounds="${escape(JSON.stringify(layerSelectionBounds(layers)))}"
    data-layer-source="${escape(source ?? '')}" data-layer-link-base="${escape(link)}">
    <h2>${scope === 'frame' ? 'Frame' : 'Page'} layers</h2>
    ${editable ? form(`<label>New layer type<select name="kind">
      <option value="rect">Rectangle</option><option value="ellipse">Ellipse</option><option value="text">Text</option>
      </select></label><button name="operation" value="add">Add layer</button>`) : ''}
    ${layers.length ? '<label>Find layers<input type="search" data-layer-search></label>' : ''}
    ${form(`<input type="hidden" name="layers"><div class="page-order">
      ${layers.length ? '<button type="button" data-layer-copy>Copy selected layers</button><button type="button" data-layer-copy-link>Copy layer link</button>' : ''}
      ${source !== undefined ? '<button type="button" data-layer-copy-source>Copy frame source</button>' : ''}
      ${editable && layers.length ? `<button name="operation" value="duplicate">Duplicate selected layers</button>
        <button name="operation" value="cut">Cut selected layers</button>
        <button name="operation" value="group">Group selected layers</button>
        ${scope === 'page' ? '<button name="operation" value="enclose">Frame selected graphics</button>' : ''}` : ''}
      </div>
      ${editable ? `<label>Destination group<select name="parent"><option value="">Canvas level</option>${groupOptions.join('')}</select></label>
        ${layers.length ? '<button name="operation" value="reparent">Move selected layers</button>' : ''}
        <details><summary>Paste layers</summary><label>Clipboard layers<textarea name="payload" rows="3"></textarea></label>
          <button type="button" data-layer-read-clipboard>Read clipboard</button>
          <button name="operation" value="paste">Paste into destination</button>
        </details>` : ''}`, ' id="layer-selection" data-group-form')}
    <p data-layer-status role="status" hidden></p>
    ${tree}
    ${scope === 'page' && editable ? `<div class="page-order">
      ${form('<button type="submit">Undo page graphic</button>', '', 'undo-layer')}
      ${form('<button type="submit">Redo page graphic</button>', '', 'redo-layer')}
    </div>` : ''}
  </section><script src="/assets/layer-tools.js" defer></script>`
}

export function frameReplayPage(canvas: string, frame: Frame, revision: number, step: number, steps: number) {
  const path = `/canvas/${canvas}/frames/${frame.id}`
  const href = (part: number) => `${path}/replay?revision=${revision}&amp;step=${part}`
  return html('Frame replay', `<header class="topbar">${brand}
    <a href="/canvas/${canvas}?page=${frame.page_id}&amp;frame=${frame.id}">Back to frame</a></header>
    <main id="main" class="canvas"><h1>${escape(frame.title)} replay</h1>
      <p>Revision ${revision} · Step ${step} of ${steps}</p>
      <nav aria-label="Replay controls">
        ${step > 1 ? `<a href="${href(step - 1)}">Previous step</a>` : ''}
        ${step < steps ? `<a href="${href(step + 1)}">Next step</a>` : ''}
      </nav>
      <div class="prototype-screen"><iframe sandbox title="Recorded frame step"
        src="${path}/preview?revision=${revision}&amp;step=${step}"></iframe></div>
    </main>`)
}

function frameReview(canvasId: string, frame: Frame, history: ReturnType<typeof frameHistory>,
  editable: boolean, options: { reversals?: { undo: boolean, redo: boolean }, renderPng?: boolean,
    element?: string, imageLink?: { expiresAt: number | null, allowed: boolean } }) {
  const { renderPng, reversals, element, imageLink } = options
  const path = `/canvas/${canvasId}/frames`
  const action = `<input type="hidden" name="frame" value="${frame.id}">
    <input type="hidden" name="revision" value="${frame.revision}">`
  const label = { draft: 'Draft', approved: 'Approved', 'needs-review': 'Needs review' }
  return `<section class="canvas-access"><h2>${t('Frame review')}</h2>
    <a href="${path}/${frame.id}/preview?export=1">Export frame as HTML</a>
    ${renderPng ? `<a href="${path}/${frame.id}/png?revision=${frame.revision}">Export frame as PNG</a>` : ''}
    ${renderPng && element ? `<a href="${path}/${frame.id}/png?revision=${frame.revision}&amp;layer=${encodeURIComponent(element)}">Export selected layer as PNG</a>` : ''}
    ${imageLink && (renderPng || imageLink.expiresAt) ? `<details><summary>Live image link</summary>
      <p>Anyone with the URL can see the latest visible frame image for up to seven days.</p>
      <form method="post" action="${path}/${frame.id}/image-link">
        ${renderPng && imageLink.allowed && !frame.hidden ? `<button name="action" value="create">${imageLink.expiresAt ? 'Replace live image link' : 'Create live image link'}</button>` : ''}
        ${imageLink.expiresAt ? '<button name="action" value="revoke">Revoke live image link</button>' : ''}
      </form></details>` : ''}
    <p>${label[frame.approval]}${frame.approval === 'approved' ? ` · Revision ${frame.approved_revision}` : ''}</p>
    ${editable && !frame.locked ? `<form method="post" action="${path}">${action}
      <button name="action" value="${frame.approval === 'approved' ? 'revoke-approval' : 'approve'}">
        ${frame.approval === 'approved' ? 'Revoke approval' : 'Approve current frame'}
      </button></form>
      ${reversals?.undo || reversals?.redo ? `<form method="post" action="${path}">${action}
        <button name="action" value="undo"${reversals.undo ? '' : ' disabled'}>Undo my frame edit</button>
        <button name="action" value="redo"${reversals.redo ? '' : ' disabled'}>Redo my frame edit</button>
      </form>` : ''}` : ''}
    <details><summary>${t('Version history')}</summary>
      <ul>${history.map(version => `<li>Revision ${version.revision}${version.timestamp ? ' · ' + date.format(version.timestamp) : ''}
        ${version.author ? ' · ' + escape(version.author) : ''}${version.agent ? ' · Agent: ' + escape(version.agent) : ''} · ${escape(version.operation)}
        <a href="${path}/${frame.id}/preview?revision=${version.revision}" target="_blank" rel="noreferrer">Preview revision ${version.revision}</a>
        ${version.steps ? `<a href="${path}/${frame.id}/replay?revision=${version.revision}">Replay revision ${version.revision}</a>` : ''}</li>`).join('')}</ul>
      ${editable && !frame.locked && history.some(version => version.revision < frame.revision) ? `<form method="post" action="${path}">
        ${action}<label>Restore revision<select name="version">${history.filter(version => version.revision < frame.revision).map(version =>
          `<option value="${version.revision}">Revision ${version.revision}</option>`).join('')}</select></label>
        <button name="action" value="restore">Restore frame</button></form>` : ''}
    </details>
  </section>`
}

function pageBoard(canvasId: string, page: Page | undefined, frames: FrameSummary[], guides: Guide[], selected: Frame | undefined, editable: boolean, pageRevision: number | undefined, pageLayers: string, comments: CanvasComment[]) {
  const background = page?.background ? ` data-page-background="${escape(page.background)}"` : ''
  if (!page) return '<div class="board"><div class="blank-frame">Canvas</div></div>'
  const visible = frames.filter(frame => !frame.hidden)
  const canTransform = editable && selected && !selected.hidden && !selected.locked
  const pageDrawing = editable && !selected && typeof pageRevision === 'number'
  return `<div data-viewport${editable ? ` data-frame-editor="/api/v1/canvas/${canvasId}/frames" data-frame-page="${page.id}"` : ''}
    ${pageDrawing ? `data-page-editor="/api/v1/canvas/${canvasId}/pages" data-page-revision="${pageRevision}"` : ''}>
    <div class="viewport-controls" aria-label="${t('Canvas view')}" role="group">
      <button type="button" data-zoom="out">${t('Zoom out')}</button>
      <output data-zoom-level aria-label="${t('Zoom level')}">100%</output>
      <button type="button" data-zoom="in">${t('Zoom in')}</button>
      <button type="button" data-zoom="reset">${t('Actual size')}</button>
      <button type="button" data-zoom="fit">${t('Fit page')}</button>
      ${selected && !selected.hidden ? '<button type="button" data-zoom="selection">Fit frame</button>' : ''}
      <button type="button" data-pan aria-pressed="false">${t('Pan')}</button>
      <button type="button" data-measure aria-pressed="false">${t('Measure')}</button>
      ${editable ? `<button type="button" data-draw-frame aria-pressed="false">${t('Draw frame')}</button>` : ''}
      ${canTransform || pageDrawing ? '<button type="button" data-select-layers aria-pressed="false">Select area</button>' : ''}
      ${canTransform ? '<button type="button" data-fit-content>Fit to content</button>' : ''}
      ${canTransform || pageDrawing ? `<label class="sr-only" for="drawing-kind">Graphic type</label>
        <select id="drawing-kind" data-layer-kind>
          <option value="rect">Rectangle</option><option value="ellipse">Ellipse</option>
          <option value="path">Path</option><option value="text">Text</option>
        </select>
        <button type="button" data-draw-layer aria-pressed="false">${pageDrawing ? 'Draw page graphic' : 'Draw graphic'}</button>` : ''}
    </div>
    ${editable ? '<p data-frame-status role="status" hidden></p>' : ''}
    <div class="viewport-layout">
      <div class="ruler-corner" aria-hidden="true"></div>
      <canvas class="viewport-ruler ruler-x" data-ruler="x" aria-hidden="true"></canvas>
      <canvas class="viewport-ruler ruler-y" data-ruler="y" aria-hidden="true"></canvas>
      <div class="board frame-board" tabindex="0" aria-label="${t('Canvas viewport')}"${background}><div class="frame-stage" data-layer-bounds="${layerBounds(pageLayers).join(',')}">
      ${comments.filter(comment => comment.pin?.page === page.id && !comment.resolved).map(comment => `<a class="comment-pin"
        href="#thread-${comment.id}" data-comment-pin="${comment.pin!.x},${comment.pin!.y}" aria-label="Open thread ${comment.id}">●</a>`).join('')}

    ${visible.length || pageLayers !== '[]' ? '' : `<div class="blank-frame">${escape(page.title)}</div>`}
    ${layerOverlay(pageLayers, true)}
    ${guides.map(guide => `<div class="canvas-guide guide-${guide.axis}" data-guide="${guide.axis},${guide.position}" aria-hidden="true"></div>`).join('')}
    ${visible.map(frame =>
      `<figure class="stage-frame${selected?.id === frame.id ? ' selected-frame' : ''}"
        data-frame-position="${[frame.x, frame.y, frame.width, frame.height, frame.rotation].join(',')}"
        ${canTransform && selected.id === frame.id ? `data-edit-frame="${frame.id}" data-frame-revision="${frame.revision}"` : ''}>
        <figcaption><a href="/canvas/${canvasId}?page=${frame.page_id}&amp;frame=${frame.id}">${escape(frame.title)}</a></figcaption>
        ${canTransform && selected.id === frame.id ? `<span class="frame-handle move-frame" data-frame-handle="move" title="Drag to move" aria-hidden="true">Move</span>
          <span class="frame-handle rotate-frame" data-frame-handle="rotate" title="Drag to rotate" aria-hidden="true">↻</span>
          <span class="frame-handle resize-frame" data-frame-handle="resize" title="Drag to resize" aria-hidden="true"></span>` : ''}
        <iframe sandbox title="${escape(frame.title)} preview" width="${frame.width}" height="${frame.height}"
          src="/canvas/${canvasId}/frames/${frame.id}/preview" loading="lazy"></iframe>
      </figure>`).join('')}
  </div></div>
      <output class="measure-readout" data-measurement aria-label="Distance in canvas pixels" hidden></output>
  </div></div><script src="/assets/canvas-viewport.js" defer></script>${editable ? '<script src="/assets/frame-editor.js" defer></script>' : ''}`
}

function guideTools(canvasId: string, page: Page, revision: number, guides: Guide[]) {
  const form = (content: string, add = false) => `<form action="/canvas/${canvasId}/pages" method="post"${add ? ' data-add-guide' : ''}>
    <input type="hidden" name="page" value="${page.id}"><input type="hidden" name="revision" value="${revision}">${content}</form>`
  return `<details class="canvas-access page-tools"><summary>Guides</summary>
    <p>Drag a ruler into the canvas or enter a position. Hold Alt while dragging for fractional placement. Press Escape to cancel.</p>
    ${form(`<label>Guide axis<select name="axis"><option value="x">Vertical</option><option value="y">Horizontal</option></select></label>
      <label>Guide position<input name="position" type="number" step="any" min="-8192" max="8192" required></label>
      <button name="action" value="add-guide">Add guide</button>`, true)}
    ${guides.length ? `<ul class="pages">${guides.map(guide => `<li>
      ${form(`<input type="hidden" name="guide" value="${guide.id}">
        <button name="action" value="delete-guide">Remove ${guide.axis === 'x' ? 'vertical' : 'horizontal'} guide at ${guide.position}</button>`)}</li>`).join('')}</ul>
      ${form('<button name="action" value="undo-guide">Undo my last guide</button>')}
      ${form('<button name="action" value="redo-guide">Redo my last guide</button>')}` : ''}
  </details>`
}

export function canvasPage(name: string, canvas: Canvas & { pages: Page[] }, options: {
  error?: string, pendingTitle?: string, members?: CanvasMember[], accessOpen?: boolean,
  shareRole?: MemberRole | null, shareOpen?: boolean, workspaces?: Workspace[], comments?: CanvasComment[], commentsRevision?: number, publication?: boolean,
  activePage?: Page, pageRevision?: number, unavailableTarget?: boolean, frames?: FrameSummary[], selectedFrame?: Frame, renderPng?: boolean,
  guides?: Guide[], pageLayers?: string, history?: Parameters<typeof frameReview>[2], reversals?: { undo: boolean, redo: boolean }, element?: string,
  imageLink?: { expiresAt: number | null, allowed: boolean },
  webhooks?: boolean,
} = {}) {
  const { error, pendingTitle, members, accessOpen, shareRole, shareOpen, workspaces, comments = [], publication } = options
  const active = options.activePage ?? canvas.pages[0]
  const frames = options.frames ?? []
  const guides = options.guides ?? []
  const pageLayers = options.pageLayers ?? '[]'
  const editable = canvas.role === 'owner' || canvas.role === 'edit'
  const frameList = frames.length ? `<h2>${t('Frames')}</h2><ul class="pages">${frames.map(frame =>
    `<li><a href="/canvas/${canvas.id}?page=${frame.page_id}&amp;frame=${frame.id}"${frame.id === options.selectedFrame?.id ? ' aria-current="true"' : ''}>
      ${escape(frame.title)}${frame.hidden ? ' (hidden)' : ''}</a></li>`).join('')}</ul>` : ''
  const pdfExport = options.renderPng && frames.length ? `<details class="canvas-access"><summary>Export frames as PDF</summary>
    <form method="get" action="/canvas/${canvas.id}/exports/pdf">
      <fieldset><legend>Select up to 40 frames in page order</legend>${frames.map(frame =>
        `<label><input type="checkbox" name="frame" value="${frame.id}:${frame.revision}"> ${escape(frame.title)}</label>`).join('')}
      </fieldset><button type="submit">Export PDF</button>
    </form></details>` : ''
  const sidebar = `<h2>${t('Pages')}</h2><ul class="pages">${canvas.pages.map(page =>
    `<li><a href="/canvas/${canvas.id}?page=${page.id}"${page.id === active?.id ? ' aria-current="page"' : ''}>${escape(page.title)}</a></li>`).join('')}</ul>${frameList}${pdfExport}`
  const liveRevision = designRevision(active?.id, options.pageRevision ?? 0, frames, options.commentsRevision)
  return shell(canvas.title, name, `<main id="main" class="canvas" data-live-canvas="${canvas.role}"
    data-design-revision="${escape(liveRevision)}" data-live-page="${active?.id ?? ''}" aria-label="${escape(canvas.title)}">
    <div class="canvas-toolbar">
      <h1>${escape(canvas.title)}</h1>
      ${canvas.role === 'owner' || canvas.role === 'edit' ? `<form method="post" action="/canvas/${canvas.id}">
        ${active ? `<input type="hidden" name="activePage" value="${active.id}">` : ''}
        <label class="sr-only" for="canvas-title">${t('Canvas title')}</label>
        <input id="canvas-title" name="title" value="${escape(pendingTitle ?? canvas.title)}" required maxlength="120">
        <button type="submit">${t('Save title')}</button>
      </form>` : `<span>${roleLabels[canvas.role]}</span>`}
    </div>
    ${feedback(error)}
    <p data-live-status role="status" hidden></p>
    <div class="live-presence" hidden data-presence-controls>
      <label>${t('Follow editor')}<select data-follow-editor><option value="">${t('No one')}</option></select></label>
    </div>
    ${members ? accessPanel(canvas.id, members, accessOpen ?? false) : ''}
    ${shareRole !== undefined ? sharingPanel(canvas.id, shareRole, shareOpen ?? false) : ''}
    ${publication !== undefined ? `<details class="canvas-access"><summary>Gallery listing</summary>
      <p>${publication ? 'Listed in the gallery.' : 'Choose what to publish to the gallery.'}</p>
      <form action="/canvas/${canvas.id}/publication" method="post">
        ${publication ? '' : '<label><input type="checkbox" name="includeContent"> Allow signed-in visitors to preview and copy visible design content</label>'}
        <button type="submit" name="action" value="${publication ? 'unpublish' : 'publish'}">${publication ? 'Remove listing' : 'Publish listing'}</button>
      </form>
    </details>` : ''}
    ${workspaces && (workspaces.length || canvas.workspace_id) ? `<details class="canvas-access">
      <summary>Move canvas</summary>
      <form class="access-grant" action="/canvas/${canvas.id}/move" method="post">
        <div class="access-role"><label for="move-workspace">Destination</label><select id="move-workspace" name="workspace">
          <option value="">${t('Personal canvases')}</option>
          ${workspaces.map(team => `<option value="${team.id}"${team.id === canvas.workspace_id ? ' selected' : ''}>${escape(team.name)}</option>`).join('')}
        </select></div>
        <button type="submit">Move canvas</button>
      </form></details>` : ''}
    ${options.unavailableTarget ? '<p role="status">That design target is unavailable. Showing the closest available page.</p>' : ''}
    <a href="/canvas/${canvas.id}/design-system">${t('Design system')}</a>
    <a href="/canvas/${canvas.id}/media">${t('Fonts and media')}</a>
    ${canvas.role === 'owner' ? `<a href="/canvas/${canvas.id}/capture-connections">App capture keys</a>` : ''}
    ${canvas.role === 'owner' ? `<a href="/canvas/${canvas.id}/automations">Automations</a>` : ''}
    ${canvas.role === 'owner' && options.webhooks ? `<a href="/canvas/${canvas.id}/webhooks">Webhooks</a>` : ''}
    <a href="/canvas/${canvas.id}/guidance">${t('Design guidelines')}</a>
    <a href="/canvas/${canvas.id}/agent-connections">Agent connections</a>
    ${editable ? `<a href="/canvas/${canvas.id}/design-tasks${options.selectedFrame ? '?frame=' + options.selectedFrame.id
      : active ? '?page=' + active.id : ''}">Design tasks</a>` : ''}
    ${active ? `<a href="/canvas/${canvas.id}/prototype?page=${active.id}">${t('Play prototype')}</a>` : ''}
    ${pageBoard(canvas.id, active, frames, guides, options.selectedFrame, editable, options.pageRevision, pageLayers, comments)}
    ${editable && active && typeof options.pageRevision === 'number' ? guideTools(canvas.id, active, options.pageRevision, guides) : ''}
    ${editable && active ? frameControls(canvas.id, active, canvas.pages, options.selectedFrame) : ''}
    ${options.selectedFrame ? layerPanel(canvas.id, options.selectedFrame.layer_document, 'frame',
      options.selectedFrame.id, options.selectedFrame.revision, editable && !options.selectedFrame.locked,
      options.selectedFrame.page_id, options.element, options.selectedFrame.source)
      : active && typeof options.pageRevision === 'number'
        ? layerPanel(canvas.id, pageLayers, 'page', active.id, options.pageRevision, editable, active.id, options.element) : ''}
    ${editable && active && frames.filter(frame => !frame.locked && !frame.hidden).length > 1 ? `<details class="canvas-access">
      <summary>Review multiple frames</summary><form action="/canvas/${canvas.id}/approvals" method="post">
        <input type="hidden" name="page" value="${active.id}">
        ${frames.filter(frame => !frame.locked && !frame.hidden).map(frame =>
          `<label><input type="checkbox" name="frame:${frame.id}" value="${frame.revision}"> ${escape(frame.title)}</label>`).join('')}
        <button name="action" value="approve">Approve selected frames</button>
        <button name="action" value="revoke-approval">Revoke selected approvals</button>
      </form></details>` : ''}
    ${options.selectedFrame ? frameReview(canvas.id, options.selectedFrame, options.history ?? [], editable, options) : ''}
    ${options.renderPng && !options.selectedFrame && active && options.element ? `<a href="/canvas/${canvas.id}/pages/${active.id}/layer/${encodeURIComponent(options.element)}.png?revision=${options.pageRevision}">Export selected layer as PNG</a>` : ''}
    ${typeof options.pageRevision === 'number' && editable
      ? pageTools(canvas.id, canvas.pages, active, options.pageRevision) : ''}
    ${commentPanel(canvas, `/canvas/${canvas.id}`, comments, active && { page: active.id, frame: options.selectedFrame?.id, layer: options.element })}
    <details class="canvas-access"><summary>${t('Canvas actions')}</summary>
      <form method="post" action="/canvas/${canvas.id}/duplicate"><button type="submit">${t('Duplicate canvas')}</button></form>
      ${canvas.role === 'owner' ? `<details><summary>Delete canvas</summary>
        <p>Deleting this canvas removes its pages, comments, and share links.</p>
        <form method="post" action="/canvas/${canvas.id}/delete">
          <label>Type delete to confirm<input name="confirm" required></label>
          <button type="submit">Delete canvas permanently</button>
        </form></details>` : ''}
    </details>
  </main>${liveScript}`, sidebar)
}

export function galleryPage(name: string, publications: Publication[]) {
  return shell('Gallery', name, `<main id="main" class="gallery"><h1>${t('Gallery')}</h1>
    ${publications.length ? `<ul class="members">${publications.map(item => `<li><div><strong>${escape(item.title)}</strong>
        ${item.content ? `<iframe class="gallery-preview" loading="lazy" sandbox title="${escape(item.title)} preview" src="/gallery/${item.id}/preview"></iframe>
          <form method="post" action="/gallery/${item.id}/copy"><button type="submit">Copy to my canvases</button></form>` : ''}
      </div></li>`).join('')}</ul>`
      : '<p>No published canvases.</p>'}
  </main>`)
}

const workspaceLabels = { owner: 'Owner', admin: 'Admin', member: 'Member' }

export function workspaceDirectory(name: string, teams: Workspace[]) {
  return shell('Workspaces', name, `<main id="main" class="gallery">
    <h1>${t('Workspaces')}</h1>
    <form method="post" action="/workspace" class="access-grant">
      <label>Workspace name<input name="name" required maxlength="120"></label>
      <button class="primary" type="submit">Create workspace</button>
    </form>
    ${teams.length ? `<ul class="members">${teams.map(team => `<li>
      <a href="/workspace/${team.id}">${escape(team.name)}</a><span>${workspaceLabels[team.role]}</span>
    </li>`).join('')}</ul>` : '<p>No workspaces yet.</p>'}
  </main>`)
}

export function workspacePage(name: string, team: Workspace, canvases: Canvas[], roster?: {
  members: WorkspaceMember[], invitations: WorkspaceInvite[],
}, plan?: WorkspaceBillingSummary) {
  const path = `/workspace/${team.id}`
  const people = roster ? [
    ...roster.members.map(m => ({ email: m.email, label: m.name, role: m.role, pending: false })),
    ...roster.invitations.map(i => ({ email: i.email, label: i.email, role: i.role, pending: true })),
  ] : []
  return shell(team.name, name, `<main id="main" class="gallery">
    <div class="title-row"><h1>${escape(team.name)}</h1>
    <a href="/workspace/${team.id}/library">Workspace library</a><span class="count">${workspaceLabels[team.role]}</span></div>
    <p>${team.can_publish_library ? 'You are eligible to publish workspace libraries.' : 'Workspace policy limits library publishing to owners and admins.'}</p>
    <section aria-labelledby="workspace-canvases">
      <h2 id="workspace-canvases">Canvases</h2>
      <form method="post" action="${path}/canvases" class="access-grant">
        <label>${t('New canvas title')}<input required name="title" maxlength="120"></label>
        <button class="primary" type="submit">${t('New canvas')}</button>
      </form>
      ${canvases.length ? `<ul class="members">${canvases.map(canvas => `<li>
        <a href="/canvas/${canvas.id}">${escape(canvas.title)}</a>
      </li>`).join('')}</ul>` : '<p>No canvases in this workspace yet.</p>'}
    </section>
    ${plan ? `<section aria-labelledby="workspace-billing">
      <h2 id="workspace-billing">Test billing</h2>
      <p>Plan status: ${escape(plan.state)}. Seats in use: ${plan.occupied}${plan.subscribed ? ` of ${plan.seats}` : ''}.</p>
      ${plan.checkoutSeats ? `<p>A checkout for ${plan.checkoutSeats} seats is pending.</p>` : ''}
      ${team.role === 'owner' ? `
        ${plan.subscribed ? `<form method="post" action="${path}/billing">
          <button name="action" value="portal">Open billing portal</button>
        </form>` : ''}
        <form method="post" action="${path}/billing" class="access-grant">
          <label>Seats<input type="number" name="seats" required min="${plan.occupied}" max="100" value="${plan.checkoutSeats ?? Math.max(plan.occupied, plan.seats)}"></label>
          ${!plan.subscribed || ['canceled', 'incomplete_expired'].includes(plan.state)
            ? '<button name="action" value="checkout">Open test checkout</button>'
            : '<button name="action" value="seats">Review new seat count</button>'}
        </form>` : ''}
    </section>` : ''}
    ${roster ? `<section aria-labelledby="workspace-people">
      <h2 id="workspace-people">People</h2>
      <form method="post" action="${path}/members" class="access-grant">
        <input type="hidden" name="action" value="invite">
        <label>Invite by email<input name="email" type="email" maxlength="254" required></label>
        <div class="access-role"><label for="team-role">Workspace role</label><select name="role" id="team-role">
          <option value="member">Member</option>${team.role === 'owner' ? '<option value="admin">Admin</option>' : ''}
        </select></div>
        <button type="submit">Save membership</button>
      </form>
      <ul class="members">${people.map(person => `<li>
        <div><strong>${escape(person.label)}</strong> <span>${workspaceLabels[person.role]}${person.pending ? ' · Pending verification' : ''}</span><br>
        <small>${escape(person.email)}</small></div>
        ${team.role === 'owner' || person.role === 'member' ? `<form method="post" action="${path}/members">
          <input type="hidden" name="action" value="remove">
          <input type="hidden" name="email" value="${escape(person.email)}">
          <button type="submit" aria-label="Remove ${escape(person.email)}">Remove</button>
        </form>` : ''}
      </li>`).join('')}</ul>
    </section>
    <section aria-labelledby="workspace-sharing">
      <h2 id="workspace-sharing">Workspace policy</h2>
      <form method="post" action="${path}/policy" class="access-grant">
        <div class="access-role"><label for="team-links">Canvas links</label><select id="team-links" name="allowLinks">
          <option value="on"${team.allow_links ? ' selected' : ''}>Allow links</option>
          <option value="off"${team.allow_links ? '' : ' selected'}>Disable links</option>
        </select></div>
        <div class="access-role"><label for="team-publishers">Library publishers</label><select id="team-publishers" name="libraryPublishers">
          <option value="managers"${team.library_publishers === 'managers' ? ' selected' : ''}>Owners and admins</option>
          <option value="members"${team.library_publishers === 'members' ? ' selected' : ''}>All members</option>
        </select></div>
        <button type="submit">Save policy</button>
      </form>
      <p>Disabling links revokes every active share link in this workspace.</p>
    </section>
    ${team.role === 'owner' ? `<details class="workspace-delete"><summary>Delete workspace</summary>
      <p>Canvases return to their owners. Workspace memberships and invitations are removed.</p>
      <form method="post" action="${path}/delete" class="access-grant">
        <label><input type="checkbox" name="confirm" value="yes" required> Confirm workspace deletion</label>
        <button type="submit">Delete workspace</button>
      </form></details>` : ''}` : ''}
  </main>`)
}

export function instanceAdminPage(actor: string, list: AdminOverview) {
  const results = (page: number) => '/admin?' + escape(new URLSearchParams({ q: list.search, page: String(page) }).toString())
  return shell('Instance administration', actor, `<main id="main" class="gallery">
    <h1>Instance administration</h1>
    <a href="/admin/settings">Instance settings</a>
    <form method="get" action="/admin">
      <label>Search records<input name="q" maxlength="120" value="${escape(list.search)}"></label>
      <button type="submit">Search</button>
    </form>
    <section aria-labelledby="admin-people">
      <h2 id="admin-people">Accounts</h2>
      <ul class="members">${list.people.map(person => `<li><strong>${escape(person.name)}</strong>
        <span>${escape(person.email)} · ${person.verified ? 'Verified' : 'Unverified'}</span></li>`).join('')}</ul>
    </section>
    <section aria-labelledby="admin-workspaces">
      <h2 id="admin-workspaces">Workspaces</h2>
      <ul class="members">${list.workspaces.map(workspace => `<li><strong>${escape(workspace.name)}</strong>
        <form method="post" action="/admin" class="access-grant">
          <input type="hidden" name="workspace" value="${escape(workspace.id)}">
          <label>Verified account email<input name="email" type="email" required maxlength="254"></label>
          <button name="action" value="add-member">Add member</button>
        </form></li>`).join('')}</ul>
    </section>
    <section aria-labelledby="admin-canvases">
      <h2 id="admin-canvases">Canvases</h2>
      <ul class="members">${list.canvases.map(canvas => `<li><div><strong>${escape(canvas.title)}</strong><br>
        <small>${escape(canvas.workspace ?? 'Personal canvas')}</small></div>
        <form method="post" action="/admin/support" class="access-grant">
          <input type="hidden" name="canvas" value="${escape(canvas.id)}">
          <label>Support reason<input name="reason" required maxlength="240"></label>
          <button name="action" value="enter">Open read-only support view</button>
        </form></li>`).join('')}</ul>
    </section>
    <section aria-labelledby="admin-feedback"><h2 id="admin-feedback">Product feedback</h2>
      <ul class="members">${list.feedback.map(item => `<li><div><strong>${escape(item.category)}</strong>
        <p>${escape(item.body)}</p></div><span>${date.format(item.created_at)}</span></li>`).join('')}</ul>
    </section>
    <section aria-labelledby="admin-actions"><h2 id="admin-actions">Audit history</h2>
      <ul class="members">${list.actions.map(item => `<li><div><strong>${escape(item.action.replaceAll('_', ' '))}</strong>
        <p>Actor ${escape(item.actor)} · Record ${escape(item.target)}</p>${item.detail ? `<p>${escape(item.detail)}</p>` : ''}</div>
        <span>${date.format(item.created_at)}</span></li>`).join('')}</ul>
    </section>
    <nav aria-label="Admin records">${list.page > 1 ? `<a href="${results(list.page - 1)}">Previous page</a>` : ''}
      ${list.next ? `<a href="${results(list.page + 1)}">Next page</a>` : ''}</nav>
  </main>`)
}

export function instanceSettingsPage(actor: string, policy: InstancePolicy) {
  return shell('Instance settings', actor, `<main id="main" class="gallery">
    <h1>Instance settings</h1>
    <a href="/admin">Instance administration</a>
    <form method="post" action="/admin/settings">
      <label>Password signup<select name="passwordSignup">
        <option value="on"${policy.passwordSignup ? ' selected' : ''}>On</option>
        <option value="off"${policy.passwordSignup ? '' : ' selected'}>Off</option>
      </select></label>
      <label>Automatically open single sign-on<select name="automaticOidc">
        <option value="on"${policy.automaticOidc ? ' selected' : ''}>On</option>
        <option value="off"${policy.automaticOidc ? '' : ' selected'}>Off</option>
      </select></label>
      <p><a href="/signin?manual=1">Direct password sign-in</a></p>
      <label>Default workspace ID<input name="defaultWorkspace" value="${escape(policy.defaultWorkspace ?? '')}"
        maxlength="36"></label>
      <p>A verified new account joins this workspace as a member. Leave this blank to keep signup independent.</p>
      <button name="action" value="save">Save instance settings</button>
    </form>
    <form method="post" action="/admin/settings"><button name="action" value="reset">Restore defaults</button></form>
  </main>`)
}

export function supportViewPage(support: { title: string, expires: number },
  frames: { id: string, title: string, page: string }[], frame: string | null) {
  const selected = frames.find(item => item.id === frame) ?? frames[0]
  return html('Read-only support view', `<header class="topbar">
    <strong>Read-only support view</strong>
    <form method="post" action="/admin/support"><button name="action" value="exit">Exit support view</button></form>
  </header>
  <main id="main" class="canvas">
    <h1>${escape(support.title)}</h1>
    <p>Support access expires at ${escape(new Date(support.expires).toISOString().slice(11, 16))} UTC.</p>
    ${selected ? `<nav aria-label="Frames"><ul class="members">${frames.map(item =>
      `<li><a href="/admin/support?frame=${escape(item.id)}">${escape(item.page)} · ${escape(item.title)}</a></li>`).join('')}</ul></nav>
      <div class="prototype-screen"><iframe sandbox title="${escape(selected.title)} preview"
        src="/admin/support/preview?frame=${escape(selected.id)}"></iframe></div>` : '<p>This canvas has no saved frames.</p>'}
  </main>`)
}

export function errorPage(title: string, message: string) {
  return html(title, `<header class="topbar">${brand}</header><main id="main" class="error-page">
    <h1>${escape(title)}</h1><p>${escape(message)}</p><a href="/">Back to canvases</a></main>`)
}

export function designSystemPage(name: string, canvas: Canvas & { pages: Page[] }, system: ReturnType<typeof readSystem>,
  components: ReturnType<typeof readComponents>, releases: (ReturnType<typeof listLibraries>[number] & { team: Workspace })[], frames: FrameSummary[]) {
  const path = '/canvas/' + canvas.id + '/design-system'
  const editable = canvas.role === 'owner' || canvas.role === 'edit'
  const hidden = (field: string, value: string | number) => `<input type="hidden" name="${field}" value="${escape(String(value))}">`
  const opts = (values: { id: string, name: string }[], picked?: string) => values.map(value =>
    `<option value="${value.id}"${value.id === picked ? ' selected' : ''}>${escape(value.name)}</option>`).join('')
  const frameOptions = opts(frames.map(frame => ({ id: frame.id, name: frame.title })))
  const pageOptions = opts(canvas.pages.map(page => ({ id: page.id, name: page.title })))
  const systemForm = (body: string) => `<form method="post" action="${path}">${hidden('revision', system.revision)}${body}</form>`
  const componentForm = (body: string) => `<form method="post" action="${path}/components">${hidden('revision', components.revision)}${body}</form>`
  const tokenFields = (token?: typeof system.tokens[number]) => `
    ${token ? hidden('token', token.id) : ''}
    <label>Token name<input required name="name" value="${escape(token?.name ?? '')}"></label>
    ${token ? '' : '<label>Type<select name="kind"><option>color</option><option>size</option><option>number</option><option>text</option></select></label>'}
    <label>Base value<input required name="value" value="${escape(token?.value ?? '')}"></label>
    <label>Alias<select name="alias"><option value="">None</option>${opts(system.tokens.filter(item => item.id !== token?.id), token?.alias)}</select></label>
    <button name="operation" value="token">${token ? 'Save token' : 'Add token'}</button>
    ${token ? '<button name="operation" value="remove-token" formnovalidate>Delete token</button>' : ''}`
  const definitionFields = (component?: typeof components.definitions[number]) => `
    ${component ? hidden('component', component.id) : ''}
    <label>Name<input name="title" value="${escape(component?.title ?? '')}"></label>
    <label>Markup<textarea name="source" rows="4">${escape(component?.source ?? '')}</textarea></label>
    <label>Fill<input name="fill" value="${component?.fill ?? '#ffffff'}"></label>
    <label>Part IDs, separated by commas<input name="parts" value="${component?.parts.join(', ') ?? ''}"></label>
    <label>Use an existing frame<select name="fromFrame"><option value="">Enter markup</option>${frameOptions}</select></label>
    <button name="operation" value="define">${component ? 'Save definition' : 'Create component'}</button>`
  return shell('Design system', name, `<main id="main" class="gallery"><h1>Design system</h1>
    <a href="/canvas/${canvas.id}">${escape(canvas.title)}</a>
    ${editable ? `<a href="/canvas/${canvas.id}/storybook">Import Storybook components</a>` : ''}
    <section class="canvas-access" id="tokens"><h2>Tokens and themes</h2>
      <nav aria-label="Export tokens">${['css','json','tailwind','markdown'].map(format => `<a href="${path}/export?format=${format}">${format.toUpperCase()}</a>`).join('')}</nav>
      <ul>${system.tokens.map(token => `<li><details><summary>${escape(token.name)} · ${escape(token.value)}</summary>
        ${editable ? systemForm(tokenFields(token)) + (system.themes.length > 1 ? systemForm(`
          ${hidden('token', token.id)}<label>Theme<select name="theme">${opts(system.themes.filter(theme => theme.id !== 'default'))}</select></label>
          <label>Override value, blank to inherit<input name="value"></label><button name="operation" value="override">Save override</button>`) : '') : ''}
      </details></li>`).join('')}</ul>
      ${editable ? systemForm(tokenFields()) + systemForm(`
        <label>Theme name<input required name="name"></label><button name="operation" value="theme">Create theme</button>`) + systemForm(`
        <label>Theme<select name="theme"><option value="">Inherit canvas</option>${opts(system.themes, system.defaultTheme)}</select></label>
        <label>Scope<select name="frame"><option value="">Entire canvas</option>${frameOptions}</select></label>
        <button name="operation" value="activate">Set theme</button><button name="operation" value="remove-theme">Delete theme</button>`) +
        (frames.length && system.tokens.length ? systemForm(`
          <label>Color token<select name="token">${opts(system.tokens.filter(token => token.kind === 'color'))}</select></label>
          <label>Frame<select name="frame">${frameOptions}</select></label><label>Layer ID, blank for frame fill<input name="layer"></label>
          <button name="operation" value="bind">Bind fill</button><button name="operation" value="unbind">Unbind fill</button>`) : '') : ''}
    </section>
    <section class="canvas-access" id="components"><h2>Components</h2>
      ${components.definitions.map(component => `<details><summary>${escape(component.title)}${component.deleted ? ' · Archived' : ''}</summary>
        <p>ID <code>${component.id}</code></p><a href="${path}/preview?component=${component.id}">Preview component</a>
        ${editable ? componentForm(`${hidden('component', component.id)}<button name="operation" value="${component.deleted ? 'restore' : 'delete'}">${component.deleted ? 'Restore' : 'Archive'}</button>`) : ''}
        ${editable && !component.deleted ? componentForm(definitionFields(component)) + componentForm(`
          ${hidden('component', component.id)}<label>Page<select name="page">${pageOptions}</select></label>
          <button name="operation" value="insert">Insert linked instance</button>`) : ''}</details>`).join('')}
      ${editable ? componentForm(definitionFields()) : ''}
      ${editable ? components.instances.filter(instance => !instance.library && frames.some(frame => frame.id === instance.frame)).map(instance => `
        <details><summary>Instance · ${escape(frames.find(frame => frame.id === instance.frame)!.title)}</summary>${componentForm(`
          ${hidden('frame', instance.frame)}<label>Override title<input name="title" value="${escape(instance.overrides.title ?? '')}"></label>
          <label>Override fill<input name="fill" value="${escape(instance.overrides.fill ?? '')}"></label>
          <button name="operation" value="override">Save overrides</button><button name="operation" value="reset">Reset</button>
          <button name="operation" value="detach">Detach</button>`)}</details>`).join('') : ''}
    </section>
    <section class="canvas-access" id="libraries"><h2>Workspace libraries</h2>
      ${releases.map(release => {
        const form = (body: string) => `<form method="post" action="${path}/library">
          ${hidden('revision', components.revision)}${hidden('workspace', release.team.id)}${hidden('source', release.canvas)}
          ${hidden('version', release.version)}${body}</form>`
        return `<details><summary>${escape(release.team.name)} · ${escape(release.title)} · Release ${release.version}</summary>
          <ul>${release.components.map(item => `<li>${escape(item.title)}</li>`).join('')}</ul>
          ${editable ? form(`<label>Component<select name="component">${opts(release.components.map(item => ({ id: item.id, name: item.title })))}</select></label>
            <label>Page<select name="page">${pageOptions}</select></label><button name="operation" value="import">Import linked component</button>
            <button name="operation" value="update">Apply release to linked instances</button>`) +
            components.instances.filter(instance => instance.library?.workspace === release.team.id && instance.library.id === release.canvas && frames.some(frame => frame.id === instance.frame))
              .map(instance => form(`${hidden('frame', instance.frame)}<label>Override title<input name="title" value="${escape(instance.overrides.title ?? '')}"></label>
                <label>Override fill<input name="fill" value="${escape(instance.overrides.fill ?? '')}"></label>
                <button name="operation" value="override">Save library instance overrides</button>`)).join('') : ''}
        </details>`
      }).join('') || '<p>No workspace library releases available.</p>'}
    </section>
  </main>`)
}

export function libraryPage(name: string, team: Workspace, releases: ReturnType<typeof listLibraries>,
  sources: (Canvas & { revision: number, version: number })[]) {
  const path = '/workspace/' + team.id + '/library'
  return shell('Workspace library', name, `<main id="main" class="gallery">
    <h1>Workspace library</h1><a href="/workspace/${team.id}">${escape(team.name)}</a>
    <ul>${releases.map(release => `<li>${escape(release.title)} · Release ${release.version} · ${release.components.length} components</li>`).join('')}</ul>
    ${sources.map(canvas => `<form class="canvas-access" method="post" action="${path}">
      <h2>${escape(canvas.title)}</h2><input type="hidden" name="source" value="${canvas.id}">
      <input type="hidden" name="version" value="${canvas.version}"><input type="hidden" name="revision" value="${canvas.revision}">
      <button name="operation" value="publish">Publish component release</button>
      ${releases.some(item => item.canvas === canvas.id) ? '<button name="operation" value="unpublish">Withdraw release</button>' : ''}
    </form>`).join('')}
  </main>`)
}

export function agentConnectionsPage(name: string, canvas: Canvas,
  connections: { id: string, label: string, scope: string, expires_at: number, oauth_client: string | null,
    allow_tasks: number, allow_intake: number }[], key?: string) {
  const path = '/canvas/' + canvas.id + '/agent-connections'
  const editable = canvas.role === 'owner' || canvas.role === 'edit'
  const date = new Intl.DateTimeFormat(appearance().locale, { dateStyle: 'medium', timeStyle: 'short' })
  return shell('Agent connections', name, `<main id="main" class="gallery">
    <h1>Agent connections</h1><a href="/canvas/${canvas.id}">${escape(canvas.title)}</a>
    ${key ? `<p role="status">Copy this key now. It is shown once.</p>
    <label>Agent key<input type="text" value="${escape(key)}" readonly autocomplete="off" spellcheck="false"></label>` : ''}
    <p>Use the MCP endpoint <code>/api/v1/mcp</code> with this key as a bearer token. Keys expire after 24 hours.</p>
    <form class="canvas-access" method="post" action="${path}">
      <label>Connection label<input required name="label" maxlength="80"></label>
      <label>Access<select name="scope"><option value="view">Read frames</option>
        ${editable ? '<option value="edit">Read and replace frame markup</option>' : ''}</select></label>
      ${editable ? '<label><input type="checkbox" name="allowTasks"> Limit this edit key to running my queued design tasks</label>' : ''}
      ${editable ? '<label><input type="checkbox" name="allowIntake"> Limit this edit key to submitting design briefs</label>' : ''}
      <button name="action" value="issue">Create key</button>
    </form>
    <ul>${connections.map(connection => `<li><strong>${escape(connection.label)}</strong>
      · ${connection.allow_intake ? 'Task intake only' : connection.allow_tasks ? 'Design tasks only'
        : connection.scope === 'edit' ? 'Read and edit' : 'Read only'} · Expires ${date.format(connection.expires_at)}
      <form method="post" action="${path}"><input type="hidden" name="id" value="${connection.id}">
        ${connection.oauth_client ? '' : `<button name="action" value="rotate"${connection.scope === 'edit' && !editable ? ' disabled' : ''}>Rotate key</button>`}
        <button name="action" value="revoke">Revoke key</button></form></li>`).join('')}</ul>
  </main>`)
}

export function designSkillsPage(name: string, canvas: Canvas, skills: ReturnType<typeof taskSkills>) {
  const path = '/canvas/' + canvas.id + '/design-skills'
  const fields = (title = '', instructions = '') =>
    `<label>Skill title<input name="title" required maxlength="80" value="${escape(title)}"></label>
    <label>Design instructions<textarea name="instructions" required maxlength="2000">${escape(instructions)}</textarea></label>`
  return shell('Design skills', name, `<main id="main" class="gallery">
    <h1>Design skills</h1><a href="/canvas/${canvas.id}/design-tasks">Design tasks</a>
    <form class="canvas-access" method="post" action="${path}">
      ${fields()}<label>Skill visibility<select name="scope"><option value="account">Personal</option>
      ${canvas.manage_members ? '<option value="canvas">Canvas editors</option>' : ''}</select></label>
      <button name="action" value="create">Create skill</button>
    </form>
    ${skills.map(skill => `<details class="canvas-access"><summary>${escape(skill.title)} · ${skill.scope === 'account' ? 'Personal' : 'Canvas'}</summary>
      ${skill.scope === 'account' || canvas.manage_members ? `<form method="post" action="${path}">
        <input type="hidden" name="id" value="${skill.id}"><input type="hidden" name="scope" value="${skill.scope}">
        <input type="hidden" name="revision" value="${skill.revision}">${fields(skill.title, skill.instructions)}
        <button name="action" value="edit">Save skill</button>
        <button name="action" value="remove" formnovalidate>Remove skill</button>
      </form>` : `<p>${escape(skill.instructions)}</p>`}</details>`).join('')}
  </main>`)
}

export function modelAccountsPage(name: string, settings: ReturnType<ReturnType<typeof createModelAccounts>['list']>) {
  const path = '/account/models'
  const key = '<label>Provider API key<input type="password" name="key" autocomplete="new-password" required maxlength="512"></label>'
  const defaultAccount = settings.accounts.find(account => account.id === settings.default?.connection)
  const defaultAvailable = settings.enabled && settings.default && defaultAccount?.revoked_at === null &&
    defaultAccount.models.some(model => model === settings.default?.model)
  return shell('Model accounts', name, `<main id="main" class="gallery">
    <h1>Model accounts</h1><a href="/account">Account</a>
    ${settings.enabled ? `<p>Hosted runs use the selected provider account’s quota and billing. Local workers can still run design tasks.</p>
    <form class="canvas-access" method="post" action="${path}">
      <label>Provider<select name="provider">${Object.entries(modelProviders).map(([id, provider]) =>
        `<option value="${id}">${provider.label}</option>`).join('')}</select></label>
      <label>Account label<input name="label" required maxlength="60"></label>${key}
      <button name="action" value="connect">Connect provider</button>
    </form>` : '<p>Hosted model connections require instance configuration. Local task workers are available.</p>'}
    ${settings.default ? `<p>Hosted default ${escape(settings.default.model)}${defaultAvailable ? '' : ' · Unavailable'}</p>
      <form method="post" action="${path}"><button name="action" value="local-default">Clear hosted default</button></form>` : ''}
    ${settings.accounts.map(account => `<details class="canvas-access">
      <summary>${escape(account.label)} · ${modelProviders[account.provider].label} · ${account.revoked_at === null ? 'Connected' : 'Disconnected'}</summary>
      ${settings.enabled ? `<form method="post" action="${path}">
        <input type="hidden" name="connection" value="${account.id}">
        <input type="hidden" name="provider" value="${account.provider}">
        <input type="hidden" name="revision" value="${account.revision}">
        <label>Account label<input name="label" required maxlength="60" value="${escape(account.label)}"></label>${key}
        <button name="action" value="connect">Reconnect provider</button>
      </form>` : ''}
      ${account.revoked_at === null ? `<form method="post" action="${path}">
        <input type="hidden" name="connection" value="${account.id}">
        <input type="hidden" name="revision" value="${account.revision}">
        ${settings.enabled && account.models.length ? `<label>Model<select name="model">${account.models.map(model =>
          `<option value="${escape(model)}">${escape(model)}</option>`).join('')}</select></label>
        <button name="action" value="default">Set hosted default</button>` : settings.enabled ? '<p>No supported design models are available on this account.</p>' : ''}
        ${settings.enabled ? '<button name="action" value="refresh-catalog">Refresh models</button>' : ''}
        <button name="action" value="disconnect">Disconnect</button>
      </form>` : ''}
    </details>`).join('')}
    ${settings.usage.length ? `<section><h2>Recent reported usage</h2><ul>${settings.usage.map(row =>
      `<li>${modelProviders[row.provider].label} · ${escape(row.model)} · ${row.input_tokens ?? 'Unreported'} input tokens ·
        ${row.output_tokens ?? 'Unreported'} output tokens</li>`).join('')}</ul></section>` : ''}
  </main>`)
}

export function designTasksPage(name: string, canvas: Canvas & { pages: Page[] },
  tasks: ReturnType<ReturnType<typeof createDesignTasks>['list']>,
  shared: ReturnType<ReturnType<typeof createDesignTasks>['sharedProgress']>, media: ReturnType<typeof listMedia>,
  skills: ReturnType<typeof taskSkills>, references: FrameSummary[],
  models: ReturnType<ReturnType<typeof createModelAccounts>['list']> | undefined,
  intake: { comment?: ReturnType<typeof taskComment>, page?: string, frame?: string, localRunners?: number, repositoryImport?: boolean }) {
  const path = '/canvas/' + canvas.id + '/design-tasks'
  const editable = canvas.role === 'owner' || canvas.role === 'edit'
  const images = media.filter(item => item.kind === 'image')
  const statuses: Record<string, string> = { queued: 'Queued', running: 'Running', completed: 'Completed', failed: 'Failed', stopped: 'Stopped' }
  const choice = models?.default
  const hostedDefault = models?.enabled && choice && models.accounts.some(account =>
    account.id === choice.connection && account.revoked_at === null && account.models.some(model => model === choice.model))
    ? choice.model : undefined
  const specialties = [...taskSpecialists].map(([value, label]) => `<option value="${value}">${label}</option>`).join('')
  const preview = (id: string, saved: { attempt: number, slot: number, sequence: number, title: string }) =>
    `<iframe sandbox loading="lazy" title="Preview of ${escape(saved.title)}"
      src="${path}/${id}/preview?attempt=${saved.attempt}&amp;slot=${saved.slot}&amp;sequence=${saved.sequence}"></iframe>`
  return shell('Design tasks', name, `<main id="main" class="gallery">
    <h1>Design tasks</h1><a href="/canvas/${canvas.id}">${escape(canvas.title)}</a>
    ${editable && intake.repositoryImport ? `<a href="/canvas/${canvas.id}/repository-import">Import repository screens</a>` : ''}
    ${editable ? `<p>${intake.localRunners ? `${intake.localRunners} local runner${intake.localRunners === 1 ? ' is' : 's are'} online.`
      : 'No local runner has checked in. Local tasks stay queued until a worker claims them.'} <a href="/canvas/${canvas.id}/agent-connections">Manage agent access</a>.</p>
      <form class="canvas-access" method="post" action="${path}">
        <input type="hidden" name="requestId" value="${randomUUID()}">
        ${intake.comment ? `<input type="hidden" name="comment" value="${intake.comment.id}">
          <p><a href="/canvas/${canvas.id}#thread-${intake.comment.thread}">Source comment thread</a></p>` : ''}
        <label>Destination page<select name="page" required>${canvas.pages.map(page =>
          `<option value="${page.id}"${page.id === intake.page ? ' selected' : ''}>${escape(page.title)}</option>`).join('')}</select></label>
        <label>Design brief<textarea name="brief" required maxlength="8000">${escape(intake.comment?.body ?? '')}</textarea></label>
        <label>Drafts<input name="drafts" type="number" required value="1" min="1" max="3"></label>
        ${models?.enabled ? `<label>Runner<select name="runner"><option value="local">Local worker</option>
          ${hostedDefault ? `<option value="hosted">Hosted default · ${escape(hostedDefault)}</option>` : ''}</select></label>
          <p>Hosted runs send the brief and selected design context to your provider. <a href="/account/models">Manage model accounts</a></p>` : ''}
        <label for="task-specialist">Specialist</label><select id="task-specialist" name="specialist">${specialties}</select>
        <details><summary>Specialist pipeline</summary>
          ${[2, 3, 4].map(step => `<label for="task-stage-${step}">Stage ${step}</label>
            <select id="task-stage-${step}" name="stage${step}"><option value="">None</option>${specialties}</select>`).join('')}
        </details>
        <label><input type="checkbox" name="includeGuidance"> Include this canvas’s design guidance</label>
        <label><input type="checkbox" name="includeTokens"> Include design tokens</label>
        <label><input type="checkbox" name="suggestGuidance"> Let the worker suggest guidance for review</label>
        <label><input type="checkbox" name="shareProgress"> Let signed-in canvas collaborators preview drafts while the task runs</label>
        <details${intake.frame ? ' open' : ''}><summary>Skills and frame references</summary>
          <a href="/canvas/${canvas.id}/design-skills">Manage skills</a>
          ${skills.length ? `<fieldset><legend>Choose up to four skills</legend>${skills.map(skill =>
            `<label><input type="checkbox" name="skill:${skill.id}"> ${escape(skill.title)} · ${skill.scope}</label>`).join('')}</fieldset>` : ''}
          ${references.length ? `<fieldset><legend>Choose up to three frame references</legend>${references.map(frame =>
            `<label><input type="checkbox" name="context-frame:${frame.id}"${frame.id === intake.frame ? ' checked' : ''}> ${escape(frame.title)}</label>`).join('')}</fieldset>` : ''}
        </details>
        ${images.length ? `<fieldset><legend>Reference images</legend><p>Select up to three images totaling 3 MiB.</p>
          ${images.map(image => `<label><input type="checkbox" name="image:${image.id}"> ${escape(image.name)}</label>`).join('')}</fieldset>` : ''}
        <button name="action" value="queue">Queue task</button>
      </form>` : ''}
    <section data-shared-progress data-shared-key="${createHash('sha256').update(JSON.stringify(shared)).digest('base64url')}">
      ${shared.length ? `<h2>Shared drafts in progress</h2><ul>${shared.map(saved =>
        `<li><p>${escape(saved.title)} · ${saved.stage}</p>${preview(saved.id, saved)}</li>`).join('')}</ul>` : ''}
    </section>
    ${tasks.length ? `<ul data-task-list>${tasks.map(task => {
      const pending = task.state === 'queued' || task.state === 'running'
      const retryable = task.state === 'failed' || task.state === 'stopped'
      const frames = task.output ? JSON.parse(task.output) as string[] : []
      const attachments = JSON.parse(task.attachments) as string[]
      const pipeline = task.pipeline ? JSON.parse(task.pipeline) as string[] : [task.specialist]
      const key = createHash('sha256').update(JSON.stringify(task)).digest('base64url')
      return `<li data-task="${task.id}" data-task-key="${key}"${pending ? ' data-task-pending' : ''}>
        <p>${escape(task.brief)}</p><p role="status">${statuses[task.state]} · ${taskSpecialists.get(pipeline[task.pipeline_step] ?? '') ?? 'General design'}${pipeline.length > 1 ? ` · Stage ${task.pipeline_step + 1} of ${pipeline.length}` : ''}${task.model_id ? ' · ' + escape(task.model_id) : ''}${task.failure ? ' · ' + escape(task.failure) : ''}</p>
        ${task.source_thread ? `<a href="/canvas/${canvas.id}#thread-${task.source_thread}">Source comment thread</a>` : task.intake === 'integration' ? '<p>Submitted by an integration</p>' : ''}
        ${attachments.length ? `<p>References: ${attachments.map(id => escape(images.find(image => image.id === id)?.name ?? 'Unavailable image')).join(', ')}</p>` : ''}
        ${frames.map((id, index) => `<a href="/canvas/${canvas.id}?page=${task.page_id}&amp;frame=${id}">Open draft ${index + 1}</a>`).join(' ')}
        ${task.checkpoints.filter(saved => task.state !== 'completed' || saved.recovered_frame).map(saved => `<section>
          <h2>${escape(saved.title)}</h2><p>Attempt ${saved.attempt} · Draft ${saved.slot} · ${saved.stage}</p>
          ${preview(task.id, saved)}
          ${saved.recovered_frame ? `<a href="/canvas/${canvas.id}?frame=${saved.recovered_frame}">Open recovered draft</a>`
            : editable && retryable ? `<form method="post" action="${path}">
              <input type="hidden" name="task" value="${task.id}"><input type="hidden" name="attempt" value="${saved.attempt}">
              <input type="hidden" name="slot" value="${saved.slot}"><button name="action" value="recover">Save draft to page</button>
            </form>` : ''}
        </section>`).join('')}
        ${task.feedback.length ? `<ul>${task.feedback.map(feedback => `<li><p>${escape(feedback.body)}</p>
          <p>${feedback.answer ? escape(feedback.answer) : 'Awaiting a worker response'}</p></li>`).join('')}</ul>` : ''}
        ${editable && task.feedback.length < 20 ? `<form method="post" action="${path}">
          <input type="hidden" name="task" value="${task.id}"><input type="hidden" name="feedback" value="${randomUUID()}">
          <label>Feedback<textarea name="message" required maxlength="2000"></textarea></label>
          <button name="action" value="feedback">${pending ? 'Send feedback' : 'Queue follow-up'}</button>
        </form>` : ''}
        ${editable && (pending || retryable) ? `<form method="post" action="${path}">
          <input type="hidden" name="task" value="${task.id}"><button name="action" value="${pending ? 'stop' : 'retry'}">${pending ? 'Stop task' : 'Retry task'}</button>
          ${retryable && task.model_id ? '<button name="action" value="retry-local">Retry with local worker</button>' : ''}
          ${pending ? `<button name="action" value="${task.share_progress ? 'hide-progress' : 'share-progress'}">${task.share_progress ? 'Make preview private' : 'Share preview with collaborators'}</button>` : ''}
        </form>` : ''}</li>`
    }).join('')}</ul>` : '<p>No tasks yet.</p>'}
    <script src="/assets/design-tasks.js" defer></script>
  </main>`)
}

export function agentConsentPage(name: string, client: string, request: { id: string, scope: string }, canvases: Canvas[]) {
  const access = request.scope === 'edit' ? 'read and replace frame markup' : 'read visible frames'
  return shell('Connect an agent', name, `<main id="main" class="gallery">
    <h1>Connect ${escape(client)}</h1><p>This client is requesting permission to ${access} in one canvas for up to 24 hours.</p>
    <form class="canvas-access" method="post" action="/oauth/agent/consent">
      <input type="hidden" name="request" value="${escape(request.id)}">
      ${canvases.length ? `<label>Canvas<select name="canvas" required><option value="">Select a canvas</option>
        ${canvases.map(canvas => `<option value="${canvas.id}">${escape(canvas.title)}</option>`).join('')}</select></label>
        <button name="decision" value="approve">Allow access</button>` : '<p>You have no canvases with the requested access.</p>'}
      <button name="decision" value="deny" formnovalidate>Deny access</button>
    </form>
  </main>`)
}

export function mediaPage(name: string, canvas: Canvas & { pages: Page[] }, media: ReturnType<typeof listMedia>,
  frames: Frame[], importEnabled: boolean, pdfEnabled: boolean, websiteEnabled: boolean, imageToolsEnabled: boolean, metaEnabled: boolean) {
  const path = '/canvas/' + canvas.id + '/media'
  const editable = canvas.role === 'owner' || canvas.role === 'edit'
  const options = (kind: 'font' | 'image', selected: string | null | undefined) => media.filter(item => item.kind === kind)
    .map(item => `<option value="${item.id}"${selected === item.id ? ' selected' : ''}>${escape(item.name)}</option>`).join('')
  return shell('Fonts and media', name, `<main id="main" class="gallery">
    <h1>Fonts and media</h1><a href="/canvas/${canvas.id}">${escape(canvas.title)}</a>
    ${metaEnabled ? `<p><a href="/canvas/${canvas.id}/meta-creatives">Import Meta creatives</a></p>` : ''}
    ${editable && imageToolsEnabled ? `<a href="/canvas/${canvas.id}/image-tools">Image tools</a>` : ''}
    ${editable ? `<form class="canvas-access" method="post" action="/canvas/${canvas.id}/import" enctype="multipart/form-data" data-design-import>
      <h2>Import as frames</h2>
      <label>Destination page<select name="page" required>${canvas.pages.map(page =>
        `<option value="${page.id}">${escape(page.title)}</option>`).join('')}</select></label>
      <label>Design file<input name="file" type="file" accept="${pdfEnabled ? '.svg,.pdf' : '.svg'}" required></label>
      ${pdfEnabled ? '<label>PDF page numbers<input name="pages" value="1" maxlength="20" aria-describedby="pdf-pages"></label><p id="pdf-pages">Separate up to four page numbers with commas. The import places them in that order as image frames.</p>'
        : '<p>PDF import requires the configured renderer.</p>'}
      <button>Import design</button>
    </form>` : ''}
    ${editable && websiteEnabled ? `<form class="canvas-access" method="post" action="/canvas/${canvas.id}/website-capture">
      <h2>Import a website</h2>
      <label>Destination page<select name="page" required>${canvas.pages.map(page =>
        `<option value="${page.id}">${escape(page.title)}</option>`).join('')}</select></label>
      <label>Approved website URL<input required type="url" name="url" maxlength="2048"></label>
      <label>Viewport width<input required type="number" name="width" min="320" max="1600" value="1280"></label>
      <label>Viewport height<input required type="number" name="height" min="240" max="1200" value="720"></label>
      <button name="operation" value="discover">Find pages</button>
    </form>` : ''}
    ${editable ? `<form class="canvas-access" method="post" action="${path}" enctype="multipart/form-data" data-media-upload>
      <label>Asset name<input required name="name" maxlength="80"></label><label>Kind<select name="kind">
        <option value="font">WOFF2 font</option><option value="image">PNG or SVG image</option></select></label>
      <label>File<input name="file" type="file" accept=".woff2,.png,.svg" required></label>
      <p>Choose a file or paste a PNG or SVG.</p><button>Upload</button>
    </form><script src="/assets/media-upload.js" defer></script>` : ''}
    ${editable && importEnabled ? `<form class="canvas-access" method="post" action="${path}">
      <label>Asset name<input required name="name" maxlength="80"></label>
      <label>Approved image URL<input required type="url" name="url" maxlength="2048"></label>
      <button name="operation" value="import-url">Import image</button>
    </form>` : ''}
    <ul>${media.map(item => `<li><a href="${path}/${item.id}" download>${escape(item.name)}</a> · ${item.kind} ${editable ? `<form method="post" action="${path}">
      <input type="hidden" name="id" value="${item.id}"><button name="operation" value="remove">Remove asset</button></form>` : ''}</li>`).join('')}</ul>
    ${editable ? frames.filter(frame => !frame.locked).map(frame => {
      const stored = JSON.parse(frame.media_document) as { font?: string, image?: string, x?: number, y?: number, w?: number, h?: number }
      return `<details class="canvas-access">
      <summary>${escape(frame.title)}</summary>
      <form method="post" action="${path}"><input type="hidden" name="frame" value="${frame.id}">
        <input type="hidden" name="revision" value="${frame.revision}">
        <label>Font<select name="font"><option value="">System font</option>${options('font', stored.font)}</select></label>
        <label>Image fill<select name="image"><option value="">No image</option>${options('image', stored.image)}</select></label>
        <fieldset><legend>Crop percentages</legend>
          ${[['x','Left',(stored.x ?? 0) * 100],['y','Top',(stored.y ?? 0) * 100],['w','Width',(stored.w ?? 1) * 100],['h','Height',(stored.h ?? 1) * 100]].map(([key,label,value]) =>
            `<label>${label}<input name="${key}" type="number" step="any" min="0" max="100" value="${value}"></label>`).join('')}
        </fieldset>
        <button name="operation" value="apply">Apply media</button>
      </form>
      <a href="/canvas/${canvas.id}/frames/${frame.id}/preview">Preview</a>
      <a href="/canvas/${canvas.id}/frames/${frame.id}/preview?export=1">Export HTML</a>
    </details>`}).join('') : ''}
  </main>`)
}

export function imageToolsPage(name: string, canvas: Canvas, media: ReturnType<typeof listMedia>,
  tools: ReturnType<ReturnType<typeof createImageTools>['settings']>, matches?: { id: string, name: string, tags: string }[], query = '') {
  const path = '/canvas/' + canvas.id + '/image-tools'
  const pngs = media.filter(item => item.mime === 'image/png' && item.size <= 3 * 1024 * 1024)
  const models = (capability: 'models' | 'imageModels') => tools.accounts.flatMap(account => account[capability].map(model =>
    `<option value="${escape(account.id + ':' + model)}">${escape(account.label + ' · ' + model)}</option>`)).join('')
  const selection = (items: string) => `<label>Model account<select name="selection" required><option value="">Choose a model</option>${items}</select></label>`
  const descriptionModels = models('models'), generationModels = models('imageModels')
  return shell('Image tools', name, `<main class="gallery" id="main"><h1>Image tools</h1>
    <a href="/canvas/${canvas.id}/media">Back to fonts and media</a>
    ${tools.enabled ? `<section class="canvas-access"><h2>Icon catalog</h2><form method="post" action="${path}">
      <label>Search icons <input name="query" maxlength="100" value="${escape(query)}"></label>
      <button name="action" value="search">Search</button></form>
      ${matches?.length ? `<ul>${matches.map(icon => `<li><form method="post" action="${path}">
        <input type="hidden" name="icon" value="${escape(icon.id)}"><button name="action" value="import">Import ${escape(icon.name)}</button>
        <span>${escape(icon.tags)}</span></form></li>`).join('')}</ul>` : matches ? '<p>No icons matched.</p>' : ''}
    </section>
    ${descriptionModels || generationModels ? `<p>${tools.remaining} provider requests available for this canvas.</p>` : '<p><a href="/account/models">Connect a model account</a> to describe or generate images.</p>'}
    ${descriptionModels && pngs.length ? `<form class="canvas-access" method="post" action="${path}"><h2>Describe an image</h2>
      <input type="hidden" name="requestId" value="${randomUUID()}">
      <label>Canvas image <select name="asset" required>${pngs.map(asset => `<option value="${asset.id}">${escape(asset.name)}</option>`).join('')}</select></label>
      ${selection(descriptionModels)}<label><input type="checkbox" name="consent" required>Send this image to the selected model provider. Provider charges may apply.</label>
      <button name="action" value="describe">Describe image</button></form>` : ''}
    ${generationModels ? `<form class="canvas-access" method="post" action="${path}"><h2>Generate an image</h2>
      <input type="hidden" name="requestId" value="${randomUUID()}"><label>Asset name <input name="name" maxlength="80" required></label>
      <label>Image prompt <textarea name="prompt" maxlength="2000" required></textarea></label>
      <label>Size <select name="size"><option>1024x1024</option><option>1024x1536</option><option>1536x1024</option></select></label>
      ${selection(generationModels)}<label><input type="checkbox" name="consent" required>Send this prompt to the selected model provider. Provider charges may apply.</label>
      <button name="action" value="generate">Generate image</button></form>` : ''}` : '<p>Image tools are disabled on this instance.</p>'}
    ${Object.keys(tools.descriptions).length ? `<section class="canvas-access"><h2>Image descriptions</h2><dl>${media.filter(asset => tools.descriptions[asset.id])
      .map(asset => `<dt>${escape(asset.name)}</dt><dd>${escape(tools.descriptions[asset.id] ?? '')}</dd>`).join('')}</dl></section>` : ''}
  </main>`)
}

export function repositoryImportPage(name: string, canvas: Canvas & { pages: Page[] }, state: ReturnType<ReturnType<typeof createRepositoryImport>['list']>,
  browser?: { id: string, repository: string, path: string, commit: string, entries: { name: string, path: string, type: string }[] }) {
  const path = `/canvas/${canvas.id}/repository-import`
  const hidden = (key: string, value: string) => `<input type="hidden" name="${key}" value="${escape(value)}">`
  const browse = (id: string, directory: string, label: string) => `<form method="post" action="${path}">${hidden('id', id)}${hidden('path', directory)}
    <button name="action" value="browse">${escape(label)}</button></form>`
  return shell('Repository screens', name, `<main id="main" class="gallery"><h1>Repository screens</h1>
    <a href="/canvas/${canvas.id}/design-tasks">Design tasks</a>
    ${state.enabled ? `<form class="canvas-access" method="post" action="${path}">
      <label>GitHub repository<input name="repository" required placeholder="owner/repository"></label>
      <label>Fine-grained read token<input name="token" type="password" required autocomplete="off" spellcheck="false"></label>
      <button name="action" value="connect">Connect repository</button></form>` : '<p>Repository import is unavailable on this instance.</p>'}
    ${state.grants.map(item => `<section class="canvas-access"><h2>${escape(item.repository)}</h2>${browse(item.id, '', 'Browse source')}
      <form method="post" action="${path}">${hidden('id', item.id)}<button name="action" value="disconnect">Disconnect</button></form></section>`).join('')}
    ${browser ? `<section class="canvas-access"><h2>${escape(browser.repository + (browser.path ? '/' + browser.path : ''))}</h2>
      ${browser.path ? browse(browser.id, browser.path.split('/').slice(0, -1).join('/'), 'Up one directory') : ''}
      ${browser.entries.map(entry => entry.type === 'dir' ? browse(browser.id, entry.path, entry.name) : `<details><summary>${escape(entry.name)}</summary>
        <form method="post" action="${path}">${hidden('id', browser.id)}${hidden('path', entry.path)}${hidden('commit', browser.commit)}
          ${hidden('requestId', randomUUID())}<label>Destination page<select name="page" required>${canvas.pages.map(page =>
            `<option value="${page.id}">${escape(page.title)}</option>`).join('')}</select></label>
          <label>Sketch brief<textarea name="brief" maxlength="4000"></textarea></label>
          <button name="action" value="queue">Queue a sketch</button><button name="action" value="guidance" formnovalidate>Propose source colors</button>
        </form></details>`).join('') || '<p>No supported source files in this directory.</p>'}</section>` : ''}
    ${state.cards.length ? `<section class="canvas-access"><h2>Sketch cards</h2><ul>${state.cards.map(card =>
      `<li>${escape(card.repository + '/' + card.path)} · ${escape(card.state)}${card.connected ? '' : ' · Source disconnected'}
        ${card.frames.map(frame => `<a href="/canvas/${canvas.id}?page=${frame.page}&amp;frame=${frame.id}">Open generated frame</a>`).join(' ')}</li>`).join('')}</ul></section>` : ''}
    </main>`)
}

export function automationsPage(name: string, canvas: Canvas & { pages: Page[] }, workflows: ReturnType<ReturnType<typeof createAutomations>['list']>,
  slack?: SlackDeliveryStatus[], metaEnabled = false, ticketGrants: { id: string, repository: string }[] = []) {
  type Workflow = typeof workflows[number]
  const path = `/canvas/${canvas.id}/automations`
  const fields = (flow?: Workflow) => {
    const schedule = flow?.definition.schedule
    const options = (list: string[], current?: string) => list.map(value =>
      `<option${current === value ? ' selected' : ''}>${escape(value)}</option>`).join('')
    return `<label>Name<input name="name" required maxlength="80" value="${escape(flow?.name ?? '')}"></label>
      <label>Trigger<select name="trigger">${options(['manual', 'approval', 'schedule'], flow?.trigger)}</select></label>
      <label>State<select name="enabled"><option value="off">Disabled</option><option value="on"${flow?.enabled ? ' selected' : ''}>Enabled</option></select></label>
      <label>Preset<select name="preset"><option value="record">Record handoff</option><option value="design-handoff">Queue design and record handoff</option>
        ${slack ? '<option value="slack-handoff">Record handoff and post to Slack</option>' : ''}
        ${metaEnabled ? '<option value="meta-handoff">Import Meta creatives and record handoff</option>' : ''}
        ${ticketGrants.length ? '<option value="ticket-handoff">Record handoff and create GitHub issue</option>' : ''}</select></label>
      ${flow ? `<label>Steps, separated by commas<input name="steps" value="${flow.definition.steps.join(', ')}"></label>` : ''}
      ${ticketGrants.length ? `<label>GitHub issue destination<select name="ticketGrant"><option value="">No GitHub issue</option>${ticketGrants.map(grant =>
        `<option value="${escape(grant.id)}"${flow?.definition.ticketGrant === grant.id ? ' selected' : ''}>${escape(grant.repository)}</option>`).join('')}</select></label>
        <p>A GitHub issue includes links to the canvas and recorded frames. Choose a repository whose members may see those links.</p>` : ''}
      <label>Design destination<select name="page"><option value="">No design task</option>${canvas.pages.map(page =>
        `<option value="${page.id}"${flow?.definition.page === page.id ? ' selected' : ''}>${escape(page.title)}</option>`).join('')}</select></label>
      <label>Design brief<textarea name="brief" maxlength="6000">${escape(flow?.definition.brief ?? '')}</textarea></label>
      <fieldset><legend>Schedule</legend>
        <label>Local time<input name="time" type="time" value="${escape(schedule?.time ?? '09:00')}"></label>
        <label>IANA time zone<input name="zone" maxlength="80" value="${escape(schedule?.zone ?? 'UTC')}"></label>
        <label>Frequency<select name="frequency">${options(['daily', 'weekdays', 'weekly'], schedule?.frequency)}</select></label>
        <label>Weekly day<select name="weekday">${options(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], schedule?.weekday)}</select></label>
      </fieldset>`
  }
  return shell('Automations', name, `<main id="main" class="gallery">
    <h1>Automations</h1><a href="/canvas/${canvas.id}">${escape(canvas.title)}</a>
    <form class="canvas-access" method="post" action="${path}">${fields()}<button name="action" value="create">Create automation</button></form>
    ${workflows.map(flow => `<section class="canvas-access"><h2>${escape(flow.name)}</h2>
      <form method="post" action="${path}"><input type="hidden" name="id" value="${flow.id}"><input type="hidden" name="revision" value="${flow.revision}">
        ${fields(flow)}<button name="action" value="update">Save automation</button>
        <button name="action" value="run" formnovalidate>Run now</button><button name="action" value="stop" formnovalidate>Stop run</button>
        <button name="action" value="delete" formnovalidate>Delete automation</button></form>
      ${flow.history.length ? `<ul>${flow.history.map(run => {
        const posted = slack?.find(item => item.run === run.id)
        const mayPost = slack && run.state === 'completed' && run.handoff && (run.handoff.frames.length || run.handoff.approvals.length)
        const ticket = run.handoff?.ticket
        return `<li>${escape(run.trigger)} · ${escape(run.state)} · step ${run.step}
        ${run.message ? `· ${escape(run.message)}` : ''}
        ${run.task ? `<a href="/canvas/${canvas.id}/design-tasks">Design task</a>` : ''}
        ${(run.handoff?.frames ?? []).map(frame =>
          `<a href="/canvas/${canvas.id}?frame=${frame}">Open generated frame</a>`).join(' ')}
        ${(run.handoff?.approvals ?? []).map(({ frame, revision }) =>
          `<a href="/canvas/${canvas.id}/frames/${frame}/preview?revision=${revision}">Open approved revision</a>`).join(' ')}
        ${ticket?.url ? `<a href="${escape(ticket.url)}">Open GitHub issue</a>` : ticket ?
          `<span>GitHub ticket ${escape(ticket.state)} in ${escape(ticket.repository)}</span>` : ''}
        ${ticket?.state === 'unconfirmed' && (run.state === 'failed' || run.state === 'stopped') ? `<form method="post" action="${path}">
          <p>Look for run <code>${escape(run.id)}</code> in <a href="https://github.com/${escape(ticket.repository)}/issues">GitHub Issues</a>.</p>
          <input type="hidden" name="id" value="${flow.id}"><input type="hidden" name="run" value="${run.id}">
          <button name="action" value="review-ticket">I checked the GitHub repository</button></form>` : ''}
        ${posted ? `<span>Slack delivery ${escape(posted.delivery)}</span>` : mayPost ? `<form method="post" action="${path}">
          <input type="hidden" name="run" value="${run.id}"><button name="action" value="slack-handoff">Post handoff to Slack</button></form>` : ''}</li>`
      }).join('')}</ul>` : '<p>No runs yet.</p>'}</section>`).join('')}
  </main>`)
}

export function storybookPage(name: string, canvas: Canvas, notes: string, result?: { source: string } & (
  { preview: string, stories: ReturnType<typeof previewStorybook> } | ReturnType<typeof syncStorybook>)) {
  const path = `/canvas/${canvas.id}/storybook`
  return shell('Storybook import', name, `<main id="main" class="gallery">
    <h1>Storybook import</h1><a href="/canvas/${canvas.id}/design-system">Back to design system</a><p>${escape(notes)}</p>
    <form class="canvas-access" method="post" action="${path}" enctype="multipart/form-data">
      <label>Storybook capture package<input type="file" name="package" accept=".json,application/json" required></label><button>Preview package</button>
    </form>
    ${result ? `<section class="canvas-access"><h2>${escape(result.source)}</h2>${'preview' in result ?
      `<form method="post" action="${path}"><input type="hidden" name="preview" value="${result.preview}">
        <fieldset><legend>Select stories to import or synchronize</legend>${result.stories.map(story =>
          `<label><input type="checkbox" name="story:${story.id}" value="${story.id}"${story.status === 'conflict' ? ' disabled' : ''}>
            ${escape(story.title)} · ${escape(story.status)}${story.detail ? ` · ${escape(story.detail)}` : ''}</label>`).join('')}
        </fieldset><button name="operation" value="sync">Sync selected stories</button></form>` :
      `<ul>${result.stories.map(story => `<li>${escape(story.title)} · ${escape(story.status)}${story.detail ? ` · ${escape(story.detail)}` : ''}</li>`).join('')}
        ${result.tokens.map(token => `<li>Token ${escape(token.name)} · ${escape(token.status)}</li>`).join('')}
        ${result.fonts.map(font => `<li>Font ${escape(font.name)} · ${escape(font.status)}</li>`).join('')}</ul>`}</section>` : ''}
  </main>`)
}

export function webhooksPage(name: string, canvas: Canvas, items: ReturnType<ReturnType<typeof createWebhooks>['list']>,
  enabled: boolean, secret?: string) {
  const path = `/canvas/${canvas.id}/webhooks`
  const fields = (target = '', events = '') => `<label>HTTPS destination<input name="target" type="url" required maxlength="2048" value="${escape(target)}"></label>
    <label>Events, separated by commas<input name="events" required value="${escape(events)}"></label>`
  return shell('Webhooks', name, `<main id="main" class="gallery">
    <h1>Webhooks</h1><a href="/canvas/${canvas.id}">${escape(canvas.title)}</a>
    ${secret ? `<label>Copy the signing secret now<input readonly autocomplete="off" spellcheck="false" value="${escape(secret)}"></label>` : ''}
    ${enabled ? `<p>Available events: ${webhookEvents.join(', ')}.</p>
      <form class="canvas-access" method="post" action="${path}">${fields()}<button name="action" value="create">Add subscription</button></form>`
      : '<p>Webhook delivery is disabled. An operator must configure approved destinations and a protection key.</p>'}
    ${items.map(item => `<section class="canvas-access">
      <h2>${escape(item.target)}</h2>
      ${item.dropped ? `<p>${item.dropped} events exceeded the pending delivery limit.</p>` : ''}
      ${item.deliveries.length ? `<ul>${item.deliveries.map(delivery => `<li>${escape(delivery.event)} · ${escape(delivery.state)} · ${delivery.attempts} attempts
        ${delivery.detail ? `· ${escape(delivery.detail)}` : ''}</li>`).join('')}</ul>` : '<p>No deliveries yet.</p>'}
      ${enabled ? `<form method="post" action="${path}"><input type="hidden" name="id" value="${item.id}">
        ${fields(item.target, item.events.join(', '))}<label>Delivery<select name="enabled">
          <option value="on"${item.enabled ? ' selected' : ''}>Active</option><option value="off"${item.enabled ? '' : ' selected'}>Paused</option>
        </select></label><button name="action" value="update">Save subscription</button>
        <button name="action" value="rotate">Rotate secret</button>
        ${item.enabled ? '<button name="action" value="test">Send test</button>' : ''}
        <button name="action" value="delete">Remove subscription</button></form>` : ''}
    </section>`).join('')}
  </main>`)
}

export function captureConnectionsPage(name: string, canvas: Canvas & { pages: Page[] },
  keys: { id: string, label: string, page_id: string, expires_at: number }[], token?: string) {
  const path = `/canvas/${canvas.id}/capture-connections`
  return shell('App capture keys', name, `<main id="main" class="gallery">
    <h1>App capture keys</h1><a href="/canvas/${canvas.id}">${escape(canvas.title)}</a>
    <p>Each key can synchronize captured screens to one page for 30 days.</p>
    ${token ? `<label>Copy this key now<input readonly value="${escape(token)}" spellcheck="false" autocomplete="off"></label>` : ''}
    <form class="canvas-access" method="post" action="${path}">
      <label>Connection label<input name="label" required maxlength="80"></label>
      <label>Destination page<select name="page" required>${canvas.pages.map(page =>
        `<option value="${page.id}">${escape(page.title)}</option>`).join('')}</select></label>
      <button name="action" value="issue">Issue capture key</button>
    </form>
    ${keys.length ? `<ul>${keys.map(key => `<li>${escape(key.label)} · ${escape(canvas.pages.find(page => page.id === key.page_id)?.title ?? 'Archived page')}
      · expires <time datetime="${new Date(key.expires_at).toISOString()}">${new Date(key.expires_at).toISOString().slice(0, 10)} UTC</time>
      <form method="post" action="${path}"><input type="hidden" name="id" value="${key.id}">
        <button name="action" value="revoke">Revoke</button></form></li>`).join('')}</ul>` : '<p>No active capture keys.</p>'}
  </main>`)
}

export function websiteCapturePage(name: string, canvas: Canvas, page: string, seed: string, notes: string,
  viewport: { width: number, height: number },
  result: { links: { url: string, title: string }[] } | { url: string, title: string, png: string }) {
  const path = `/canvas/${canvas.id}/website-capture`
  const fields = `<input type="hidden" name="url" value="${escape(seed)}"><input type="hidden" name="page" value="${page}">
    <input type="hidden" name="width" value="${viewport.width}"><input type="hidden" name="height" value="${viewport.height}">`
  return shell('Website capture', name, `<main id="main" class="gallery">
    <h1>Website capture</h1><a href="/canvas/${canvas.id}/media">Back to fonts and media</a><p>${escape(notes)}</p>
    ${'links' in result ? `<form class="canvas-access" method="post" action="${path}">${fields}
      <fieldset><legend>Select up to four pages from ${escape(new URL(seed).hostname)}</legend>
        ${result.links.map((link, index) => `<div><label><input type="checkbox" name="site:${index}" value="${escape(link.url)}">
          ${escape(link.title)} <small>${escape(new URL(link.url).pathname)}</small></label>
          <button name="inspect" value="${escape(link.url)}">Preview ${escape(link.title)}</button></div>`).join('')}
      </fieldset><button name="operation" value="import">Import selected pages</button>
    </form>` : `<h2>${escape(result.title)}</h2><img class="website-capture-image" alt="Captured viewport for ${escape(result.title)}" src="data:image/png;base64,${result.png}">
      <form class="canvas-access" method="post" action="${path}">${fields}<input type="hidden" name="site:0" value="${escape(result.url)}">
        <button name="operation" value="import">Import this page</button>
        <button name="operation" value="discover">Back to discovered pages</button>
      </form>`}
  </main>`)
}

export function designMemoryPage(name: string, canvas: Canvas, memory: ReturnType<typeof readMemory>,
  history: ReturnType<typeof memoryHistory>, frames: FrameSummary[]) {
  const path = '/canvas/' + canvas.id + '/guidance'
  const editable = canvas.role === 'edit' || canvas.role === 'owner'
  const link = (frame: string) => '/canvas/' + canvas.id + '?frame=' + frame
  const form = (fields: string) => `<form action="${path}" method="post"><input type="hidden" name="revision" value="${memory.revision}">${fields}</form>`
  const options = frames.map(frame => `<option value="${frame.id}">${escape(frame.title)}</option>`).join('')
  return shell('Design guidelines', name, `<main id="main" class="gallery"><h1>${escape(memory.title)}</h1>
    <a href="/canvas/${canvas.id}">${escape(canvas.title)}</a><a href="${path}?format=markdown">Export guide</a>
    <p class="design-guide">${escape(memory.guide || 'Add guidelines for this canvas.')}</p>
    ${editable ? form(`<label>Guide title<input required name="title" maxlength="80" value="${escape(memory.title)}"></label>
      <label>Guide<textarea name="guide" maxlength="12000">${escape(memory.guide)}</textarea></label><button name="operation" value="guide">Save guide</button>`) : ''}
    <section class="canvas-access"><h2>Pinned examples</h2><ul>${memory.pins.map(pin => `<li>
      ${frames.some(frame => frame.id === pin.frame) ? `<a href="${link(pin.frame)}">${escape(pin.title)}</a>` : `${escape(pin.title)} · Frame unavailable`}
      ${editable ? form(`<input type="hidden" name="frame" value="${pin.frame}"><button name="operation" value="unpin">Unpin</button>`) : ''}</li>`).join('')}</ul>
      ${editable && options ? form(`<label>Frame<select name="frame">${options}</select></label><button name="operation" value="pin">Pin example</button>`) : ''}
    </section>
    <section class="canvas-access"><h2>Accepted guidance</h2><ul>
      ${memory.proposals.filter(item => item.decision === 'accepted').map(item => `<li>${escape(item.text)}</li>`).join('')}
    </ul></section>
    ${editable ? `<section class="canvas-access"><h2>Review suggestions</h2>
      ${form(`<label>Suggestion<textarea name="text" required maxlength="1000"></textarea></label>
        <label>Exemplar<select name="frame"><option value="">None</option>${options}</select></label><button name="operation" value="propose">Propose guidance</button>`)}
      ${memory.proposals.map(item => `<article><p>${escape(item.text)}</p><small>${escape(item.author)} · ${item.decision}</small>
        ${item.exemplar ? `<p>${escape(item.exemplar.title)}${frames.some(frame => frame.id === item.exemplar?.frame) ? '' : ' · Frame unavailable'}</p>` : ''}
        ${item.decision === 'pending' ? form(`<input type="hidden" name="proposal" value="${item.id}">
          <button name="operation" value="accept">Accept</button><button name="operation" value="reject">Reject</button>`) : ''}</article>`).join('')}
    </section>
    <details class="canvas-access"><summary>Guideline history</summary><ul>${history.map(entry =>
      `<li><details><summary>Revision ${entry.revision} · ${escape(entry.action)} · ${escape(entry.actor ?? '')}</summary>
        <pre class="design-guide">${escape(entry.guide)}</pre></details></li>`).join('')}</ul></details>` : ''}
  </main>`)
}

export function metaCreativePage(name: string, canvas: Canvas & { pages: Page[] }, details: ReturnType<ReturnType<typeof createMetaCreatives>['list']>) {
  const path = '/canvas/' + canvas.id
  return shell('Meta creatives', name, `<main id="main" class="gallery">
    <h1>Meta creatives</h1><a href="${path}/media">Fonts and media</a>
    <section class="canvas-access"><h2>Ad account ${escape(details.account)}</h2>
      <form method="post" action="${path}/meta-creatives">
        <input type="hidden" name="requestId" value="${randomUUID()}">
        <label>Destination page<select name="page" required>${canvas.pages.map(page =>
          `<option value="${escape(page.id)}">${escape(page.title)}</option>`).join('')}</select></label>
        <button>Import recent creatives</button>
      </form>
    </section>
    <section class="canvas-access"><h2>Recent imports</h2>
      ${details.imports.length ? `<ul>${details.imports.map(entry => `<li>
        ${entry.result ? (entry.result.seen ? `${entry.result.frames.length} imported · ${entry.result.skipped} skipped` : 'No recent creatives found')
          : escape(entry.error ?? entry.state)}
        ${entry.result?.frames.map(frame => `<a href="${path}?page=${escape(entry.page)}&amp;frame=${escape(frame.id)}">${escape(frame.title)}</a>`).join(' ') ?? ''}
        </li>`).join('')}</ul>` : '<p>No imports yet.</p>'}
    </section></main>`)
}
