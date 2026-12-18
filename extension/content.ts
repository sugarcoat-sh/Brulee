/**
 * The extension's part of each page (isolated world, top frame). It shows
 * Brulee's UI there, in a closed shadow root the page can't read or
 * restyle:
 *
 *  - an autofill menu under login fields, listing the site's saved
 *    usernames; choosing one asks the background for the password;
 *  - a passkey dialog when the page calls WebAuthn (forwarded by page.ts):
 *    save a new passkey to an identity, or sign in with one.
 *
 * Only real clicks and key presses (event.isTrusted) act, so the page can't
 * choose for the user. Passwords go from the background straight into the
 * field and aren't kept.
 */
import type {
  BackgroundRequest,
  CreateOptionsResponse,
  CreateRequest,
  CredentialResponse,
  FillEntry,
  FillGetResponse,
  FillListResponse,
  GetOptionsResponse,
  GetRequest,
  IdentityChoice,
  PageRequest,
  PageResponse,
} from './protocol'
import { PAGE_TAG } from './protocol'

const send = <T>(message: BackgroundRequest) => chrome.runtime.sendMessage(message) as Promise<T>

/* ---- the shadow root ---- */

const HUES = [250, 160, 25, 300, 200, 80, 340, 120]
const hue = (i: number) => `oklch(0.62 0.15 ${HUES[i % HUES.length]})`

let root: ShadowRoot | null = null
function ui() {
  if (root) return root
  const host = document.createElement('brulee-ui')
  host.style.cssText = 'all: initial; position: fixed; inset: 0 auto auto 0; z-index: 2147483647;'
  root = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    .menu { position: fixed; min-width: 260px; max-width: 360px; max-height: 320px; overflow-y: auto; padding: 4px;
      background: #fff; color: #09090b; border: 1px solid #e4e4e7; border-radius: 14px; box-shadow: 0 12px 32px rgb(0 0 0 / .18); font-size: 13px; }
    .head { display: flex; align-items: center; gap: 6px; padding: 6px 8px 4px; color: #71717a; font-size: 11px; font-weight: 600; letter-spacing: .02em; }
    .item { display: flex; width: 100%; align-items: center; gap: 10px; padding: 8px; border: 0; border-radius: 10px; background: none; color: inherit; text-align: left; cursor: pointer; font-size: 13px; }
    .item:hover, .item:focus-visible, .item.active { background: #f4f4f5; outline: none; }
    .dot { width: 10px; height: 10px; flex: none; border-radius: 99px; }
    .text { min-width: 0; flex: 1; }
    .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
    .sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #71717a; font-size: 12px; }
    .lock { color: #71717a; font-size: 12px; flex: none; }
    .backdrop { position: fixed; inset: 0; width: 100vw; height: 100vh; display: grid; place-items: center; background: rgb(0 0 0 / .35); }
    .dialog { width: min(400px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow-y: auto; padding: 20px; background: #fff; color: #09090b; border-radius: 20px; box-shadow: 0 24px 64px rgb(0 0 0 / .3); font-size: 14px; }
    .dialog h2 { margin: 0 0 4px; font-size: 17px; font-weight: 600; }
    .dialog p { margin: 0 0 14px; color: #71717a; font-size: 13px; line-height: 1.45; }
    .list { display: grid; gap: 4px; margin-bottom: 14px; }
    .list .item { border: 1px solid #e4e4e7; }
    .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
    .btn { border: 0; border-radius: 10px; padding: 8px 12px; font-size: 13px; font-weight: 500; cursor: pointer; background: #f4f4f5; color: #09090b; }
    .btn.primary { background: #09090b; color: #fff; }
    .btn:focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
    .error { color: #dc2626; font-size: 13px; margin: -6px 0 12px; }
    .brand { display: inline-grid; place-items: center; width: 16px; height: 16px; border-radius: 5px; background: #09090b; color: #fff; font-size: 10px; font-weight: 700; }
    @media (prefers-color-scheme: dark) {
      .menu, .dialog { background: #18181b; color: #fafafa; border-color: #27272a; }
      .item:hover, .item:focus-visible, .item.active { background: #27272a; }
      .list .item { border-color: #27272a; }
      .btn { background: #27272a; color: #fafafa; }
      .btn.primary { background: #fafafa; color: #09090b; }
      .brand { background: #fafafa; color: #09090b; }
    }
  `
  root.append(style)
  document.documentElement.append(host)
  return root
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...children: (Node | string | null)[]) {
  const node = document.createElement(tag)
  const { class: cls, ...rest } = props
  if (cls) node.className = cls
  Object.assign(node, rest)
  for (const child of children) if (child !== null) node.append(child)
  return node
}

/** Runs only for real user input. */
const trusted = (action: () => void) => (event: Event) => {
  if (!event.isTrusted) return
  event.preventDefault()
  event.stopPropagation()
  action()
}

function dot(i: number) {
  const node = el('span', { class: 'dot' })
  node.style.background = hue(i)
  return node
}

const brand = () => el('span', { class: 'brand' }, 'B')

/* ---- autofill ---- */

const isVisible = (input: HTMLInputElement) => {
  const r = input.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && getComputedStyle(input).visibility !== 'hidden'
}

const USERNAME = /user|email|e-mail|login|account|identifier|phone/i
function isUsernameField(input: HTMLInputElement) {
  if (!['text', 'email', 'tel', ''].includes(input.type)) return false
  const ac = input.autocomplete.toLowerCase()
  if (ac.includes('username') || ac.includes('email')) return true
  return USERNAME.test(`${input.name} ${input.id} ${input.placeholder} ${input.getAttribute('aria-label') ?? ''}`)
}
const isPasswordField = (input: HTMLInputElement) => input.type === 'password' && !input.autocomplete.includes('new-password')

/** The login fields around `input`: its form (or the page) — the username before the first password. */
function loginFields(input: HTMLInputElement) {
  const scope: ParentNode = input.form ?? document
  const inputs = [...scope.querySelectorAll('input')].filter(isVisible)
  const password = isPasswordField(input) ? input : inputs.find(isPasswordField) ?? null
  const passwordIndex = password ? inputs.indexOf(password) : inputs.length
  const username = isUsernameField(input) ? input : inputs.slice(0, passwordIndex).reverse().find(isUsernameField) ?? null
  return { username, password }
}

const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
function fillField(input: HTMLInputElement, value: string) {
  input.focus()
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

let entries: FillEntry[] | null = null
let entriesAt = 0
async function loadEntries(force = false) {
  if (force || !entries || Date.now() - entriesAt > 30_000) {
    entries = (await send<FillListResponse>({ type: 'fill:list' }).catch(() => null))?.entries ?? []
    entriesAt = Date.now()
  }
  return entries
}

let menu: { node: HTMLElement, input: HTMLInputElement, entries: FillEntry[] } | null = null
function closeMenu() {
  menu?.node.remove()
  menu = null
}

function placeMenu() {
  if (!menu) return
  const r = menu.input.getBoundingClientRect()
  const below = r.bottom + 6
  menu.node.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 268))}px`
  if (below + 200 > innerHeight && r.top > 220) {
    menu.node.style.top = ''
    menu.node.style.bottom = `${innerHeight - r.top + 6}px`
  }
  else {
    menu.node.style.bottom = ''
    menu.node.style.top = `${below}px`
  }
  menu.node.style.minWidth = `${Math.max(260, r.width)}px`
}

async function choose(entry: FillEntry, input: HTMLInputElement) {
  if (entry.locked) {
    void send({ type: 'open-popup' })
    closeMenu()
    return
  }
  const answer = await send<FillGetResponse>({ type: 'fill:get', identityId: entry.identityId, serviceId: entry.serviceId, username: entry.username })
  closeMenu()
  if (!answer?.ok) {
    if (answer?.reason === 'locked') void send({ type: 'open-popup' })
    return
  }
  const { username, password } = loginFields(input)
  if (username) fillField(username, answer.username)
  if (password) fillField(password, answer.password)
  // Sign-up forms aside, a page may have a second password box (confirm): fill it too.
  for (const other of [...(input.form ?? document).querySelectorAll<HTMLInputElement>('input[type=password]')]) {
    if (other !== password && isVisible(other) && !other.value && !other.autocomplete.includes('new-password')) fillField(other, answer.password)
  }
  ;(password ?? username ?? input).focus()
}

async function showMenu(input: HTMLInputElement) {
  const list = await loadEntries()
  if (!list.length || document.activeElement !== input) return
  closeMenu()
  const items = list.map((entry) => {
    const item = el('button', { class: 'item', type: 'button' },
      dot(entry.hue),
      el('span', { class: 'text' }, el('div', { class: 'title' }, entry.username), el('div', { class: 'sub' }, `${entry.serviceName} · ${entry.identityName}`)),
      entry.locked ? el('span', { class: 'lock' }, 'Unlock') : null,
    )
    item.addEventListener('mousedown', e => e.preventDefault()) // keep focus in the field
    item.addEventListener('click', trusted(() => void choose(entry, input)))
    return item
  })
  const node = el('div', { class: 'menu', role: 'listbox' }, el('div', { class: 'head' }, brand(), 'Brulee'), ...items)
  ui().append(node)
  menu = { node, input, entries: list }
  placeMenu()
}

document.addEventListener('focusin', (event) => {
  const target = event.composedPath()[0]
  if (!(target instanceof HTMLInputElement) || !event.isTrusted) return
  if (menu && menu.input !== target) closeMenu()
  const { username, password } = loginFields(target)
  if (target === password || (target === username && (password || target.autocomplete.includes('username') || target.autocomplete.includes('email')))) void showMenu(target)
}, true)
document.addEventListener('focusout', () => setTimeout(() => {
  if (menu && document.activeElement !== menu.input) closeMenu()
}, 150), true)
document.addEventListener('keydown', (event) => {
  if (!menu || !event.isTrusted) return
  const items = [...menu.node.querySelectorAll<HTMLButtonElement>('.item')]
  const active = items.findIndex(i => i.classList.contains('active'))
  if (event.key === 'Escape') closeMenu()
  else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const next = (active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items.forEach((item, i) => item.classList.toggle('active', i === next))
  }
  else if (event.key === 'Enter' && active >= 0) {
    event.preventDefault()
    event.stopPropagation()
    // Act here, from the trusted key press: a scripted click() isn't trusted.
    void choose(menu.entries[active]!, menu.input)
  }
}, true)
addEventListener('scroll', placeMenu, true)
addEventListener('resize', placeMenu)

/* ---- passkeys ---- */

let dialog: { node: HTMLElement, id: string, refresh: () => void } | null = null

type Reply = PageResponse extends infer R ? R extends PageResponse ? Omit<R, 'tag' | 'dir'> : never : never
function reply(response: Reply) {
  window.postMessage({ tag: PAGE_TAG, dir: 'response', ...response } as PageResponse, location.origin)
}

function closeDialog() {
  dialog?.node.remove()
  dialog = null
}

const identityRow = (identity: IdentityChoice, title: string, sub: string, onClick: () => void) => {
  const item = el('button', { class: 'item', type: 'button' },
    dot(identity.hue),
    el('span', { class: 'text' }, el('div', { class: 'title' }, title), el('div', { class: 'sub' }, sub)),
    identity.locked ? el('span', { class: 'lock' }, 'Unlock') : null,
  )
  item.addEventListener('click', trusted(onClick))
  return item
}

function openDialog(id: string, render: (body: HTMLElement) => Promise<boolean>) {
  closeDialog()
  const body = el('div', { class: 'dialog', role: 'dialog' })
  body.setAttribute('aria-modal', 'true')
  const node = el('div', { class: 'backdrop' }, body)
  node.addEventListener('keydown', (e) => {
    if (e.isTrusted && e.key === 'Escape') {
      closeDialog()
      reply({ id, action: 'error', error: { name: 'NotAllowedError', message: 'The user cancelled.' } })
    }
  })
  const refresh = async () => {
    body.replaceChildren()
    const shown = await render(body)
    if (!shown) closeDialog()
    else body.querySelector<HTMLButtonElement>('.item, .btn.primary')?.focus()
  }
  dialog = { node, id, refresh: () => void refresh() }
  ui().append(node)
  void refresh()
}

function footer(id: string, body: HTMLElement) {
  const other = el('button', { class: 'btn', type: 'button' }, 'Use another device')
  other.addEventListener('click', trusted(() => {
    closeDialog()
    reply({ id, action: 'fallback' })
  }))
  const cancel = el('button', { class: 'btn', type: 'button' }, 'Cancel')
  cancel.addEventListener('click', trusted(() => {
    closeDialog()
    reply({ id, action: 'error', error: { name: 'NotAllowedError', message: 'The user cancelled.' } })
  }))
  body.append(el('div', { class: 'row' }, other, cancel))
}

function finish(id: string, body: HTMLElement, answer: CredentialResponse | undefined) {
  if (answer?.ok) {
    closeDialog()
    reply({ id, action: 'result', credential: answer.credential })
    return
  }
  const error = answer?.error ?? { name: 'NotAllowedError' as const, message: 'Brulee couldn’t do that.' }
  if (error.name === 'InvalidStateError') {
    closeDialog()
    reply({ id, action: 'error', error })
    return
  }
  body.querySelector('.error')?.remove()
  body.querySelector('.list')?.before(el('div', { class: 'error' }, error.message))
}

function startCreate(id: string, request: CreateRequest) {
  openDialog(id, async (body) => {
    const options = await send<CreateOptionsResponse>({ type: 'passkey:create-options', request })
    if (!options?.supported) {
      reply({ id, action: 'fallback' })
      return false
    }
    body.append(
      el('h2', {}, `Save a passkey for ${options.rpId}`),
      el('p', {}, `For ${options.userName}. Choose the identity it belongs to; Brulee keeps it with that identity and syncs it.`),
    )
    const list = el('div', { class: 'list' })
    for (const identity of options.identities) {
      list.append(identityRow(identity, identity.name, identity.locked ? 'Locked — unlock to use' : 'Save here', () => {
        if (identity.locked) void send({ type: 'open-popup' })
        else void send<CredentialResponse>({ type: 'passkey:create', identityId: identity.id, request }).then(a => finish(id, body, a))
      }))
    }
    body.append(list)
    footer(id, body)
    return true
  })
}

function startGet(id: string, request: GetRequest) {
  openDialog(id, async (body) => {
    const options = await send<GetOptionsResponse>({ type: 'passkey:get-options', request })
    if (!options?.supported) {
      reply({ id, action: 'fallback' })
      return false
    }
    body.append(el('h2', {}, `Sign in to ${options.rpId}`), el('p', {}, 'With a passkey saved in Brulee.'))
    const list = el('div', { class: 'list' })
    for (const p of options.passkeys) {
      const identity = { id: p.identityId, name: p.identityName, hue: p.hue, locked: false }
      list.append(identityRow(identity, p.displayName || p.username, p.identityName, () => {
        void send<CredentialResponse>({ type: 'passkey:get', identityId: p.identityId, credentialId: p.credentialId, request }).then(a => finish(id, body, a))
      }))
    }
    for (const identity of options.lockedIdentities) {
      list.append(identityRow(identity, identity.name, 'Locked — unlock to see its passkeys', () => void send({ type: 'open-popup' })))
    }
    body.append(list)
    footer(id, body)
    return true
  })
}

window.addEventListener('message', (event) => {
  const data = event.data as PageRequest | undefined
  if (event.source !== window || data?.tag !== PAGE_TAG || data.dir === ('response' as string)) return
  if (data.dir === 'abort') {
    if (dialog?.id === data.id) closeDialog()
    return
  }
  // One ceremony at a time, as in browsers.
  if (dialog) {
    reply({ id: data.id, action: 'error', error: { name: 'NotAllowedError', message: 'Another passkey request is open.' } })
    return
  }
  if (data.kind === 'create') startCreate(data.id, data.request)
  else startGet(data.id, data.request)
})

/* ---- unlocks elsewhere ---- */

chrome.runtime.onMessage.addListener((message: { type?: string }) => {
  if (message.type !== 'state-changed') return
  entries = null
  dialog?.refresh()
  if (menu) void loadEntries(true).then(() => menu && void showMenu(menu.input))
})
// The popup may have unlocked something while the page was in the background.
addEventListener('focus', () => {
  entries = null
  dialog?.refresh()
})

/* ---- "installed" marker for the Brulee web app ---- */

// The web app suggests installing the extension; this tells it not to. Only
// the Brulee app's own site gets the mark, so other sites can't use it to
// detect the extension.
const appHost = (url: string | undefined) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : ''
  }
  catch {
    return ''
  }
}
const ownSite = appHost(import.meta.env.VITE_APP_URL as string | undefined)
const here = location.hostname.replace(/^www\./, '')
if (here === ownSite || here === 'localhost') document.documentElement.setAttribute('data-brulee-extension', '')
