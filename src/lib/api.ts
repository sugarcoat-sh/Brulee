/**
 * HTTP client for a Brulee sync server (protocol 2, see server/http.ts).
 * Every call is signed with the identity's Ed25519 key; the server never sees
 * a username, a password-derived token or anything but ciphertext.
 */
import { utf8 } from '@core/bytes'
import type { IdentityKeypair } from '@core/derive'
import { signRequest } from '@core/request'

/** Compose supplies the API origin. Local development uses Vite’s proxy. */
export const DEFAULT_SERVER = (import.meta.env.VITE_BASE_API_URL as string | undefined) ?? location.origin
export const PROTOCOL = 2

/** The server answered with an error status. */
export class ApiError extends Error {
  readonly status: number
  readonly body: Record<string, unknown>
  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.body = body
  }
}

/** The server couldn't be reached at all (offline, DNS, CORS, TLS…). */
export class NetworkError extends Error {}

export interface ServerInfo { name: string, version: string, protocol: number, time: number }
export interface RemoteRecord { revision: number, ciphertext: string | null }

export const normalizeServer = (url: string) => url.trim().replace(/\/+$/, '')
export const serverLabel = (url: string) => (normalizeServer(url) === normalizeServer(DEFAULT_SERVER) ? 'This server' : url.replace(/^https?:\/\//, ''))

/** Why a server URL can't be used, or null. */
export function serverProblem(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(normalizeServer(url))
  }
  catch {
    return 'That doesn’t look like a valid URL.'
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) || parsed.hostname.endsWith('.local')
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local))
    return 'Servers must use HTTPS (http is only allowed for localhost).'
  return null
}

/** Server clock minus ours, per server, so signatures land inside its window. */
const clockOffset = new Map<string, number>()

function learnClock(server: string, response: Response) {
  const time = Number(response.headers.get('x-hashpass-time'))
  if (time) clockOffset.set(server, time - Date.now())
}

async function send(url: string, init: RequestInit) {
  try {
    return await fetch(url, { ...init, cache: 'no-store' })
  }
  catch {
    throw new NetworkError('Can’t reach the server.')
  }
}

async function parse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T
  const body = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) throw new ApiError(response.status, typeof body.error === 'string' ? body.error : `Server error (${response.status})`, body)
  return body as T
}

async function signed<T>(server: string, keys: IdentityKeypair, method: string, path: string, body?: unknown): Promise<T> {
  const base = normalizeServer(server)
  const url = new URL(base + path)
  const bytes = body === undefined ? new Uint8Array(0) : utf8(JSON.stringify(body))
  for (let attempt = 0; ; attempt++) {
    const headers = signRequest(keys, { method, host: url.host, path: url.pathname + url.search, body: bytes }, Date.now() + (clockOffset.get(base) ?? 0))
    if (body !== undefined) headers['content-type'] = 'application/json'
    const response = await send(url.href, { method, headers, body: body === undefined ? undefined : bytes as BodyInit })
    learnClock(base, response)
    // Our clock was off: we've now learnt the server's, so sign again once.
    if (response.status === 401 && attempt === 0) {
      const reason = await response.clone().json().then((b: { reason?: string }) => b.reason).catch(() => undefined)
      if (reason === 'clock') continue
    }
    return parse<T>(response)
  }
}

export const api = {
  async info(server: string) {
    const response = await send(`${normalizeServer(server)}/v1/info`, { method: 'GET' })
    learnClock(normalizeServer(server), response)
    return parse<ServerInfo>(response)
  },
  getRecord: (server: string, keys: IdentityKeypair) => signed<RemoteRecord>(server, keys, 'GET', '/v1/record'),
  /** Throws ApiError 409 with the server's { revision, ciphertext } on a conflict. */
  putRecord: (server: string, keys: IdentityKeypair, baseRevision: number, ciphertext: string) =>
    signed<{ revision: number }>(server, keys, 'PUT', '/v1/record', { baseRevision, ciphertext }),
  deleteIdentity: (server: string, keys: IdentityKeypair) => signed<void>(server, keys, 'DELETE', '/v1/identity'),
}

export interface ConnectionTestResult { ok: boolean, latencyMs?: number, version?: string, message: string }

export async function testConnection(url: string): Promise<ConnectionTestResult> {
  const problem = serverProblem(url)
  if (problem) return { ok: false, message: problem }
  const started = performance.now()
  try {
    const info = await api.info(url)
    if (info.protocol !== PROTOCOL) return { ok: false, message: `Incompatible server (protocol ${info.protocol}).` }
    return { ok: true, latencyMs: Math.round(performance.now() - started), version: info.version, message: `${info.name} is reachable.` }
  }
  catch (error) {
    return { ok: false, message: error instanceof NetworkError ? 'Can’t reach that server.' : 'That isn’t a Brulee server.' }
  }
}
