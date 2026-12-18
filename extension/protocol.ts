/**
 * Messages between the extension's parts. Binary values are base64url.
 *
 *   page.ts (page's world) ──postMessage──▶ content.ts (isolated) ──runtime──▶ background.ts
 *
 * The page hook only forwards WebAuthn calls; the content script owns the UI
 * (in a closed shadow root) and the background owns every secret. The
 * background takes the origin from Chrome (sender.origin), never from a
 * message, so a page can only ever ask for its own site's passwords and
 * passkeys.
 */

/** PublicKeyCredentialCreationOptions, serialised. */
export interface CreateRequest {
  rp: { id?: string, name: string }
  user: { id: string, name: string, displayName: string }
  challenge: string
  pubKeyCredParams: { type: string, alg: number }[]
  excludeCredentials: { id: string }[]
  authenticatorSelection?: { authenticatorAttachment?: string, residentKey?: string, requireResidentKey?: boolean, userVerification?: string }
  attestation?: string
}

/** PublicKeyCredentialRequestOptions, serialised. */
export interface GetRequest {
  challenge: string
  rpId?: string
  allowCredentials: { id: string }[]
  userVerification?: string
}

/** What page.ts turns into a PublicKeyCredential. */
export interface CredentialResult {
  id: string
  clientDataJSON: string
  /** create */
  attestationObject?: string
  authenticatorData: string
  publicKey?: string
  /** get */
  signature?: string
  userHandle?: string | null
}

/** A DOMException to throw in the page. */
export interface ErrorResult { name: 'NotAllowedError' | 'InvalidStateError' | 'NotSupportedError' | 'SecurityError', message: string }

/** page.ts ⇄ content.ts (window.postMessage; tagged so other scripts' messages are ignored). */
export const PAGE_TAG = 'brulee-webauthn'
export type PageRequest =
  | { tag: typeof PAGE_TAG, dir: 'request', id: string, kind: 'create', request: CreateRequest }
  | { tag: typeof PAGE_TAG, dir: 'request', id: string, kind: 'get', request: GetRequest }
  | { tag: typeof PAGE_TAG, dir: 'abort', id: string }
export type PageResponse = { tag: typeof PAGE_TAG, dir: 'response', id: string } & (
  | { action: 'result', credential: CredentialResult }
  | { action: 'error', error: ErrorResult }
  /** Not for Brulee (or the user chose another device): use the browser's own WebAuthn. */
  | { action: 'fallback' }
)

/* ---- content.ts → background.ts ---- */

export interface IdentityChoice { id: string, name: string, hue: number, locked: boolean }

export interface FillEntry {
  identityId: string
  identityName: string
  hue: number
  serviceId: string
  serviceName: string
  username: string
  locked: boolean
}

export interface PasskeyChoice {
  identityId: string
  identityName: string
  hue: number
  credentialId: string
  username: string
  displayName?: string
  locked: boolean
}

export type BackgroundRequest =
  | { type: 'fill:list' }
  | { type: 'fill:get', identityId: string, serviceId: string, username: string }
  | { type: 'open-popup' }
  | { type: 'passkey:create-options', request: CreateRequest }
  | { type: 'passkey:get-options', request: GetRequest }
  | { type: 'passkey:create', identityId: string, request: CreateRequest }
  | { type: 'passkey:get', identityId: string, credentialId: string, request: GetRequest }

export type FillListResponse = { entries: FillEntry[] }
export type FillGetResponse = { ok: true, username: string, password: string } | { ok: false, reason: 'locked' | 'not-found' }
/** supported: false → hand the call back to the browser without asking. */
export type CreateOptionsResponse = { supported: false } | { supported: true, rpId: string, rpName: string, userName: string, identities: IdentityChoice[] }
export type GetOptionsResponse = { supported: false } | { supported: true, rpId: string, passkeys: PasskeyChoice[], lockedIdentities: IdentityChoice[] }
export type CredentialResponse = { ok: true, credential: CredentialResult } | { ok: false, error: ErrorResult }

/** background → content: an identity was unlocked or locked; refresh what's shown. */
export interface StateChanged { type: 'state-changed' }
