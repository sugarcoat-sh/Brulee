/**
 * The extension's service worker: the only part that holds secrets outside
 * the popup. It answers the content script with
 *
 *  - passwords for the page's site (derived on request, never stored), and
 *  - passkeys for the page's site (derived from the identity's key: nothing
 *    is stored but the credential ID, see core/passkey.ts).
 *
 * Which identities it can use: those unlocked in the popup during this
 * browser session (chrome.storage.session, memory only, unreadable by
 * content scripts), and identities with no lock, which it opens itself from
 * the app's IndexedDB with the device key, exactly as the app does. The
 * identity's auto-lock applies here too.
 *
 * The page's origin always comes from Chrome (sender.origin), so a page can
 * only reach its own site's entries, and only the top frame is served.
 */
import { fromB64, fromB64url, fromUtf8, toB64url, utf8 } from '@core/bytes'
import { keyCheck, legacyPassword, servicePassword } from '@core/derive'
import { attestationObject, authenticatorData, clientDataJSON, credentialIdFor, derivePasskey, newPasskeyNonce, nonceOf, normRpId, ownsCredential, rpIdAllowed, signAssertion, spki } from '@core/passkey'
import { sha256 } from '@noble/hashes/sha2.js'
import type { SessionSecret } from '@/lib/extension'
import { idbGet } from '@/lib/idb'
import type { NativeIdentity, NativeService } from '@/lib/native'
import type { PasskeyCreated, PasskeyEvent, PasskeyUsed } from '@/lib/passkeys'
import type { IdentityMeta } from '@/lib/store'
import type {
  BackgroundRequest,
  CreateOptionsResponse,
  CreateRequest,
  CredentialResponse,
  FillGetResponse,
  FillListResponse,
  GetOptionsResponse,
  GetRequest,
  IdentityChoice,
  PasskeyChoice,
} from './protocol'

interface Unlocked { id: string, I: Uint8Array, master: string, username: string }

/* ---- the index (written by the popup) ---- */

async function indexIdentities() {
  const { identities = [] } = await chrome.storage.local.get('identities') as { identities?: NativeIdentity[] }
  return identities
}

async function indexServices(identityId: string) {
  const key = `services.${identityId}`
  return ((await chrome.storage.local.get(key))[key] ?? []) as NativeService[]
}

async function pendingEvents() {
  const { passkeyEvents = [] } = await chrome.storage.local.get('passkeyEvents') as { passkeyEvents?: PasskeyEvent[] }
  return passkeyEvents
}

/** Queued until the identity is next open in the popup, which writes them into its record. */
async function pushEvent(event: PasskeyEvent) {
  await chrome.storage.local.set({ passkeyEvents: [...await pendingEvents(), event] })
}

/* ---- unlocked identities ---- */

const sessionKey = (id: string) => `secret.${id}`
const expired = (s: SessionSecret, now = Date.now()) => s.lock !== 'none' && s.autoLockMinutes > 0 && now - s.lastUsed > s.autoLockMinutes * 60_000

/** Session secrets still within their auto-lock; expired ones are removed. */
async function sessionSecrets() {
  const all = await chrome.storage.session.get(null) as Record<string, SessionSecret>
  const live: Record<string, SessionSecret> = {}
  const dead: string[] = []
  for (const [key, s] of Object.entries(all)) {
    if (!key.startsWith('secret.')) continue
    if (expired(s)) dead.push(key)
    else live[key.slice(7)] = s
  }
  if (dead.length) await chrome.storage.session.remove(dead)
  return live
}

/** Use counts as activity for the auto-lock, as it does in the app. */
async function touch(identityId: string) {
  const key = sessionKey(identityId)
  const s = (await chrome.storage.session.get(key))[key] as SessionSecret | undefined
  if (s) await chrome.storage.session.set({ [key]: { ...s, lastUsed: Date.now() } })
}

/** Opens a no-lock identity the way the app does: its cache sealed with the device key. */
async function openNoLock(meta: IdentityMeta): Promise<Unlocked | null> {
  const sealed = meta.sealed
  if (meta.lock !== 'none' || !sealed || sealed.kind !== 'none' || 'native' in sealed) return null
  const deviceKey = await idbGet<CryptoKey>('device-key')
  if (!deviceKey) return null
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(sealed.iv) as BufferSource, additionalData: utf8(`app-v1:identity-cache:${meta.id}`) as BufferSource },
      deviceKey,
      fromB64(sealed.ciphertext) as BufferSource,
    )
    const { I, master } = JSON.parse(fromUtf8(new Uint8Array(plain))) as { I: string, master: string }
    const bytes = fromB64(I)
    return keyCheck(bytes, meta.username) === meta.keyCheck ? { id: meta.id, I: bytes, master, username: meta.username } : null
  }
  catch {
    return null
  }
}

async function unlockedIdentities(): Promise<Map<string, Unlocked>> {
  const out = new Map<string, Unlocked>()
  for (const [id, s] of Object.entries(await sessionSecrets())) out.set(id, { id, I: fromB64(s.I), master: s.master, username: s.username })
  const metas = (await idbGet<IdentityMeta[]>('identities').catch(() => undefined)) ?? []
  for (const meta of metas) {
    if (out.has(meta.id) || meta.lock !== 'none') continue
    const opened = await openNoLock(meta)
    if (opened) out.set(meta.id, opened)
  }
  return out
}

/* ---- sites ---- */

function host(value: string) {
  let h = value.trim().toLowerCase()
  const scheme = h.indexOf('://')
  if (scheme >= 0) h = h.slice(scheme + 3)
  h = h.split(/[/?#:]/)[0] ?? ''
  return h.startsWith('www.') ? h.slice(4) : h
}

/** Same rule as the Android and iOS autofill: the service's host or a subdomain of it. */
function serviceMatches(service: NativeService, pageHost: string) {
  const page = host(pageHost)
  return [service.domain, service.derivationName].some((c) => {
    const h = host(c)
    return h.includes('.') && (page === h || page.endsWith(`.${h}`))
  })
}

/** https pages, and http on localhost for development (as browsers allow WebAuthn). */
function pageOrigin(sender: chrome.runtime.MessageSender) {
  if (!sender.tab || sender.frameId !== 0 || !sender.origin) return null
  const url = new URL(sender.origin)
  const local = url.hostname === 'localhost' || url.hostname.endsWith('.localhost')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null
  return { origin: url.origin, host: url.hostname }
}

/* ---- passwords ---- */

async function fillList(sender: chrome.runtime.MessageSender): Promise<FillListResponse> {
  const page = pageOrigin(sender)
  if (!page) return { entries: [] }
  const unlocked = await unlockedIdentities()
  const entries: FillListResponse['entries'] = []
  for (const identity of await indexIdentities()) {
    for (const service of await indexServices(identity.id)) {
      if (!serviceMatches(service, page.host)) continue
      for (const username of service.usernames) {
        entries.push({ identityId: identity.id, identityName: identity.name, hue: identity.hue, serviceId: service.id, serviceName: service.name, username, locked: !unlocked.has(identity.id) })
      }
    }
  }
  return { entries }
}

async function fillGet(sender: chrome.runtime.MessageSender, identityId: string, serviceId: string, username: string): Promise<FillGetResponse> {
  const page = pageOrigin(sender)
  const service = (await indexServices(identityId)).find(s => s.id === serviceId)
  if (!page || !service || !serviceMatches(service, page.host) || !service.usernames.includes(username)) return { ok: false, reason: 'not-found' }
  const identity = (await unlockedIdentities()).get(identityId)
  if (!identity) return { ok: false, reason: 'locked' }
  const password = service.legacy
    ? legacyPassword(identity.master, service.derivationName)
    : servicePassword(identity.I, service.derivationName, { preset: service.preset, length: service.length, counter: service.counter })
  await touch(identityId)
  return { ok: true, username, password }
}

/* ---- passkeys ---- */

const choice = (meta: NativeIdentity, locked: boolean): IdentityChoice => ({ id: meta.id, name: meta.name, hue: meta.hue, locked })
const fail = (name: 'NotAllowedError' | 'InvalidStateError' | 'NotSupportedError' | 'SecurityError', message: string): CredentialResponse => ({ ok: false, error: { name, message } })

function rpIdFor(page: { host: string }, requested?: string) {
  const rpId = normRpId(requested ?? page.host)
  return rpIdAllowed(rpId, page.host) ? rpId : null
}

async function createOptions(sender: chrome.runtime.MessageSender, request: CreateRequest): Promise<CreateOptionsResponse> {
  const page = pageOrigin(sender)
  const rpId = page && rpIdFor(page, request.rp.id)
  // Only ES256; a site that won't take it gets the browser's own passkeys.
  if (!page || !rpId || !request.pubKeyCredParams.some(p => p.type === 'public-key' && p.alg === -7)) return { supported: false }
  if (request.authenticatorSelection?.authenticatorAttachment === 'cross-platform') return { supported: false }
  const unlocked = await unlockedIdentities()
  const identities = (await indexIdentities()).map(i => choice(i, !unlocked.has(i.id)))
  if (!identities.length) return { supported: false }
  return { supported: true, rpId, rpName: request.rp.name, userName: request.user.name, identities }
}

/** Passkeys in the index for this site, plus ones created here that the popup hasn't filed yet. */
async function knownPasskeys(identityId: string, rpId: string) {
  const fromIndex = (await indexServices(identityId)).flatMap(s => s.passkeys)
  const fromEvents = (await pendingEvents()).filter((e): e is PasskeyCreated => e.type === 'created' && e.identityId === identityId)
  const all = [...fromIndex, ...fromEvents]
  const byId = new Map(all.filter(p => normRpId(p.rpId) === rpId).map(p => [p.credentialId, p]))
  return [...byId.values()]
}

async function getOptions(sender: chrome.runtime.MessageSender, request: GetRequest): Promise<GetOptionsResponse> {
  const page = pageOrigin(sender)
  const rpId = page && rpIdFor(page, request.rpId)
  if (!page || !rpId) return { supported: false }
  const unlocked = await unlockedIdentities()
  const allowed = request.allowCredentials.map(c => c.id)
  const passkeys: PasskeyChoice[] = []
  const lockedIdentities: IdentityChoice[] = []
  for (const meta of await indexIdentities()) {
    const identity = unlocked.get(meta.id)
    const known = await knownPasskeys(meta.id, rpId)
    if (!identity) {
      // A locked identity can't check credential IDs; it offers what its index lists.
      if (known.some(p => !allowed.length || allowed.includes(p.credentialId))) lockedIdentities.push(choice(meta, true))
      continue
    }
    const add = (credentialId: string) => {
      const entry = known.find(p => p.credentialId === credentialId)
      passkeys.push({ identityId: meta.id, identityName: meta.name, hue: meta.hue, credentialId, username: entry?.username ?? meta.username, displayName: entry?.displayName, locked: false })
    }
    if (allowed.length) {
      // The site named its credentials: any this identity derived, listed or not.
      for (const id of allowed) {
        try {
          if (ownsCredential(identity.I, identity.username, rpId, fromB64url(id))) add(id)
        }
        catch {}
      }
    }
    else {
      for (const p of known) add(p.credentialId)
    }
  }
  if (!passkeys.length && !lockedIdentities.length) return { supported: false }
  return { supported: true, rpId, passkeys, lockedIdentities }
}

async function createPasskey(sender: chrome.runtime.MessageSender, identityId: string, request: CreateRequest): Promise<CredentialResponse> {
  const page = pageOrigin(sender)
  const rpId = page && rpIdFor(page, request.rp.id)
  if (!page || !rpId) return fail('SecurityError', 'This site can’t use that passkey domain.')
  const identity = (await unlockedIdentities()).get(identityId)
  if (!identity) return fail('NotAllowedError', 'The identity is locked.')
  for (const { id } of request.excludeCredentials) {
    try {
      if (ownsCredential(identity.I, identity.username, rpId, fromB64url(id))) return fail('InvalidStateError', 'This identity already has a passkey for this account.')
    }
    catch {}
  }
  const nonce = newPasskeyNonce()
  const credentialId = credentialIdFor(identity.I, identity.username, rpId, nonce)
  const key = derivePasskey(identity.I, identity.username, rpId, nonce)
  key.privateKey.fill(0)
  const authData = authenticatorData(rpId, { credentialId, publicKey: key.publicKey })
  const clientData = clientDataJSON('webauthn.create', fromB64url(request.challenge), page.origin)
  const event: PasskeyCreated = {
    type: 'created',
    identityId,
    rpId,
    credentialId: toB64url(credentialId),
    userHandle: request.user.id,
    username: request.user.name,
    ...(request.user.displayName ? { displayName: request.user.displayName } : {}),
    createdAt: Date.now(),
    createdOn: 'chrome',
  }
  await pushEvent(event)
  await touch(identityId)
  return {
    ok: true,
    credential: {
      id: toB64url(credentialId),
      clientDataJSON: toB64url(clientData),
      attestationObject: toB64url(attestationObject(authData)),
      authenticatorData: toB64url(authData),
      publicKey: toB64url(spki(key.publicKey)),
    },
  }
}

async function getPasskey(sender: chrome.runtime.MessageSender, identityId: string, credentialId: string, request: GetRequest): Promise<CredentialResponse> {
  const page = pageOrigin(sender)
  const rpId = page && rpIdFor(page, request.rpId)
  if (!page || !rpId) return fail('SecurityError', 'This site can’t use that passkey domain.')
  const identity = (await unlockedIdentities()).get(identityId)
  if (!identity) return fail('NotAllowedError', 'The identity is locked.')
  const id = fromB64url(credentialId)
  const nonce = nonceOf(id)
  if (!nonce || !ownsCredential(identity.I, identity.username, rpId, id)) return fail('NotAllowedError', 'That passkey isn’t this identity’s.')
  if (request.allowCredentials.length && !request.allowCredentials.some(c => c.id === credentialId)) return fail('NotAllowedError', 'The site didn’t ask for that passkey.')
  const key = derivePasskey(identity.I, identity.username, rpId, nonce)
  const authData = authenticatorData(rpId)
  const clientData = clientDataJSON('webauthn.get', fromB64url(request.challenge), page.origin)
  const signature = signAssertion(key.privateKey, authData, sha256(clientData))
  key.privateKey.fill(0)
  const known = (await knownPasskeys(identityId, rpId)).find(p => p.credentialId === credentialId)
  const event: PasskeyUsed = { type: 'used', identityId, credentialId, usedAt: Date.now() }
  await pushEvent(event)
  await touch(identityId)
  return {
    ok: true,
    credential: {
      id: credentialId,
      clientDataJSON: toB64url(clientData),
      authenticatorData: toB64url(authData),
      signature: toB64url(signature),
      userHandle: known?.userHandle ?? null,
    },
  }
}

/* ---- the popup ---- */

/** Tabs waiting for an unlock, told when one happens. */
const waiting = new Set<number>()

async function openPopup(sender: chrome.runtime.MessageSender) {
  if (sender.tab?.id !== undefined) waiting.add(sender.tab.id)
  try {
    await chrome.action.openPopup({ windowId: sender.tab?.windowId })
  }
  catch {
    // No popup without a focused normal window (or an older Chrome): a small window instead.
    await chrome.windows.create({ url: chrome.runtime.getURL('index.html?popup=1'), type: 'popup', width: 420, height: 640 })
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  const relevant = area === 'session' || (area === 'local' && Object.keys(changes).some(k => k === 'identities' || k.startsWith('services.')))
  if (!relevant) return
  for (const tabId of waiting) chrome.tabs.sendMessage(tabId, { type: 'state-changed' }).catch(() => waiting.delete(tabId))
})

/* ---- auto-lock ---- */

chrome.alarms.create('auto-lock', { periodInMinutes: 1 })
chrome.alarms.onAlarm.addListener(alarm => alarm.name === 'auto-lock' && void sessionSecrets())

/* ---- messages ---- */

async function handle(message: BackgroundRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (message.type) {
    case 'fill:list': return fillList(sender)
    case 'fill:get': return fillGet(sender, message.identityId, message.serviceId, message.username)
    case 'open-popup': return openPopup(sender)
    case 'passkey:create-options': return createOptions(sender, message.request)
    case 'passkey:get-options': return getOptions(sender, message.request)
    case 'passkey:create': return createPasskey(sender, message.identityId, message.request)
    case 'passkey:get': return getPasskey(sender, message.identityId, message.credentialId, message.request)
  }
}

chrome.runtime.onMessage.addListener((message: BackgroundRequest, sender, sendResponse) => {
  // Only this extension's content scripts (extension pages use storage directly).
  if (sender.id !== chrome.runtime.id || !sender.tab) return false
  handle(message, sender).then(sendResponse, (error: unknown) => {
    console.error('Brulee:', error)
    sendResponse(undefined)
  })
  return true
})
