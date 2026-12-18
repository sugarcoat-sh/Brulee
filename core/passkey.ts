/**
 * Derived passkeys. Like passwords, a Brulee passkey's private key is never
 * stored: it is derived from the identity's I whenever a site asks for it.
 *
 *   nonce         16 random bytes, chosen when the passkey is created
 *   credentialId  0x01 ‖ nonce ‖ tag   (33 bytes)
 *                 tag = HMAC(I, "app-v1:passkey-id:<user>:<rpId>:" ‖ nonce)[0..16]
 *   privateKey    P-256 scalar from HKDF(I, "app-v1:passkey-key:<user>:<rpId>:<b64url nonce>")
 *
 * The site stores the credential ID, so the authenticator can always rebuild
 * the key from it; the tag proves the ID is ours, for this identity and this
 * site (an ID minted for one site never signs for another). The record keeps
 * a list of passkeys only so "sign in without a username" can offer them.
 *
 * ES256 (P-256) only: every WebAuthn relying party supports it.
 * ⚠ UNFROZEN, like core/derive.ts.
 */
import { p256 } from '@noble/curves/nist.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, equalBytes, fromHex, randomBytes, toB64url, utf8 } from './bytes.ts'
import { normUsername } from './derive.ts'

/** Brulee's authenticator model id (AAGUID), sent with "none" attestation. */
export const PASSKEY_AAGUID = fromHex('6a2b0c4e9d1f4f7a8c3e5b7d9f1a2c4e')
const ID_VERSION = 0x01
const NONCE_BYTES = 16
const TAG_BYTES = 16

export const normRpId = (rpId: string) => rpId.trim().toLowerCase()

export const newPasskeyNonce = () => randomBytes(NONCE_BYTES)

function tagFor(I: Uint8Array, username: string, rpId: string, nonce: Uint8Array) {
  const label = utf8(`app-v1:passkey-id:${normUsername(username)}:${normRpId(rpId)}:`)
  return hmac(sha256, I, concatBytes(label, nonce)).subarray(0, TAG_BYTES)
}

export function credentialIdFor(I: Uint8Array, username: string, rpId: string, nonce: Uint8Array) {
  return concatBytes(new Uint8Array([ID_VERSION]), nonce, tagFor(I, username, rpId, nonce))
}

/** The nonce inside a Brulee credential ID, or null if it isn't one. */
export function nonceOf(credentialId: Uint8Array) {
  if (credentialId.length !== 1 + NONCE_BYTES + TAG_BYTES || credentialId[0] !== ID_VERSION) return null
  return credentialId.slice(1, 1 + NONCE_BYTES)
}

/** True if this identity minted this credential ID for this site. */
export function ownsCredential(I: Uint8Array, username: string, rpId: string, credentialId: Uint8Array) {
  const nonce = nonceOf(credentialId)
  return !!nonce && equalBytes(credentialId.subarray(1 + NONCE_BYTES), tagFor(I, username, rpId, nonce))
}

/** HKDF output reduced to a P-256 scalar in [1, n-1] (FIPS 186-5 A.2.1 style, 48 bytes). */
export function passkeyPrivateKey(I: Uint8Array, username: string, rpId: string, nonce: Uint8Array) {
  const info = utf8(`app-v1:passkey-key:${normUsername(username)}:${normRpId(rpId)}:${toB64url(nonce)}`)
  const okm = hkdf(sha256, I, new Uint8Array(0), info, 48)
  const n = p256.Point.Fn.ORDER
  let x = 0n
  for (const b of okm) x = (x << 8n) | BigInt(b)
  const d = (x % (n - 1n)) + 1n
  return fromHex(d.toString(16).padStart(64, '0'))
}

export interface DerivedPasskey {
  credentialId: Uint8Array
  privateKey: Uint8Array
  /** Uncompressed SEC1 point (65 bytes). */
  publicKey: Uint8Array
}

export function derivePasskey(I: Uint8Array, username: string, rpId: string, nonce: Uint8Array): DerivedPasskey {
  const privateKey = passkeyPrivateKey(I, username, rpId, nonce)
  return { credentialId: credentialIdFor(I, username, rpId, nonce), privateKey, publicKey: p256.getPublicKey(privateKey, false) }
}

/* ---- WebAuthn structures ---- */

/** Minimal deterministic CBOR: unsigned/negative ints, byte and text strings, maps. */
type Cbor = number | string | Uint8Array | Map<Cbor, Cbor>

function cborHead(major: number, value: number) {
  if (value < 24) return new Uint8Array([(major << 5) | value])
  if (value < 0x100) return new Uint8Array([(major << 5) | 24, value])
  if (value < 0x10000) return new Uint8Array([(major << 5) | 25, value >> 8, value & 0xff])
  return new Uint8Array([(major << 5) | 26, value >>> 24, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff])
}

export function cbor(value: Cbor): Uint8Array {
  if (typeof value === 'number') return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value)
  if (typeof value === 'string') {
    const bytes = utf8(value)
    return concatBytes(cborHead(3, bytes.length), bytes)
  }
  if (value instanceof Uint8Array) return concatBytes(cborHead(2, value.length), value)
  const parts: Uint8Array[] = [cborHead(5, value.size)]
  for (const [k, v] of value) parts.push(cbor(k), cbor(v))
  return concatBytes(...parts)
}

/** COSE_Key for an ES256 public key. */
export function coseKey(publicKey: Uint8Array) {
  return cbor(new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, publicKey.slice(1, 33)], [-3, publicKey.slice(33, 65)]]))
}

/** UP | UV | BE | BS (a synced, user-verified credential), plus AT when attesting. */
export const FLAGS = { UP: 0x01, UV: 0x04, BE: 0x08, BS: 0x10, AT: 0x40 }
const ASSERT_FLAGS = FLAGS.UP | FLAGS.UV | FLAGS.BE | FLAGS.BS

export function authenticatorData(rpId: string, attested?: { credentialId: Uint8Array, publicKey: Uint8Array }) {
  const rpIdHash = sha256(utf8(normRpId(rpId)))
  const counter = new Uint8Array(4) // Always 0: synced passkeys don't count.
  if (!attested) return concatBytes(rpIdHash, new Uint8Array([ASSERT_FLAGS]), counter)
  const length = new Uint8Array([attested.credentialId.length >> 8, attested.credentialId.length & 0xff])
  return concatBytes(rpIdHash, new Uint8Array([ASSERT_FLAGS | FLAGS.AT]), counter,
    PASSKEY_AAGUID, length, attested.credentialId, coseKey(attested.publicKey))
}

/** "none" attestation. */
export const attestationObject = (authData: Uint8Array) =>
  cbor(new Map<Cbor, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))

/** ECDSA-SHA256 over authenticatorData ‖ SHA-256(clientDataJSON), DER encoded. */
export const signAssertion = (privateKey: Uint8Array, authData: Uint8Array, clientDataHash: Uint8Array) =>
  p256.sign(concatBytes(authData, clientDataHash), privateKey, { prehash: true, format: 'der' })

/** clientDataJSON as browsers serialise it (key order matters to some parsers). */
export function clientDataJSON(type: 'webauthn.create' | 'webauthn.get', challenge: Uint8Array, origin: string, crossOrigin = false) {
  return utf8(JSON.stringify({ type, challenge: toB64url(challenge), origin, crossOrigin }))
}

/**
 * Whether a page on `host` may use `rpId`: the same host or a parent domain
 * of it. Without a public-suffix list a bare TLD is refused; "localhost" is
 * allowed for development.
 */
export function rpIdAllowed(rpId: string, host: string) {
  const rp = normRpId(rpId)
  const h = host.toLowerCase()
  if (!rp || (!rp.includes('.') && rp !== 'localhost')) return false
  return h === rp || h.endsWith(`.${rp}`)
}

/** SPKI DER of a P-256 public key (what getPublicKey() returns in browsers). */
export function spki(publicKey: Uint8Array) {
  const prefix = fromHex('3059301306072a8648ce3d020106082a8648ce3d030107034200')
  return concatBytes(prefix, publicKey)
}
