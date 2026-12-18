/**
 * Identities. There are no accounts and no login: the app holds any number
 * of identities, each a (username, master password) pair with its own keys,
 * its own record, its own server (or none) and its own lock.
 *
 *   I = Argon2id(master)                    → service passwords (master + service only)
 *   identityKeypair(I, username)            → the identity's only name on a server
 *   remoteKey(I, username), secretKey(...)  → its record and secrets, isolated per identity
 *
 * Adding an identity that already exists on its server imports it: the
 * first sync pulls its record.
 */
import { computed } from 'vue'
import { fingerprint, normUsername } from '@core/derive'
import { api, ApiError, normalizeServer, testConnection } from './api'
import { extensionCompanion, isExtension, sessionSecrets, startSessionMirror } from './extension'
import { idbDelete, idbGet, idbSet, requestPersistence } from './idb'
import { deriveI } from './kdf'
import type { LockInput, LockKind } from './locks'
import { LockError, open as openCache, seal } from './locks'
import { isNative, loadCapabilities, removeSecret, setIdentities as nativeSetIdentities, setServices, takePasskeyEvents } from './native'
import { startCompanionSync } from './nativeSync'
import type { IdentityMeta, IdentitySecrets } from './store'
import { identities, isOpen, makeSecrets, metaOf, records, secrets } from './store'
import { closeRecordFor, deleteLocalRecord, moveIdentity, openRecordFor } from './sync'

const KEY = 'identities'
export const HUES = 8

async function save() {
  await idbSet(KEY, JSON.parse(JSON.stringify(identities.value)))
}

/** Loads remembered identities and opens every one with no lock. Awaited before mount. */
export async function initIdentities() {
  await loadCapabilities()
  try {
    identities.value = (await idbGet<IdentityMeta[]>(KEY)) ?? []
  }
  catch {
    identities.value = [] // storage blocked (some private modes)
    return
  }
  // Extension popup: identities unlocked earlier this browser session reopen without asking.
  for (const s of await sessionSecrets()) {
    const meta = metaOf(s.id)
    if (!meta || isOpen(s.id)) continue
    const opened = makeSecrets(s.I, meta.username, s.master)
    if (opened.keyCheck === meta.keyCheck) await becomeOpen(s.id, opened)
  }
  await Promise.all(identities.value.filter(i => i.lock === 'none' && !isOpen(i.id)).map(i => unlock(i.id).catch(() => {})))
  if (isNative) startCompanionSync({ setIdentities: nativeSetIdentities, setServices, takePasskeyEvents })
  if (isExtension) {
    startCompanionSync(extensionCompanion)
    startSessionMirror()
  }
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false, field: 'name' | 'username' | 'master' | 'server' | 'lock' | 'pin', message: string }
const fail = (field: Extract<Result, { ok: false }>['field'], message: string) => ({ ok: false, field, message }) as const

async function becomeOpen(id: string, s: IdentitySecrets) {
  secrets.set(id, s)
  return openRecordFor(id)
}

/* ---- add / import ---- */

export interface AddIdentityInput {
  name: string
  username: string
  master: string
  /** I already derived while the user typed. */
  I?: Uint8Array | null
  serverUrl: string | null
  lock: LockInput
  autoLockMinutes: number
}

export async function addIdentity(input: AddIdentityInput): Promise<Result<{ id: string, imported: boolean }>> {
  const username = normUsername(input.username)
  if (!username) return fail('username', 'Enter a username. It’s part of the identity (only you see it).')
  if (!input.master) return fail('master', 'Enter the master password.')
  if (input.lock.kind === 'pin' && !/^\d{4,12}$/.test(input.lock.pin)) return fail('pin', 'Use a PIN of 4–12 digits.')
  const serverUrl = input.serverUrl === null ? null : normalizeServer(input.serverUrl)
  if (serverUrl) {
    const test = await testConnection(serverUrl)
    if (!test.ok) return fail('server', test.message)
  }

  const I = input.I ?? await deriveI(input.master)
  const s = makeSecrets(I, username, input.master)
  if (identities.value.some(i => i.username === username && i.keyCheck === s.keyCheck))
    return fail('username', 'That identity is already on this device.')

  const id = crypto.randomUUID()
  let sealed
  try {
    sealed = await seal(id, input.lock, { I, master: input.master })
  }
  catch (error) {
    return fail('lock', error instanceof LockError ? error.message : 'Biometric setup was cancelled.')
  }
  const used = new Set(identities.value.map(i => i.hue))
  const meta: IdentityMeta = {
    id,
    name: input.name.trim() || username,
    username,
    hue: Array.from({ length: HUES }, (_, h) => h).find(h => !used.has(h)) ?? identities.value.length % HUES,
    serverUrl,
    lock: input.lock.kind,
    sealed,
    autoLockMinutes: input.autoLockMinutes,
    keyCheck: s.keyCheck,
    fingerprint: fingerprint(I),
    createdAt: Date.now(),
  }
  identities.value = [...identities.value, meta]
  await save()
  requestPersistence()
  const { synced } = await becomeOpen(id, s)
  await synced
  return { ok: true, id, imported: Object.keys(records[id]?.items ?? {}).length > 0 }
}

/* ---- unlock / lock ---- */

export interface UnlockInput { pin?: string, master?: string }

/** Opens an identity with its lock (or the master password, which always works). */
export async function unlock(id: string, input: UnlockInput = {}): Promise<Result> {
  const meta = metaOf(id)
  if (!meta) return fail('name', 'Unknown identity.')
  if (isOpen(id)) return { ok: true }
  let s: IdentitySecrets
  if (input.master !== undefined || !meta.sealed) {
    if (!input.master) return fail('master', 'Enter the master password.')
    const I = await deriveI(input.master)
    s = makeSecrets(I, meta.username, input.master)
    if (s.keyCheck !== meta.keyCheck) return fail('master', 'That isn’t this identity’s master password.')
  }
  else {
    try {
      const cache = await openCache(id, meta.sealed, input.pin)
      s = makeSecrets(cache.I, meta.username, cache.master)
    }
    catch (error) {
      return fail(meta.lock === 'pin' ? 'pin' : 'lock', error instanceof LockError ? error.message : 'Biometric unlock was cancelled.')
    }
    if (s.keyCheck !== meta.keyCheck) return fail('lock', 'The saved unlock is out of date. Use the master password.')
  }
  await becomeOpen(id, s)
  return { ok: true }
}

/** One biometric prompt for every biometric identity that's locked. */
export async function unlockBiometrics(): Promise<Result> {
  const targets = identities.value.filter(i => i.lock === 'biometric' && !isOpen(i.id))
  // Started in the same tick, so they share a single PRF prompt.
  const results = await Promise.all(targets.map(i => unlock(i.id)))
  return results.find(r => !r.ok) ?? { ok: true }
}

export async function lock(id: string) {
  if (!isOpen(id)) return
  await closeRecordFor(id)
  const s = secrets.get(id)
  secrets.delete(id)
  s?.I.fill(0)
  s?.remoteKey.fill(0)
  s?.keys.secretKey.fill(0)
}

/** Locks every identity that has a lock (those with none stay open). */
export async function lockAll() {
  await Promise.all(identities.value.filter(i => i.lock !== 'none').map(i => lock(i.id)))
}

/* ---- settings ---- */

function patch(id: string, changes: Partial<IdentityMeta>) {
  identities.value = identities.value.map(i => (i.id === id ? { ...i, ...changes } : i))
  return save()
}

export const renameIdentity = (id: string, name: string) => patch(id, { name: name.trim() || metaOf(id)!.username })
export const setHue = (id: string, hue: number) => patch(id, { hue })
export const setAutoLock = (id: string, autoLockMinutes: number) => patch(id, { autoLockMinutes })

/** Changes the lock. The identity must be open (its secrets are re-sealed). */
export async function setLock(id: string, lock: LockInput): Promise<Result> {
  const s = secrets.get(id)
  if (!s) return fail('lock', 'Unlock the identity first.')
  if (lock.kind === 'pin' && !/^\d{4,12}$/.test(lock.pin)) return fail('pin', 'Use a PIN of 4–12 digits.')
  try {
    const sealed = await seal(id, lock, { I: s.I, master: s.master })
    await patch(id, { lock: lock.kind, sealed })
    return { ok: true }
  }
  catch (error) {
    return fail('lock', error instanceof LockError ? error.message : 'Biometric setup was cancelled.')
  }
}

/** Moves the identity to another server, or makes it local-only (null). */
export async function setServer(id: string, serverUrl: string | null): Promise<Result> {
  const url = serverUrl === null ? null : normalizeServer(serverUrl)
  if (url) {
    const test = await testConnection(url)
    if (!test.ok) return fail('server', test.message)
  }
  try {
    await patch(id, { serverUrl: url })
    await moveIdentity(id, url)
    return { ok: true }
  }
  catch (error) {
    return fail('server', (error as Error).message)
  }
}

/** Forgets the identity on this device; optionally deletes it from its server too. */
export async function removeIdentity(id: string, fromServer = false): Promise<Result> {
  const meta = metaOf(id)
  const s = secrets.get(id)
  if (!meta) return { ok: true }
  if (fromServer && meta.serverUrl) {
    if (!s) return fail('lock', 'Unlock the identity to delete it from its server.')
    try {
      await api.deleteIdentity(meta.serverUrl, s.keys)
    }
    catch (error) {
      return fail('server', error instanceof ApiError ? error.message : 'Can’t reach the server.')
    }
  }
  await lock(id)
  await deleteLocalRecord(id)
  await removeSecret(id)
  await setServices(id, [])
  identities.value = identities.value.filter(i => i.id !== id)
  await save()
  if (!identities.value.length) await idbDelete(KEY)
  return { ok: true }
}

/* ---- views ---- */

export const openIdentities = computed(() => identities.value.filter(i => i.id in records))
export const lockedIdentities = computed(() => identities.value.filter(i => !(i.id in records)))
export const anyOpen = computed(() => openIdentities.value.length > 0)
export const hasLockable = computed(() => openIdentities.value.some(i => i.lock !== 'none'))

export function useIdentities() {
  return { identities, openIdentities, lockedIdentities, anyOpen, hasLockable }
}

export type { IdentityMeta, LockKind }
