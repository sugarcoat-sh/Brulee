/**
 * Bridge to the native shells (Capacitor). In the Android and iOS apps every
 * identity's lock lives in the platform key store (Keystore / Keychain), not
 * in IndexedDB, so the autofill extension can use the same copy:
 *
 *  - none:      key-store key with no user presence (after first unlock).
 *  - pin:       Argon2id("app-v1:pin:" + pin, salt) over the device-key blob,
 *               same construction as the web lock, computed natively.
 *  - biometric: key-store key that needs Face ID / fingerprint. One prompt
 *               opens every biometric identity.
 *  - master:    nothing stored.
 *
 * The app also hands the native side a password index per identity (service
 * names, domains, usernames and rules — never passwords) so autofill can list
 * matches before anything is unlocked.
 */
import { Capacitor, registerPlugin } from '@capacitor/core'
import { fromB64, toB64 } from '@core/bytes'
import type { Preset } from '@core/derive'
import type { CachePlaintext, LockKind } from './locks'
import type { IndexPasskey, PasskeyEvent } from './passkeys'

export type NativeLock = Exclude<LockKind, 'master'>

export interface NativeCapabilities {
  platform: 'android' | 'ios'
  /** Strong biometrics enrolled and usable for the biometric lock. */
  biometric: boolean
  /** This OS can use Brulee as its password autofill provider. */
  autofill: boolean
  /** Brulee is currently turned on as an autofill provider. */
  autofillEnabled: boolean | null
}

export interface NativeIdentity {
  id: string
  name: string
  hue: number
  lock: LockKind
  /** Kept on the device only; with keyCheck, lets autofill reject a mistyped master. */
  username: string
  keyCheck: string
}

/** What autofill needs to derive one password or offer its passkeys. No secrets. */
export interface NativeService {
  id: string
  name: string
  domain: string
  /** derivationDomain || domain: the exact input to the password derivation. */
  derivationName: string
  /** Password usernames; empty when the service only has passkeys. */
  usernames: string[]
  passkeys: IndexPasskey[]
  preset: Preset
  length: number
  counter: number
  legacy: boolean
}

interface BruleeNativePlugin {
  capabilities(): Promise<NativeCapabilities>
  storeSecret(options: { identityId: string, kind: NativeLock, pin?: string, I: string, master: string }): Promise<void>
  /** Biometric identities in one call share one prompt. */
  loadSecrets(options: { identityIds: string[], pin?: string, reason: string }): Promise<{ secrets: Record<string, { I: string, master: string }> }>
  removeSecret(options: { identityId: string }): Promise<void>
  setIdentities(options: { identities: NativeIdentity[] }): Promise<void>
  setServices(options: { identityId: string, services: NativeService[] }): Promise<void>
  openAutofillSettings(): Promise<void>
  /** Passkeys created or used by the provider since; returned once, then dropped. */
  takePasskeyEvents(options: { identityIds: string[] }): Promise<{ events: PasskeyEvent[] }>
}

const plugin = registerPlugin<BruleeNativePlugin>('BruleeNative')

export const isNative = Capacitor.isNativePlatform()

let caps: NativeCapabilities | null = null

/** Read once at startup (initIdentities), so the lock pickers can stay synchronous. */
export async function loadCapabilities() {
  if (!isNative) return null
  try {
    caps = await plugin.capabilities()
  }
  catch {
    caps = null
  }
  return caps
}

export const nativeCapabilities = () => caps

/** Thrown when the native store refuses (wrong PIN, cancelled prompt, key invalidated). */
export class NativeLockError extends Error {}

function rethrow(error: unknown): never {
  const message = (error as { message?: string })?.message ?? String(error)
  throw new NativeLockError(message)
}

export async function storeSecret(identityId: string, kind: NativeLock, plaintext: CachePlaintext, pin?: string) {
  try {
    await plugin.storeSecret({ identityId, kind, pin, I: toB64(plaintext.I), master: plaintext.master })
  }
  catch (error) {
    rethrow(error)
  }
}

/*
 * Biometric unlocks requested in the same tick (unlockBiometrics) are batched
 * into one loadSecrets call, so the user sees one prompt.
 */
let batch: { ids: string[], promise: Promise<Record<string, { I: string, master: string }>> } | null = null

export async function loadSecret(identityId: string, kind: NativeLock, pin?: string): Promise<CachePlaintext> {
  let secrets: Record<string, { I: string, master: string }>
  try {
    if (kind === 'biometric') {
      if (!batch) {
        const current: { ids: string[], promise: Promise<Record<string, { I: string, master: string }>> } = { ids: [], promise: null! }
        current.promise = Promise.resolve().then(async () => {
          batch = null
          return (await plugin.loadSecrets({ identityIds: current.ids, reason: 'Unlock Brulee' })).secrets
        })
        batch = current
      }
      batch.ids.push(identityId)
      secrets = await batch.promise
    }
    else {
      secrets = (await plugin.loadSecrets({ identityIds: [identityId], pin, reason: 'Unlock Brulee' })).secrets
    }
  }
  catch (error) {
    rethrow(error)
  }
  const found = secrets[identityId]
  if (!found) throw new NativeLockError('This device no longer has a saved unlock. Use the master password.')
  return { I: fromB64(found.I), master: found.master }
}

export async function removeSecret(identityId: string) {
  if (isNative) await plugin.removeSecret({ identityId }).catch(() => {})
}

export async function setIdentities(identities: NativeIdentity[]) {
  if (isNative) await plugin.setIdentities({ identities }).catch(() => {})
}

export async function setServices(identityId: string, services: NativeService[]) {
  if (isNative) await plugin.setServices({ identityId, services }).catch(() => {})
}

export async function openAutofillSettings() {
  if (isNative) await plugin.openAutofillSettings()
}

export async function takePasskeyEvents(identityIds: string[]): Promise<PasskeyEvent[]> {
  if (!isNative || !identityIds.length) return []
  try {
    return (await plugin.takePasskeyEvents({ identityIds })).events
  }
  catch {
    return []
  }
}
