/**
 * Shared state for identities: what's remembered on this device (metadata,
 * in IndexedDB) and what's open right now (secrets and decrypted records,
 * memory only). Logic lives in identities.ts, sync.ts and vault.ts.
 */
import { markRaw, reactive, ref } from 'vue'
import type { IdentityKeypair } from '@core/derive'
import { identityKeypair, keyCheck, remoteKey } from '@core/derive'
import type { AccountRecord } from '@core/record'
import type { LockKind, SealedCache } from './locks'
import type { Category, Service } from './types'

export type ServiceRecord = AccountRecord<Service, Category>

/** Remembered on this device. Nothing here opens anything by itself. */
export interface IdentityMeta {
  id: string
  /** Display name, e.g. "Work". */
  name: string
  /** Normalised username. Local only: the server sees just the public key. */
  username: string
  /** Hue index 0–7 for the identity's colour. */
  hue: number
  /** null: local only, never synced. */
  serverUrl: string | null
  lock: LockKind
  sealed: SealedCache | null
  /** Minutes idle before locking; 0 = never. Ignored for the "none" lock. */
  autoLockMinutes: number
  /** Checks a typed master offline (keyed from I, so it costs an Argon2 per guess). */
  keyCheck: string
  /** Typo-check symbols for the master, shown when unlocking. */
  fingerprint: { glyph: number, hue: number }[]
  createdAt: number
}

/** An open identity's keys. Memory only. */
export interface IdentitySecrets {
  I: Uint8Array
  /** Kept for legacy services, which need the raw master. */
  master: string
  username: string
  keys: IdentityKeypair
  remoteKey: Uint8Array
  keyCheck: string
}

export function makeSecrets(I: Uint8Array, username: string, master: string): IdentitySecrets {
  return markRaw({ I, master, username, keys: identityKeypair(I, username), remoteKey: remoteKey(I, username), keyCheck: keyCheck(I, username) })
}

export interface SyncState {
  revision: number
  dirty: boolean
  changes: number
  syncing: boolean
  failure: string | null
  lastSyncedAt: number | null
}

/** Every identity remembered on this device, in display order. */
export const identities = ref<IdentityMeta[]>([])

/** Secrets of open identities (not reactive: never rendered). */
export const secrets = new Map<string, IdentitySecrets>()

/** Decrypted records of open identities. An identity is open iff it has one here. */
export const records = reactive<Record<string, ServiceRecord>>({})

/** Sync bookkeeping per open identity. */
export const syncStates = reactive<Record<string, SyncState>>({})

export const metaOf = (id: string) => identities.value.find(i => i.id === id)
export const isOpen = (id: string) => id in records && secrets.has(id)
