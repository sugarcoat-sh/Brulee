/**
 * The slow derivations, each in its own short-lived worker so a superseded
 * job (the master password changed while typing) can simply be terminated.
 */
import type { KdfRequest } from './kdf.worker'

export interface Job<T> {
  promise: Promise<T>
  cancel: () => void
}

function start<T>(request: KdfRequest): Job<T> {
  const worker = new Worker(new URL('./kdf.worker.ts', import.meta.url), { type: 'module' })
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<T>((resolve, rej) => {
    reject = rej
    worker.onmessage = (event: MessageEvent<{ ok: boolean, value?: T, error?: string }>) => {
      worker.terminate()
      if (event.data.ok) resolve(event.data.value as T)
      else rej(new Error(event.data.error))
    }
    worker.onerror = (event) => {
      worker.terminate()
      rej(new Error(event.message || 'Key derivation failed'))
    }
    worker.postMessage(request)
  })
  return {
    promise,
    cancel: () => {
      worker.terminate()
      reject(new Error('cancelled'))
    },
  }
}

/** I = Argon2id(master). ~1–2 s on a slow phone. */
export const deriveIJob = (master: string) => start<Uint8Array>({ kind: 'I', master })
export const deriveI = (master: string) => deriveIJob(master).promise

/** Legacy v0 password (65,536 SHA-256 rounds). */
export const deriveLegacy = (master: string, service: string) => start<string>({ kind: 'legacy', master, service }).promise

/** Key for a PIN lock: Argon2id(PIN, per-identity random salt). */
export const derivePinKey = (pin: string, salt: Uint8Array) => start<Uint8Array>({ kind: 'pin', pin, salt }).promise
