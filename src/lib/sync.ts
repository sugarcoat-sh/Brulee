/**
 * Sync, per identity.
 *
 * An open identity's record lives decrypted in memory. On every change it is
 * sealed with that identity's remoteKey and the ciphertext written to
 * IndexedDB (rule 2: never plaintext on disk). Synced identities then upload
 * it with the last known revision, signed with the identity's key; if another
 * device got there first (409) the two copies are merged item by item and the
 * upload retried. Local-only identities stop after the local write.
 */
import { useOnline, useStorage } from '@vueuse/core'
import { computed, toRaw, watch } from 'vue'
import { emptyRecord, mergeRecords, openRecord, sealRecord } from '@core/record'
import { api, ApiError, NetworkError } from './api'
import { idbDelete, idbGet, idbSet } from './idb'
import type { ServiceRecord } from './store'
import { identities, isOpen, metaOf, records, secrets, syncStates } from './store'
import type { Category, Service } from './types'

/** The record's ciphertext as last produced or received, plus where we were. */
interface LocalRecord {
  revision: number
  ciphertext: string
  dirty: boolean
}

const localKey = (identityId: string) => `record:${identityId}`

/** UI preference (not secret): pause all syncing. */
const settings = useStorage('brulee.sync', { enabled: true }, localStorage, { mergeDefaults: true })
const online = useOnline()

async function persist(id: string) {
  const record = records[id]
  const s = secrets.get(id)
  const state = syncStates[id]
  if (!record || !s || !state) return null
  const ciphertext = sealRecord(s.remoteKey, toRaw(record))
  await idbSet(localKey(id), { revision: state.revision, ciphertext, dirty: state.dirty } satisfies LocalRecord)
  return ciphertext
}

function adopt(id: string, remote: { revision: number, ciphertext: string | null }) {
  const s = secrets.get(id)!
  if (remote.ciphertext && records[id]) records[id] = mergeRecords(toRaw(records[id]!), openRecord<Service, Category>(s.remoteKey, remote.ciphertext))
  syncStates[id]!.revision = remote.revision
}

async function pull(id: string, serverUrl: string) {
  const remote = await api.getRecord(serverUrl, secrets.get(id)!.keys)
  if (remote.revision !== syncStates[id]!.revision) {
    adopt(id, remote)
    await persist(id)
  }
}

async function push(id: string, serverUrl: string) {
  const state = syncStates[id]!
  for (let attempt = 0; attempt < 5; attempt++) {
    const sent = state.changes
    const ciphertext = await persist(id)
    if (!ciphertext) return
    try {
      state.revision = (await api.putRecord(serverUrl, secrets.get(id)!.keys, state.revision, ciphertext)).revision
      state.changes = Math.max(0, state.changes - sent)
      state.dirty = state.changes > 0
      await persist(id)
      return
    }
    catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error
      adopt(id, error.body as { revision: number, ciphertext: string | null })
    }
  }
  throw new Error('The server keeps changing; try again in a moment.')
}

/** Pulls then pushes one identity. False if it couldn't. */
export async function syncIdentity(id: string): Promise<boolean> {
  const meta = metaOf(id)
  const state = syncStates[id]
  if (!meta?.serverUrl || !state || !isOpen(id) || state.syncing || !settings.value.enabled) return false
  state.syncing = true
  try {
    await pull(id, meta.serverUrl)
    // Revision 0 after a pull: the server has never seen this identity, so create it.
    if (state.dirty || state.revision === 0) await push(id, meta.serverUrl)
    state.failure = null
    state.lastSyncedAt = Date.now()
    return true
  }
  catch (error) {
    state.failure = error instanceof NetworkError ? null : (error as Error).message
    return false
  }
  finally {
    state.syncing = false
  }
}

const persistTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pushTimers = new Map<string, ReturnType<typeof setTimeout>>()

/** Called by the vault on every change: save locally now, upload shortly. */
export function markDirty(id: string) {
  const state = syncStates[id]
  if (!state) return
  state.dirty = true
  state.changes++
  clearTimeout(persistTimers.get(id))
  persistTimers.set(id, setTimeout(() => {
    persistTimers.delete(id)
    void persist(id)
  }, 200))
  clearTimeout(pushTimers.get(id))
  pushTimers.set(id, setTimeout(() => void syncIdentity(id), 1500))
}

/**
 * Opens an identity's record: the local copy first (works offline), then a
 * sync if it has a server. Its secrets must already be set. Resolves once
 * the local copy is open, with the first sync's promise.
 */
export async function openRecordFor(id: string): Promise<{ synced: Promise<boolean> }> {
  const s = secrets.get(id)!
  const local = await idbGet<LocalRecord>(localKey(id))
  let record: ServiceRecord = emptyRecord<Service, Category>(s.keyCheck)
  syncStates[id] = { revision: 0, dirty: false, changes: 0, syncing: false, failure: null, lastSyncedAt: null }
  if (local) {
    try {
      record = openRecord<Service, Category>(s.remoteKey, local.ciphertext)
      syncStates[id]!.revision = local.revision
      syncStates[id]!.dirty = local.dirty
      syncStates[id]!.changes = local.dirty ? 1 : 0
    }
    catch {
      // Sealed under other keys (shouldn't happen): the server copy wins.
    }
  }
  records[id] = record
  if (!local) await persist(id)
  // Returned (not awaited) so the vault opens at once; adding an identity waits for it.
  return { synced: metaOf(id)?.serverUrl ? syncIdentity(id) : Promise.resolve(true) }
}

/** Lock: write anything pending, then forget the decrypted record. */
export async function closeRecordFor(id: string) {
  clearTimeout(pushTimers.get(id))
  pushTimers.delete(id)
  if (persistTimers.has(id)) {
    clearTimeout(persistTimers.get(id))
    persistTimers.delete(id)
    await persist(id)
  }
  delete records[id]
  delete syncStates[id]
}

/** Removes this device's copy of an identity's record. */
export const deleteLocalRecord = (id: string) => idbDelete(localKey(id))

/**
 * Points an identity at another server (or none). Anything already stored
 * there for this identity is merged in, then the whole record is uploaded.
 */
export async function moveIdentity(id: string, serverUrl: string | null) {
  const state = syncStates[id]
  if (!state) throw new Error('Unlock the identity first.')
  state.revision = 0
  state.dirty = true
  state.changes = Math.max(1, state.changes)
  if (serverUrl === null) return void (await persist(id))
  await pull(id, serverUrl)
  await push(id, serverUrl)
  state.lastSyncedAt = Date.now()
}

/**
 * Restores an exported backup (Settings → Export backup) into an open
 * identity: merged item by item, newest wins, then saved and synced. The
 * backup only opens with the same username and master password.
 */
export function restoreBackup(id: string, fileText: string): { ok: true, services: number } | { ok: false, message: string } {
  const s = secrets.get(id)
  const record = records[id]
  if (!s || !record) return { ok: false, message: 'Unlock the identity first.' }
  let backup: { format?: string, ciphertext?: string }
  try {
    backup = JSON.parse(fileText)
  }
  catch {
    return { ok: false, message: 'That isn’t a Brulee backup file.' }
  }
  if ((backup.format !== 'brulee-identity-backup' && backup.format !== 'hashpass-identity-backup') || typeof backup.ciphertext !== 'string')
    return { ok: false, message: 'That isn’t a Brulee backup file.' }
  let restored: ServiceRecord
  try {
    restored = openRecord<Service, Category>(s.remoteKey, backup.ciphertext)
  }
  catch {
    return { ok: false, message: 'This backup belongs to another identity: it only opens with the username and master password it was exported from.' }
  }
  records[id] = mergeRecords(toRaw(record), restored)
  markDirty(id)
  return { ok: true, services: Object.keys(restored.items).length }
}

/** The sealed record exactly as the server stores it, for export. */
export function sealedRecord(id: string) {
  const s = secrets.get(id)
  const record = records[id]
  return s && record ? sealRecord(s.remoteKey, toRaw(record)) : null
}

/* ---- aggregate status for the UI ---- */

export type SyncStatus = 'disabled' | 'local' | 'idle' | 'syncing' | 'synced' | 'offline' | 'error'

const synced = computed(() => identities.value.filter(i => i.serverUrl && syncStates[i.id]))

const status = computed<SyncStatus>(() => {
  if (!settings.value.enabled) return 'disabled'
  if (!synced.value.length) return 'local'
  if (!online.value) return 'offline'
  const states = synced.value.map(i => syncStates[i.id]!)
  if (states.some(s => s.syncing)) return 'syncing'
  if (states.some(s => s.failure)) return 'error'
  if (states.some(s => s.dirty)) return 'idle'
  return 'synced'
})
const pending = computed(() => synced.value.reduce((n, i) => n + (syncStates[i.id]!.dirty ? Math.max(1, syncStates[i.id]!.changes) : 0), 0))
const lastSyncedAt = computed(() => Math.max(0, ...synced.value.map(i => syncStates[i.id]!.lastSyncedAt ?? 0)) || null)

async function syncAll() {
  const results = await Promise.all(synced.value.map(i => syncIdentity(i.id)))
  return results.every(Boolean)
}

watch(online, (isOnline) => {
  if (isOnline) void syncAll()
})
watch(() => settings.value.enabled, enabled => enabled && void syncAll())

export function useSync() {
  return { settings, status, pending, lastSyncedAt, syncNow: syncAll }
}
