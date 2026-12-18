/**
 * App-side helpers around core/derive.ts: per-service password rules, real
 * RFC 6238 TOTP, and small random helpers. The derivations themselves live in
 * core/ so every platform runs the same code against the same test vectors.
 */
import { hmac } from '@noble/hashes/hmac.js'
import { sha1 } from '@noble/hashes/legacy.js'
import { sha256, sha512 } from '@noble/hashes/sha2.js'
import type { PasswordRule } from '@core/derive'
import { entropyBits as ruleEntropy, servicePassword } from '@core/derive'
import type { OtpMethod, Service, ServiceAdvanced } from './types'

/** The name a service's password is derived from. */
export function derivationName(service: Pick<Service, 'domain' | 'advanced'>) {
  return service.advanced.derivationDomain.trim() || service.domain
}

export const ruleOf = (advanced: ServiceAdvanced): PasswordRule =>
  ({ preset: advanced.preset, length: advanced.length, counter: advanced.counter })

/** v1 service password (fast: HMAC + HKDF over I). */
export const v1Password = (I: Uint8Array, service: Pick<Service, 'domain' | 'advanced'>) =>
  servicePassword(I, derivationName(service), ruleOf(service.advanced))

/** Entropy of the generated password, for the strength chip. */
export function entropyBits(advanced: ServiceAdvanced) {
  return advanced.legacy ? 64 : ruleEntropy(ruleOf(advanced))
}

/* ---- TOTP (RFC 6238) ---- */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function fromBase32(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[\s=-]/g, '')
  const out: number[] = []
  let bits = 0
  let value = 0
  for (const char of clean) {
    const index = BASE32.indexOf(char)
    if (index === -1) throw new Error('Invalid base32')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

const HASHES = { SHA1: sha1, SHA256: sha256, SHA512: sha512 }

export function totp(secret: string, method: Pick<OtpMethod, 'digits' | 'period' | 'algorithm'>, now: number): string {
  let counter = Math.floor(now / 1000 / method.period)
  const message = new Uint8Array(8)
  for (let i = 7; i >= 0; i--) {
    message[i] = counter & 0xff
    counter = Math.floor(counter / 256)
  }
  const mac = hmac(HASHES[method.algorithm], fromBase32(secret), message)
  const offset = mac[mac.length - 1]! & 0x0f
  const binary = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!
  return String(binary % 10 ** method.digits).padStart(method.digits, '0')
}

export function otpRemaining(method: Pick<OtpMethod, 'period'>, now: number) {
  const periodMs = method.period * 1000
  return (periodMs - (now % periodMs)) / periodMs
}

/* ---- random helpers ---- */

export function randomId(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`
}

export function randomBase32(length = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, b => BASE32[b % 32]).join('')
}
