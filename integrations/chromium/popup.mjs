import { readCapture, submitCapture } from './capture.mjs'

const get = id => document.getElementById(id)
const read = get('read'), form = get('destination'), submit = get('submit')
const origin = get('origin'), token = get('token'), status = get('status')
const source = get('source'), excerpt = get('excerpt'), link = get('open')
const settings = await chrome.storage.session.get(['origin', 'token'])
origin.value = settings.origin ?? ''
token.value = settings.token ?? ''
let staged

origin.addEventListener('input', () => { token.value = '' })

read.addEventListener('click', async () => {
  read.disabled = true
  submit.disabled = true
  staged = undefined
  source.hidden = true
  excerpt.hidden = true
  link.hidden = true
  status.textContent = ''
  try {
    staged = await readCapture(chrome)
    source.textContent = new URL(staged.url).hostname + staged.route
    excerpt.textContent = staged.excerpt
    source.hidden = false
    excerpt.hidden = false
    submit.disabled = false
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'The active tab could not be read.'
  } finally {
    read.disabled = false
  }
})

form.addEventListener('submit', async event => {
  event.preventDefault()
  read.disabled = true
  submit.disabled = true
  link.hidden = true
  status.textContent = ''
  try {
    const originValue = origin.value, tokenValue = token.value.trim()
    const result = await submitCapture(chrome, staged, originValue, tokenValue)
    await chrome.storage.session.set({ origin: originValue, token: tokenValue })
    status.textContent = { created: 'Frame created.', updated: 'Frame updated.', unchanged: 'The frame already matches this capture.',
      skipped: 'DesignDesk preserved an existing change.' }[result.status] ?? 'Capture received.'
    link.href = result.link
    link.hidden = false
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'The capture could not be sent.'
  } finally {
    read.disabled = false
    submit.disabled = !staged
  }
})
