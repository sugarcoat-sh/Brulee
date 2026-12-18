/**
 * Per-identity locks: how an identity's secrets ({ I, master }) are kept on
 * this device between visits. Each identity picks one:
 *
 *  - none:      sealed with this device's key — a non-extractable WebCrypto
 *               AES key in IndexedDB. Opens with no prompt. Page scripts can
 *               use the key but never read it out; a copy of the browser's
 *               storage could still open it. Relies on the phone's own lock.
 *  - pin:       sealed with Argon2id(PIN, salt), on top of the device key.
 *               Screen-lock grade: a 4-digit PIN can be brute-forced from a
 *               copy of the storage. Chosen knowingly.
 *  - biometric: sealed with HKDF(passkey PRF output, salt). One platform
 *               passkey per device unlocks every biometric identity with a
 *               single prompt. No PRF, no biometric lock.
 *  - master:    nothing stored. Type the master password every time.
 *
 * In the native apps (src/lib/native.ts) the same four locks are kept in the
 * platform key store instead, shared with the autofill extension; IndexedDB
 * then only records `{ kind, native: true }`.
 */
import { gcm } from '@noble/ciphers/aes.js'
import { fromB64, fromUtf8, randomBytes, toB64, utf8 } from '@core/bytes'
import { localKey } from '@core/derive'
import { idbGet, idbSet, requestPersistence } from './idb'
import { derivePinKey } from './kdf'
import type { NativeLock } from './native'
import { isNative, loadSecret, NativeLockError, nativeCapabilities, removeSecret, storeSecret } from './native'

export type LockKind = 'none' | 'pin' | 'biometric' | 'master'

export const LOCK_LABEL: Record<LockKind, string> = {
  none: 'No lock',
  pin: 'PIN',
  biometric: 'Biometrics',
  master: 'Master password',
}

/** What a lock protects (the design's local blob: master and I). */
export interface CachePlaintext {
  I: Uint8Array
  /** Legacy services need the raw master. */
  master: string
}

export type SealedCache =
  | { kind: 'none', iv: string, ciphertext: string }
  | { kind: 'pin', salt: string, iv: string, ciphertext: string }
  | { kind: 'biometric', hkdfSalt: string, iv: string, ciphertext: string }
  | { kind: NativeLock, native: true }

export class LockError extends Error {}

const AAD = (identityId: string) => utf8(`app-v1:identity-cache:${identityId}`)
const encode = (p: CachePlaintext) => utf8(JSON.stringify({ I: toB64(p.I), master: p.master }))
function decode(bytes: Uint8Array): CachePlaintext {
  const { I, master } = JSON.parse(fromUtf8(bytes)) as { I: string, master: string }
  return { I: fromB64(I), master }
}

/* ---- the device key (non-extractable) ---- */

let deviceKey: Promise<CryptoKey> | null = null
function getDeviceKey(): Promise<CryptoKey> {
  deviceKey ??= (async () => {
    const existing = await idbGet<CryptoKey>('device-key')
    if (existing) return existing
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    await idbSet('device-key', key)
    requestPersistence()
    return key
  })()
  return deviceKey
}

async function deviceSeal(identityId: string, plaintext: Uint8Array) {
  const iv = randomBytes(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: AAD(identityId) as BufferSource }, await getDeviceKey(), plaintext as BufferSource)
  return { iv: toB64(iv), ciphertext: toB64(new Uint8Array(ct)) }
}

async function deviceOpen(identityId: string, sealed: { iv: string, ciphertext: string }) {
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(sealed.iv) as BufferSource, additionalData: AAD(identityId) as BufferSource }, await getDeviceKey(), fromB64(sealed.ciphertext) as BufferSource)
    return new Uint8Array(pt)
  }
  catch {
    throw new LockError('This device can no longer open its saved copy.')
  }
}

/* ---- biometrics: one PRF passkey per device ---- */

interface DevicePasskey { credId: string, prfSalt: string }

/** Whether the biometric lock is offered: a PRF passkey on the web, enrolled biometrics in the apps. */
export const passkeysSupported = () => isNative
  ? nativeCapabilities()?.biometric === true
  // Extension pages have no web origin to bind a passkey to.
  : typeof window !== 'undefined' && 'PublicKeyCredential' in window && window.isSecureContext && location.protocol !== 'chrome-extension:'

/** Creates this device's platform passkey (with PRF) if it hasn't one. False if PRF is unsupported. */
async function ensurePasskey(): Promise<DevicePasskey | null> {
  const existing = await idbGet<DevicePasskey>('device-passkey')
  if (existing) return existing
  if (!passkeysSupported()) return null
  const credential = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Brulee', id: location.hostname },
      user: { id: randomBytes(16) as BufferSource, name: 'Brulee on this device', displayName: 'Brulee on this device' },
      challenge: randomBytes(32) as BufferSource,
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
      timeout: 60_000,
      extensions: { prf: {} },
    },
  }) as PublicKeyCredential | null
  if (!credential || credential.getClientExtensionResults().prf?.enabled !== true) return null
  const passkey = { credId: toB64(new Uint8Array(credential.rawId)), prfSalt: toB64(randomBytes(32)) }
  await idbSet('device-passkey', passkey)
  return passkey
}

/** One biometric prompt; the output is cached for the duration of one unlock batch. */
let prfInFlight: Promise<Uint8Array> | null = null
function prfOutput(passkey: DevicePasskey): Promise<Uint8Array> {
  prfInFlight ??= (async () => {
    try {
      const assertion = await navigator.credentials.get({
        publicKey: {
          challenge: randomBytes(32) as BufferSource,
          allowCredentials: [{ type: 'public-key', id: fromB64(passkey.credId) as BufferSource }],
          userVerification: 'required',
          timeout: 60_000,
          extensions: { prf: { eval: { first: fromB64(passkey.prfSalt) as BufferSource } } },
        },
      }) as PublicKeyCredential | null
      const first = assertion?.getClientExtensionResults().prf?.results?.first
      if (!first) throw new LockError('This passkey didn’t return a PRF value.')
      return new Uint8Array(first as ArrayBuffer)
    }
    finally {
      // Let callers in the same tick share it, then forget it.
      setTimeout(() => (prfInFlight = null), 0)
    }
  })()
  return prfInFlight
}

/* ---- seal / open ---- */

export type LockInput = { kind: 'none' } | { kind: 'pin', pin: string } | { kind: 'biometric' } | { kind: 'master' }

/** Seals the secrets for a lock. Returns null for the master lock (nothing stored). */
export async function seal(identityId: string, lock: LockInput, plaintext: CachePlaintext): Promise<SealedCache | null> {
  if (isNative) {
    if (lock.kind === 'master') {
      await removeSecret(identityId)
      return null
    }
    try {
      await storeSecret(identityId, lock.kind, plaintext, lock.kind === 'pin' ? lock.pin : undefined)
    }
    catch (error) {
      throw new LockError(error instanceof NativeLockError ? error.message : 'Couldn’t save the lock on this device.')
    }
    return { kind: lock.kind, native: true }
  }
  const bytes = encode(plaintext)
  switch (lock.kind) {
    case 'master':
      return null
    case 'none':
      return { kind: 'none', ...(await deviceSeal(identityId, bytes)) }
    case 'pin': {
      const salt = randomBytes(16)
      const key = await derivePinKey(lock.pin, salt)
      const inner = await deviceSeal(identityId, bytes)
      const iv = randomBytes(12)
      const ciphertext = gcm(key, iv, AAD(identityId)).encrypt(utf8(JSON.stringify(inner)))
      key.fill(0)
      return { kind: 'pin', salt: toB64(salt), iv: toB64(iv), ciphertext: toB64(ciphertext) }
    }
    case 'biometric': {
      const passkey = await ensurePasskey()
      if (!passkey) throw new LockError('This device’s passkeys don’t support the PRF extension, so biometric lock isn’t available.')
      const hkdfSalt = randomBytes(32)
      const key = localKey(await prfOutput(passkey), hkdfSalt)
      const iv = randomBytes(12)
      const ciphertext = gcm(key, iv, AAD(identityId)).encrypt(bytes)
      key.fill(0)
      return { kind: 'biometric', hkdfSalt: toB64(hkdfSalt), iv: toB64(iv), ciphertext: toB64(ciphertext) }
    }
  }
}

/** Opens a sealed cache. Throws LockError on a wrong PIN or a lost passkey. */
export async function open(identityId: string, sealed: SealedCache, pin?: string): Promise<CachePlaintext> {
  if ('native' in sealed) {
    if (!isNative) throw new LockError('This identity was locked in the Brulee app. Use the master password here.')
    if (sealed.kind === 'pin' && !pin) throw new LockError('Enter the PIN.')
    try {
      return await loadSecret(identityId, sealed.kind, pin)
    }
    catch (error) {
      throw new LockError(error instanceof NativeLockError ? error.message : 'Unlock failed.')
    }
  }
  switch (sealed.kind) {
    case 'none':
      return decode(await deviceOpen(identityId, sealed))
    case 'pin': {
      if (!pin) throw new LockError('Enter the PIN.')
      const key = await derivePinKey(pin, fromB64(sealed.salt))
      let inner: { iv: string, ciphertext: string }
      try {
        inner = JSON.parse(fromUtf8(gcm(key, fromB64(sealed.iv), AAD(identityId)).decrypt(fromB64(sealed.ciphertext))))
      }
      catch {
        throw new LockError('Wrong PIN.')
      }
      finally {
        key.fill(0)
      }
      return decode(await deviceOpen(identityId, inner))
    }
    case 'biometric': {
      const passkey = await idbGet<DevicePasskey>('device-passkey')
      if (!passkey) throw new LockError('This device’s passkey is gone. Unlock with the master password.')
      const key = localKey(await prfOutput(passkey), fromB64(sealed.hkdfSalt))
      try {
        return decode(gcm(key, fromB64(sealed.iv), AAD(identityId)).decrypt(fromB64(sealed.ciphertext)))
      }
      catch {
        throw new LockError('Biometric unlock no longer works here. Unlock with the master password.')
      }
      finally {
        key.fill(0)
      }
    }
  }
}
