const tasks = document.querySelector('[data-task-list]')
let shared = document.querySelector('[data-shared-progress]')

async function refresh() {
  try {
    if (document.hidden) return
    const response = await fetch(location.href, { cache: 'no-store' })
    if (!response.ok || response.redirected) {
      shared?.replaceChildren()
      for (const frame of tasks?.querySelectorAll('iframe') ?? []) frame.remove()
      return
    }
    const updated = new DOMParser().parseFromString(await response.text(), 'text/html')
    const nextShared = updated.querySelector('[data-shared-progress]')
    if (shared && nextShared && shared.dataset.sharedKey !== nextShared.dataset.sharedKey) {
      shared.replaceWith(nextShared)
      shared = nextShared
    }
    const cards = new Map([...updated.querySelectorAll('[data-task-list] > [data-task]')]
      .map(card => [card.dataset.task, card]))
    for (const card of tasks?.children ?? []) {
      const next = cards.get(card.dataset.task)
      const message = card.querySelector('textarea[name="message"]')
      const focusedForm = document.activeElement?.closest('form')
      if (next && next.dataset.taskKey !== card.dataset.taskKey &&
          !card.contains(focusedForm) && !message?.value) card.replaceWith(next)
    }
  } catch {
    // The saved status is available again after reconnecting.
  } finally {
    setTimeout(refresh, tasks?.querySelector('[data-task-pending]') || shared?.childElementCount ? 2500 : 6000)
  }
}

if (shared) setTimeout(refresh, 2500)
