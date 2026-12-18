/**
 * Runs in the page's own world (it has to: that's where the page calls
 * navigator.credentials). It forwards WebAuthn create/get to the content
 * script and turns the answer into a PublicKeyCredential, or hands the call
 * back to the browser when Brulee isn't used. No secrets ever come here:
 * only the finished, signed response, which the page receives anyway.
 *
 * Conditional requests (passkeys offered in the username field's autofill
 * menu) go straight to the browser.
 */
import type { CreateRequest, CredentialResult, GetRequest, PageRequest, PageResponse } from './protocol'
import { PAGE_TAG } from './protocol'

const container = navigator.credentials
const nativeCreate = container?.create?.bind(container)
const nativeGet = container?.get?.bind(container)

const b64url = (data: BufferSource) => {
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const buffer = (text: string) => {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '='))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out.buffer
}

function serializeCreate(o: PublicKeyCredentialCreationOptions): CreateRequest {
  return {
    rp: { ...(o.rp.id ? { id: o.rp.id } : {}), name: o.rp.name },
    user: { id: b64url(o.user.id), name: o.user.name, displayName: o.user.displayName },
    challenge: b64url(o.challenge),
    pubKeyCredParams: o.pubKeyCredParams.map(p => ({ type: p.type, alg: p.alg })),
    excludeCredentials: (o.excludeCredentials ?? []).map(c => ({ id: b64url(c.id) })),
    authenticatorSelection: o.authenticatorSelection ? { ...o.authenticatorSelection } : undefined,
    attestation: o.attestation,
  }
}

function serializeGet(o: PublicKeyCredentialRequestOptions): GetRequest {
  return {
    challenge: b64url(o.challenge),
    ...(o.rpId ? { rpId: o.rpId } : {}),
    allowCredentials: (o.allowCredentials ?? []).map(c => ({ id: b64url(c.id) })),
    userVerification: o.userVerification,
  }
}

/** A PublicKeyCredential-shaped object that passes instanceof checks and serialises like the real one. */
function credentialFrom(result: CredentialResult, kind: 'create' | 'get'): PublicKeyCredential {
  const define = (target: object, values: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(values)) Object.defineProperty(target, key, { value, enumerable: true })
  }
  const response = Object.create(kind === 'create' ? AuthenticatorAttestationResponse.prototype : AuthenticatorAssertionResponse.prototype) as object
  if (kind === 'create') {
    define(response, {
      clientDataJSON: buffer(result.clientDataJSON),
      attestationObject: buffer(result.attestationObject!),
      getTransports: () => ['internal', 'hybrid'],
      getAuthenticatorData: () => buffer(result.authenticatorData),
      getPublicKey: () => buffer(result.publicKey!),
      getPublicKeyAlgorithm: () => -7,
    })
  }
  else {
    define(response, {
      clientDataJSON: buffer(result.clientDataJSON),
      authenticatorData: buffer(result.authenticatorData),
      signature: buffer(result.signature!),
      userHandle: result.userHandle ? buffer(result.userHandle) : null,
    })
  }
  const json = () => ({
    id: result.id,
    rawId: result.id,
    type: 'public-key',
    authenticatorAttachment: 'platform',
    clientExtensionResults: {},
    response: kind === 'create'
      ? { clientDataJSON: result.clientDataJSON, attestationObject: result.attestationObject, authenticatorData: result.authenticatorData, transports: ['internal', 'hybrid'], publicKey: result.publicKey, publicKeyAlgorithm: -7 }
      : { clientDataJSON: result.clientDataJSON, authenticatorData: result.authenticatorData, signature: result.signature, userHandle: result.userHandle ?? undefined },
  })
  const credential = Object.create(PublicKeyCredential.prototype) as object
  define(credential, {
    id: result.id,
    rawId: buffer(result.id),
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response,
    getClientExtensionResults: () => ({}),
    toJSON: json,
  })
  return credential as PublicKeyCredential
}

let counter = 0
function ask(kind: 'create' | 'get', request: CreateRequest | GetRequest, signal?: AbortSignal | null) {
  const id = `${Date.now()}-${++counter}`
  return new Promise<PageResponse>((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as PageResponse | undefined
      if (event.source !== window || data?.tag !== PAGE_TAG || data.dir !== 'response' || data.id !== id) return
      window.removeEventListener('message', onMessage)
      resolve(data)
    }
    window.addEventListener('message', onMessage)
    signal?.addEventListener('abort', () => {
      window.removeEventListener('message', onMessage)
      window.postMessage({ tag: PAGE_TAG, dir: 'abort', id } satisfies PageRequest, location.origin)
      reject(signal.reason instanceof Error ? signal.reason : new DOMException('The operation was aborted.', 'AbortError'))
    }, { once: true })
    window.postMessage({ tag: PAGE_TAG, dir: 'request', id, kind, request } as PageRequest, location.origin)
  })
}

async function handle(kind: 'create' | 'get', options: CredentialCreationOptions | CredentialRequestOptions | undefined, fallback: () => Promise<Credential | null>) {
  if (options?.signal?.aborted) throw options.signal.reason instanceof Error ? options.signal.reason : new DOMException('The operation was aborted.', 'AbortError')
  let request: CreateRequest | GetRequest
  try {
    request = kind === 'create'
      ? serializeCreate((options as CredentialCreationOptions).publicKey!)
      : serializeGet((options as CredentialRequestOptions).publicKey!)
  }
  catch {
    return fallback() // Malformed: the browser gives the right error.
  }
  const answer = await ask(kind, request, options?.signal)
  if (answer.action === 'fallback') return fallback()
  if (answer.action === 'error') throw new DOMException(answer.error.message, answer.error.name)
  return credentialFrom(answer.credential, kind)
}

if (container && nativeCreate && nativeGet && window.top === window && window.isSecureContext) {
  Object.defineProperty(container, 'create', {
    configurable: true,
    writable: true,
    value: function create(options?: CredentialCreationOptions) {
      if (!options?.publicKey) return nativeCreate(options)
      return handle('create', options, () => nativeCreate(options))
    },
  })
  Object.defineProperty(container, 'get', {
    configurable: true,
    writable: true,
    value: function get(options?: CredentialRequestOptions) {
      if (!options?.publicKey || options.mediation === 'conditional') return nativeGet(options)
      return handle('get', options, () => nativeGet(options))
    },
  })
}
