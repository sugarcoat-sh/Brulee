/**
 * The app running inside the browser extension (its popup, or a tab at
 * chrome-extension://…/index.html). Everything else in the app works as on
 * the web; this module connects it to the extension's background worker:
 *
 *  - the autofill index (identities, services, passkey IDs; no secrets) goes
 *    to chrome.storage.local, like the native apps' index;
 *  - identities you unlock here are shared with the background for this
 *    browser session (chrome.storage.session: memory only, extension pages
 *    only, never content scripts) so it can fill and sign. Locking here, the
 *    identity's auto-lock, or closing the browser removes them;
 *  - passkeys the extension created or used come back as events and are
 *    written into the identity's record.
 */
import { watch } from 'vue'
import { fromB64, toB64 } from '@core/bytes'
import type { NativeIdentity, NativeService } from './native'
import type { PasskeyEvent } from './passkeys'
import { identities, records, secrets } from './store'

export const isExtension = typeof chrome !== 'undefined' && !!chrome.runtime?.id && location.protocol === 'chrome-extension:'

/** What the background keeps per unlocked identity. Shape shared with extension/background.ts. */
export interface SessionSecret {
  I: string
  master: string
  username: string
  lock: string
  autoLockMinutes: number
  lastUsed: number
}

export const sessionKey = (identityId: string) => `secret.${identityId}`

/** Identities the background still holds for this session (popup reopened). */
export async function sessionSecrets(): Promise<{ id: string, I: Uint8Array, master: string }[]> {
  if (!isExtension) return []
  const all = await chrome.storage.session.get(null) as Record<string, SessionSecret>
  const now = Date.now()
  return Object.entries(all)
    // Past its auto-lock (the background's minute timer may not have run yet).
    .filter(([key, s]) => key.startsWith('secret.') && !(s.lock !== 'none' && s.autoLockMinutes > 0 && now - s.lastUsed > s.autoLockMinutes * 60_000))
    .map(([key, s]) => ({ id: key.slice(7), I: fromB64(s.I), master: s.master }))
}

export const extensionCompanion = {
  setIdentities: async (list: NativeIdentity[]) => {
    await chrome.storage.local.set({ identities: list })
  },
  setServices: async (identityId: string, services: NativeService[]) => {
    if (services.length) await chrome.storage.local.set({ [`services.${identityId}`]: services })
    else await chrome.storage.local.remove(`services.${identityId}`)
  },
  takePasskeyEvents: async (identityIds: string[]): Promise<PasskeyEvent[]> => {
    const { passkeyEvents = [] } = await chrome.storage.local.get('passkeyEvents') as { passkeyEvents?: PasskeyEvent[] }
    const taken = passkeyEvents.filter(e => identityIds.includes(e.identityId))
    if (taken.length) await chrome.storage.local.set({ passkeyEvents: passkeyEvents.filter(e => !identityIds.includes(e.identityId)) })
    return taken
  },
  onPasskeyEvents: (callback: () => void) => {
    chrome.storage.onChanged.addListener((changes, area) => area === 'local' && 'passkeyEvents' in changes && callback())
  },
}

/** Mirrors which identities are open into the session store. */
export function startSessionMirror() {
  watch(() => Object.keys(records).sort().join(), async () => {
    const open = new Set(Object.keys(records))
    const stored = await chrome.storage.session.get(null) as Record<string, SessionSecret>
    const updates: Record<string, SessionSecret> = {}
    for (const id of open) {
      const s = secrets.get(id)
      const meta = identities.value.find(i => i.id === id)
      if (!s || !meta || stored[sessionKey(id)]) continue
      updates[sessionKey(id)] = { I: toB64(s.I), master: s.master, username: s.username, lock: meta.lock, autoLockMinutes: meta.autoLockMinutes, lastUsed: Date.now() }
    }
    if (Object.keys(updates).length) await chrome.storage.session.set(updates)
    const closed = Object.keys(stored).filter(k => k.startsWith('secret.') && !open.has(k.slice(7)))
    if (closed.length) await chrome.storage.session.remove(closed)
  }, { immediate: true })
  // Lock and auto-lock settings changed here apply to the background's copy too.
  watch(() => identities.value.map(i => `${i.id}:${i.lock}:${i.autoLockMinutes}`).join(), async () => {
    const stored = await chrome.storage.session.get(null) as Record<string, SessionSecret>
    const updates: Record<string, SessionSecret> = {}
    for (const meta of identities.value) {
      const s = stored[sessionKey(meta.id)]
      if (s && (s.lock !== meta.lock || s.autoLockMinutes !== meta.autoLockMinutes)) updates[sessionKey(meta.id)] = { ...s, lock: meta.lock, autoLockMinutes: meta.autoLockMinutes }
    }
    if (Object.keys(updates).length) await chrome.storage.session.set(updates)
  })
  // Time in the popup counts as activity for the background's auto-lock.
  const bump = async () => {
    const stored = await chrome.storage.session.get(null) as Record<string, SessionSecret>
    const updates: Record<string, SessionSecret> = {}
    for (const id of Object.keys(records)) {
      const s = stored[sessionKey(id)]
      if (s) updates[sessionKey(id)] = { ...s, lastUsed: Date.now() }
    }
    if (Object.keys(updates).length) await chrome.storage.session.set(updates)
  }
  setInterval(() => document.visibilityState === 'visible' && void bump(), 30_000)
  addEventListener('pagehide', () => void bump())
  document.addEventListener('visibilitychange', () => void bump())
}

/** The popup is small; a tab has room for imports, the camera and file pickers. */
export const isPopup = isExtension && new URLSearchParams(location.search).get('popup') === '1'
export function openInTab(hash = '') {
  void chrome.tabs.create({ url: chrome.runtime.getURL(`index.html${hash}`) })
  window.close()
}
