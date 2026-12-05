const paths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  list: '<path d="M5 6h14M5 12h14M5 18h14"/>',
  user: '<circle cx="12" cy="7" r="3"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  people: '<circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-16a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 5v2"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m7-11-3 3 3 3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  import: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
  export: '<path d="M14 3h7v7m0-7-9 9m7 2v6H4V5h6"/>',
  arrow: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  back: '<path d="m12 5-7 7 7 7m-7-7h14"/>',
  dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  layers: '<path d="m3 8 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5M3 16l9 5 9-5"/>',
  sheet: '<path d="M6 3h8l4 4v14H6zM14 3v5h4"/>',
  select: '<path d="m4 4 16 7-7 2-2 7-7-16Z"/>',
  hand: '<path d="M7 12V7a2 2 0 0 1 3-1V4a2 2 0 0 1 4 0v2a2 2 0 0 1 3 1v2a2 2 0 0 1 3 1v5a6 6 0 0 1-6 6h-2a6 6 0 0 1-5-3l-3-5a2 2 0 0 1 3-1Z"/>',
  frame: '<path d="M8 3v18M16 3v18M3 8h18M3 16h18"/>',
  rect: '<rect x="4" y="4" width="16" height="16" rx="1"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  text: '<path d="M5 6V4h14v2M12 4v16m-3 0h6"/>',
  comment: '<path d="M20 11a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 14-5Z"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="m10 3-.6 3-2 .9-2.6-.8-2 3.5L5 12l-.1 2-2.1 1.7 2 3.4 2.6-.9 2 .9.6 2.9h4l.6-2.9 2-.9 2.6.9 2-3.5-2.1-1.8V12l2.1-2.3-2-3.5-2.6.8-2-.9L14 3Z"/>',
}

export function icon(name) {
  return `<svg class="ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`
}

export function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

export function initials(name) {
  return escape(name.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase())
}

export function shortcut(name, label, attributes = '') {
  return `<button type="button" class="icon-button" title="${label}" aria-label="${label}" ${attributes}>${icon(name)}</button>`
}

export async function api(path, fields) {
  const response = await fetch('/api/v1' + path, fields ? {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(fields),
  } : undefined)
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.message || 'This action is unavailable.'), { status: response.status })
  return result
}

const toast = document.querySelector('#desk-status')
let toastTimer
export function announce(message) {
  if (!toast) return
  clearTimeout(toastTimer)
  toast.textContent = message
  toast.hidden = false
  toastTimer = setTimeout(() => { toast.hidden = true }, 6000)
}

export const dialog = document.querySelector('#desk-dialog')

export function modal(title, content) {
  dialog.innerHTML = `<header class="dialog-heading"><h2 id="dialog-title">${escape(title)}</h2><button type="button" value="close" aria-label="Close" class="icon-button">×</button></header>${content}`
  dialog.querySelector('[value=close]').onclick = () => dialog.close()
  if (!dialog.open) dialog.showModal()
  else dialog.querySelector('button').focus()
}

export function bindForm(container, handler) {
  container.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault()
    const form = event.currentTarget
    const buttons = Array.from(form.querySelectorAll('button[type=submit]'), button => [button, button.disabled])
    for (const [button] of buttons) button.disabled = true
    const existingError = form.querySelector('[role="alert"]')
    existingError?.remove()
    try {
      await handler(Object.fromEntries(new FormData(form)), event.submitter?.value)
    } catch (error) {
      if (dialog?.contains(form)) {
        const feedback = document.createElement('p')
        feedback.className = 'danger'
        feedback.setAttribute('role', 'alert')
        feedback.textContent = error.message
        form.append(feedback)
      } else announce(error.message)
    } finally {
      for (const [button, disabled] of buttons) button.disabled = disabled
    }
  })
}

export function ask(title, label, value, handler) {
  modal(title, `<form><label>${label}<input name="value" maxlength="120" value="${escape(value)}" required autofocus></label>
  <button type="submit" class="primary">Save</button></form>`)
  bindForm(dialog, async fields => {
    await handler(fields.value)
    dialog.close()
  })
}

export function setTheme(theme) {
  document.documentElement.dataset.deskTheme = theme
  localStorage.setItem('designdesk-theme', theme)
}

export function openSettings(account) {
  modal('Settings', `<div class="settings-account"><span class="avatar">${initials(account.name)}</span>
    <div><strong>${escape(account.name)}</strong><small>${escape(account.email)}</small></div></div>
    <label>Appearance<select name="theme"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
    <form method="post" action="/signout"><button type="submit">Sign out</button></form>`)
  const theme = dialog.querySelector('[name=theme]')
  theme.value = document.documentElement.dataset.deskTheme || 'system'
  theme.onchange = () => setTheme(theme.value)
}

export function editedAt(timestamp) {
  const elapsed = Date.now() - Number(timestamp)
  if (elapsed < 60_000) return 'Edited just now'
  if (elapsed < 3_600_000) return 'Edited ' + Math.floor(elapsed / 60_000) + 'm ago'
  if (elapsed < 86_400_000) return 'Edited ' + Math.floor(elapsed / 3_600_000) + 'h ago'
  return 'Edited ' + new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(timestamp)
}
