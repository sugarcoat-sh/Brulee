/// <reference lib="webworker" />
/**
 * Runs the slow derivations off the UI thread (rule 7): Argon2id for I and for
 * PIN locks, and the 65,536-round legacy brulee chain.
 */
import { argon2id } from 'hash-wasm'
import { ARGON2, deriveI, legacyPassword } from '@core/derive'

export type KdfRequest =
  | { kind: 'I', master: string }
  | { kind: 'pin', pin: string, salt: Uint8Array }
  | { kind: 'legacy', master: string, service: string }

self.onmessage = async (event: MessageEvent<KdfRequest>) => {
  const request = event.data
  try {
    if (request.kind === 'I') {
      const I = await deriveI(request.master)
      self.postMessage({ ok: true, value: I }, { transfer: [I.buffer] })
    }
    else if (request.kind === 'pin') {
      // A PIN is low-entropy, so it gets the full Argon2 cost (local only, random salt).
      const key = await argon2id({
        password: new TextEncoder().encode(`app-v1:pin:${request.pin}`),
        salt: request.salt,
        memorySize: ARGON2.memoryKiB,
        iterations: ARGON2.iterations,
        parallelism: 1,
        hashLength: 32,
        outputType: 'binary',
      })
      self.postMessage({ ok: true, value: key }, { transfer: [key.buffer] })
    }
    else {
      self.postMessage({ ok: true, value: legacyPassword(request.master, request.service) })
    }
  }
  catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}
