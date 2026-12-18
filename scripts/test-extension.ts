/// <reference types="chrome" />
/**
 * The built extension (dist-extension) in a real Chromium, against a test
 * site: password fill, passkey registration and sign-in (checked by
 * SimpleWebAuthn, an independent WebAuthn server library), excluded
 * credentials, the auto-lock, and the popup app loading.
 *
 * Needs Chromium; run through scripts/test-extension.sh (Playwright's Docker
 * image, as your user).
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { chromium } from 'playwright-core'
import type { Page, Worker } from 'playwright-core'
import { randomBytes, toB64 } from '../core/bytes.ts'
import { DEFAULT_RULE, deriveI, servicePassword } from '../core/derive.ts'

const EXT = new URL('../dist-extension', import.meta.url).pathname
const PORT = 8443
const RP_ID = 'brulee.localhost'
const ORIGIN = `http://login.${RP_ID}:${PORT}`
const MASTER = 'correct horse battery staple'
let passed = 0
const ok = (name: string, detail = '') => {
  passed++
  console.log(`✓ ${name}${detail ? ` — ${detail}` : ''}`)
}

/* ---- the test site ---- */

const SITE = `<!doctype html><html><head><meta charset="utf-8"><title>RP</title></head><body>
<form id="login" onsubmit="return false">
  <input id="u" name="username" autocomplete="username" placeholder="Email">
  <input id="p" type="password" name="password" autocomplete="current-password">
  <button>Sign in</button>
</form>
<script>
  const b = s => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0))
  window.run = async (kind, o) => {
    try {
      const options = kind === 'create'
        ? { publicKey: { ...o, challenge: b(o.challenge), user: { ...o.user, id: b(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map(c => ({ type: 'public-key', id: b(c.id) })) } }
        : { publicKey: { ...o, challenge: b(o.challenge), allowCredentials: (o.allowCredentials || []).map(c => ({ type: 'public-key', id: b(c.id) })) } }
      const credential = await navigator.credentials[kind](options)
      return { ok: true, json: credential.toJSON(), isPkc: credential instanceof PublicKeyCredential,
        rawIdMatches: btoa(String.fromCharCode(...new Uint8Array(credential.rawId))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'') === credential.id,
        publicKeyAlg: kind === 'create' ? credential.response.getPublicKeyAlgorithm() : null }
    } catch (e) { return { ok: false, name: e.name, message: e.message } }
  }
</script></body></html>`
const server = createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(SITE)
})
await new Promise<void>(resolve => server.listen(PORT, '127.0.0.1', resolve))

/* ---- the browser ---- */

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'hp-ext-')), {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
})
const isOurs = (w: Worker) => w.url().startsWith('chrome-extension://') && w.url().endsWith('/background.js')
const worker: Worker = context.serviceWorkers().find(isOurs) ?? await context.waitForEvent('serviceworker', { predicate: isOurs })
// Wait until the extension APIs are bound in the worker.
for (let i = 0; i < 50 && !await worker.evaluate(() => typeof chrome !== 'undefined' && !!chrome.storage?.local); i++) await new Promise(r => setTimeout(r, 100))
const extensionId = new URL(worker.url()).host
ok('extension loads', `id ${extensionId}`)

/** An identity unlocked in the popup this session, and its index (what the app writes). */
const I = randomBytes(32)
const seed = async (lastUsed = Date.now(), autoLockMinutes = 5) => worker.evaluate(async ({ I, lastUsed, autoLockMinutes, RP_ID }) => {
  await chrome.storage.local.clear()
  await chrome.storage.session.clear()
  await chrome.storage.local.set({
    'identities': [
      { id: 'work', name: 'Work', hue: 1, lock: 'pin', username: 'alice', keyCheck: 'x' },
      { id: 'home', name: 'Home', hue: 3, lock: 'master', username: 'alice', keyCheck: 'y' },
    ],
    'services.work': [{ id: 's1', name: 'Example', domain: RP_ID, derivationName: RP_ID, usernames: ['alice@example.com'], passkeys: [], preset: 'base58', length: 20, counter: 1, legacy: false }],
    'services.home': [{ id: 's2', name: 'Example (home)', domain: RP_ID, derivationName: RP_ID, usernames: ['al@home.example'], passkeys: [], preset: 'base58', length: 20, counter: 1, legacy: false }],
  })
  await chrome.storage.session.set({ 'secret.work': { I, master: 'unused', username: 'alice', lock: 'pin', autoLockMinutes, lastUsed } })
}, { I: toB64(I), lastUsed, autoLockMinutes, RP_ID })
await seed()

const page: Page = await context.newPage()
page.on('console', m => process.env.DEBUG && console.log('[page]', m.text()))
await page.goto(`${ORIGIN}/`)

/* ---- password fill ---- */

await page.click('#p')
await page.waitForTimeout(400)
if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/fill-menu.png` })
assert.ok(await page.evaluate(() => !!document.querySelector('brulee-ui')), 'menu shown')
await page.keyboard.press('ArrowDown')
await page.keyboard.press('Enter')
await page.waitForTimeout(300)
const filled = await page.evaluate(() => ({ u: (document.getElementById('u') as HTMLInputElement).value, p: (document.getElementById('p') as HTMLInputElement).value }))
const expected = servicePassword(I, RP_ID, { preset: 'base58', length: 20, counter: 1 })
assert.equal(filled.u, 'alice@example.com')
assert.equal(filled.p, expected)
ok('fills the derived password from the menu', `${filled.u} / ${filled.p.length} chars`)

// The locked identity's entry is listed, but choosing it fills nothing (it asks to unlock).
await page.evaluate(() => {
  for (const id of ['u', 'p']) (document.getElementById(id) as HTMLInputElement).value = ''
})
await page.mouse.click(5, 300)
await page.click('#u')
await page.waitForTimeout(400)
await page.keyboard.press('ArrowDown')
await page.keyboard.press('ArrowDown')
await page.keyboard.press('Enter')
await page.waitForTimeout(300)
assert.equal(await page.inputValue('#p'), '', 'locked identity fills nothing')
// It opened the popup to unlock instead. The popup app is the source of truth and
// knows nothing of the seeded identities, so close it and seed again.
await page.waitForTimeout(1500)
const popups = await worker.evaluate(async () => (await chrome.runtime.getContexts({})).map(c => `${c.contextType} ${c.documentUrl ?? ''}`))
assert.ok(popups.some(c => c.includes('popup=1')), `asks to unlock in the popup (${popups.join(', ')})`)
for (const p of context.pages()) if (p !== page) await p.close()
await seed()
ok('locked identity: listed, opens the popup to unlock')

// A page can't fill itself: synthetic events don't count.
await page.evaluate(() => {
  for (const id of ['u', 'p']) (document.getElementById(id) as HTMLInputElement).value = ''
  document.getElementById('p')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
})
await page.waitForTimeout(300)
assert.equal(await page.inputValue('#p'), '')
ok('untrusted events are ignored')

/* ---- passkeys ---- */

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')
const challenge = () => b64url(randomBytes(32))
const userId = b64url(randomBytes(16))

/** Starts a WebAuthn call in the page, then picks the first option in Brulee's dialog with the keyboard. */
async function ceremony(kind: 'create' | 'get', options: object, pick = true) {
  const result = page.evaluate(([k, o]) => (window as unknown as { run: (k: string, o: unknown) => Promise<unknown> }).run(k as string, o), [kind, options] as const)
  await page.waitForTimeout(500)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/passkey-${kind}.png` })
  if (pick) await page.keyboard.press('Enter')
  return await result as { ok: boolean, json?: any, isPkc?: boolean, rawIdMatches?: boolean, publicKeyAlg?: number, name?: string, message?: string }
}

if (process.env.DEBUG) console.log('hook:', await page.evaluate(() => navigator.credentials.create.toString().slice(0, 80)))
const regChallenge = challenge()
const reg = await ceremony('create', {
  rp: { id: RP_ID, name: 'Example' },
  user: { id: userId, name: 'alice@example.com', displayName: 'Alice' },
  challenge: regChallenge,
  pubKeyCredParams: [{ type: 'public-key', alg: -8 }, { type: 'public-key', alg: -7 }],
  authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
})
assert.ok(reg.ok, `create failed: ${reg.name} ${reg.message}`)
assert.ok(reg.isPkc && reg.rawIdMatches && reg.publicKeyAlg === -7)
const registration = await verifyRegistrationResponse({ response: reg.json, expectedChallenge: regChallenge, expectedOrigin: ORIGIN, expectedRPID: RP_ID, requireUserVerification: true })
assert.ok(registration.verified)
const { credential } = registration.registrationInfo!
ok('registers a passkey (SimpleWebAuthn verifies)', `${credential.id.slice(0, 12)}…, ${registration.registrationInfo!.credentialDeviceType}, backed up: ${registration.registrationInfo!.credentialBackedUp}`)

const events = await worker.evaluate(() => chrome.storage.local.get('passkeyEvents')) as Record<string, any>
assert.equal(events.passkeyEvents[0].type, 'created')
assert.equal(events.passkeyEvents[0].identityId, 'work')
assert.equal(events.passkeyEvents[0].userHandle, userId)
ok('queues the new passkey for the identity record')

for (const [label, allow] of [['with allowCredentials', [{ id: credential.id }]], ['discoverable', []]] as const) {
  const c = challenge()
  const auth = await ceremony('get', { rpId: RP_ID, challenge: c, allowCredentials: allow, userVerification: 'required' })
  assert.ok(auth.ok, `get failed: ${auth.name} ${auth.message}`)
  const verified = await verifyAuthenticationResponse({ response: auth.json, expectedChallenge: c, expectedOrigin: ORIGIN, expectedRPID: RP_ID, credential, requireUserVerification: true })
  assert.ok(verified.verified)
  if (!allow.length) assert.equal(auth.json.response.userHandle, userId)
  ok(`signs in with it, ${label} (SimpleWebAuthn verifies)`)
}

const dup = await ceremony('create', {
  rp: { id: RP_ID, name: 'Example' },
  user: { id: userId, name: 'alice@example.com', displayName: 'Alice' },
  challenge: challenge(),
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  excludeCredentials: [{ id: credential.id }],
})
assert.equal(dup.name, 'InvalidStateError')
ok('refuses a second passkey for an excluded credential')

const cancelled = page.evaluate(() => (window as unknown as { run: (k: string, o: unknown) => Promise<{ name?: string }> }).run('get', { rpId: 'brulee.localhost', challenge: 'AAAA', allowCredentials: [] }))
await page.waitForTimeout(500)
await page.keyboard.press('Escape')
assert.equal((await cancelled).name, 'NotAllowedError')
ok('Escape cancels with NotAllowedError')

const foreign = await ceremony('get', { rpId: 'example.com', challenge: challenge(), allowCredentials: [] }, false)
assert.notEqual(foreign.message, 'The user cancelled.')
ok('another site’s rpId is not Brulee’s to answer', `browser said ${foreign.name}`)

/* ---- auto-lock ---- */

await seed(Date.now() - 10 * 60_000, 5)
await page.reload()
await page.click('#p')
await page.waitForTimeout(400)
await page.keyboard.press('ArrowDown')
await page.keyboard.press('Enter')
await page.waitForTimeout(300)
assert.equal(await page.inputValue('#p'), '')
const left = await worker.evaluate(() => chrome.storage.session.get(null))
assert.equal(Object.keys(left).length, 0, 'expired secret removed')
ok('auto-lock: an identity idle past its limit is locked')

/* ---- the popup app ---- */

const popup = await context.newPage()
const errors: string[] = []
popup.on('pageerror', e => errors.push(e.message))
await popup.setViewportSize({ width: 400, height: 600 })
await popup.goto(`chrome-extension://${extensionId}/index.html?popup=1`)
await popup.waitForTimeout(1500)
assert.deepEqual(errors, [])
const text = await popup.locator('body').innerText()
assert.ok(text.length > 20, 'popup rendered')
await popup.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/popup.png` : join(tmpdir(), 'popup.png') })
ok('popup app loads without errors', text.split('\n').filter(Boolean).slice(0, 3).join(' | '))

/* ---- through the real app: a no-lock identity, opened by the background itself ---- */

const shot = (name: string) => process.env.SHOT_DIR ? popup.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) : undefined
try {
  await popup.getByText('Add identity', { exact: true }).first().click()
  const form = popup.locator('form').filter({ has: popup.getByLabel('Identity name') })
  await form.getByLabel('Identity name').fill('Personal')
  await form.getByLabel('Username').fill('bob')
  await form.getByLabel('Master password').fill(MASTER)
  await form.getByText('Local only').click()
  await form.locator('button[type=submit]').click()
  await popup.getByText('Add service').first().waitFor({ timeout: 30_000 })
  await popup.getByText('Add service').first().click()
  await popup.locator('#svc-domain').fill(RP_ID)
  await popup.locator('#method-username').fill('bob@example.com')
  await popup.getByRole('button', { name: 'Add service' }).last().click()
  await popup.waitForTimeout(2000) // the index is written debounced
}
catch (error) {
  await shot('app-flow-failure')
  throw error
}
const stored = await worker.evaluate(() => chrome.storage.local.get(null)) as Record<string, any>
const personal = (stored.identities as { id: string, name: string, lock: string }[]).find(i => i.name === 'Personal')
assert.ok(personal && personal.lock === 'none', 'popup wrote the identity to the index')
assert.equal(stored[`services.${personal.id}`][0].usernames[0], 'bob@example.com')
ok('the popup app writes its index for the extension')

// Close the popup and forget the session: the background must open the
// no-lock identity from the app's IndexedDB with the device key.
await popup.close()
await worker.evaluate(() => chrome.storage.session.clear())
await page.reload()
await page.click('#p')
await page.waitForTimeout(500)
await page.keyboard.press('ArrowDown')
await page.keyboard.press('Enter')
await page.waitForTimeout(500)
const bobI = await deriveI(MASTER)
assert.equal(await page.inputValue('#u'), 'bob@example.com')
assert.equal(await page.inputValue('#p'), servicePassword(bobI, RP_ID, DEFAULT_RULE))
ok('fills for a no-lock identity straight from the app’s storage')

// A passkey saved on the site joins the identity's record when the app next opens.
const bobReg = await ceremony('create', {
  rp: { id: RP_ID, name: 'Example' },
  user: { id: b64url(randomBytes(16)), name: 'bob@example.com', displayName: 'Bob' },
  challenge: challenge(),
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
})
assert.ok(bobReg.ok, `create failed: ${bobReg.name} ${bobReg.message}`)
const app = await context.newPage()
await app.setViewportSize({ width: 400, height: 600 })
await app.goto(`chrome-extension://${extensionId}/index.html?popup=1`)
await app.waitForTimeout(2500)
const after = await worker.evaluate(() => chrome.storage.local.get(null)) as Record<string, any>
assert.equal((after.passkeyEvents ?? []).filter((e: { identityId: string }) => e.identityId === personal.id).length, 0, 'event taken by the app')
const indexed = (after[`services.${personal.id}`] as { domain: string, passkeys: { credentialId: string }[] }[]).find(s => s.domain === RP_ID)
assert.equal(indexed?.passkeys[0]?.credentialId, bobReg.json.id, 'passkey filed under the existing service')
ok('the app files the new passkey under the site’s service')

await context.close()
server.close()
console.log(`\nAll ${passed} extension checks passed.`)
