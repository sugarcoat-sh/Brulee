/**
 * Derivation test vectors (design rule 8: every platform passes the same set).
 *
 *   npm run test:vectors            verify core/vectors.json
 *   npm run test:vectors -- --update   regenerate it (only when v1 changes on purpose)
 *
 * Legacy outputs are also checked against a verbatim port of hashpass.online's
 * code running on js-sha256, the library it used.
 */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { sha256 as jsSha256 } from 'js-sha256'
import { fromHex, toHex } from '../core/bytes.ts'
import type { PasswordRule } from '../core/derive.ts'
import { deriveI, fingerprint, identityKeypair, keyCheck, legacyPassword, remoteKey, secretKey, servicePassword } from '../core/derive.ts'
import { derivePasskey } from '../core/passkey.ts'
import { requestMessage, signRequest, verifyRequest } from '../core/request.ts'
import { ed25519 } from '@noble/curves/ed25519.js'

const FILE = new URL('../core/vectors.json', import.meta.url)
const FIXED_REQUEST = { method: 'PUT', host: 'sync.example.com', path: '/v1/record', body: new TextEncoder().encode('{}') }

/** hashpass.online src/pages/Index.vue, hex-every-round branch, unchanged. */
function referenceLegacy(secret: string, service: string) {
  let combined = secret + '-' + service.toLowerCase()
  for (let i = 0; i < 65536; i++) combined = jsSha256(combined)
  combined = combined.slice(0, 16)
  combined = 'z' + combined.slice(1, 16)
  combined = combined.slice(0, 4) + '7' + combined.slice(5, 16)
  combined = combined.slice(0, 9) + 'H' + combined.slice(10, 16)
  combined = combined.slice(0, 15) + '!'
  return combined
}

const MASTERS = ['correct horse battery staple', 'Summer2024!', 'pässwörd 🔑 ünïcode', '']
const SERVICES = ['google', 'GitHub', ' github.com ', 'accounts.google.com', 'ünïcode.example']
const RULES: PasswordRule[] = [
  { preset: 'base58', length: 20, counter: 1 },
  { preset: 'base58', length: 20, counter: 2 },
  { preset: 'base58', length: 32, counter: 1 },
  { preset: 'symbols', length: 16, counter: 1 },
  { preset: 'symbols', length: 24, counter: 3 },
  { preset: 'pin', length: 6, counter: 1 },
]

interface Vectors {
  legacy: { master: string, service: string, password: string }[]
  v1: {
    master: string
    username: string
    I: string
    publicKey: string
    remoteKey: string
    keyCheck: string
    fingerprint: { glyph: number, hue: number }[]
    secretKey: { scope: string, key: string }
    /** Ed25519 is deterministic, so a fixed request message pins the signing key too. */
    requestSignature: string
    passwords: { service: string, rule: PasswordRule, password: string }[]
  }[]
  /** Derived passkeys (core/passkey.ts): credential ID and public key per (identity, rpId, nonce). */
  passkeys: { username: string, rpId: string, nonce: string, credentialId: string, publicKey: string }[]
}

const PASSKEY_NONCES = ['000102030405060708090a0b0c0d0e0f', 'ffeeddccbbaa99887766554433221100']
const PASSKEY_RPS = ['example.com', ' Login.Example.COM ', 'ünïcode.example']

async function compute(): Promise<Vectors> {
  const legacy = MASTERS.flatMap(master => SERVICES.slice(0, 3).map(service => ({ master, service, password: legacyPassword(master, service) })))
  const v1: Vectors['v1'] = []
  for (const master of MASTERS.slice(0, 3)) {
    const I = await deriveI(master)
    v1.push({
      master,
      username: 'Alice ',
      I: toHex(I),
      publicKey: toHex(identityKeypair(I, 'Alice ').publicKey),
      remoteKey: toHex(remoteKey(I, 'Alice ')),
      keyCheck: keyCheck(I, 'Alice '),
      fingerprint: fingerprint(I),
      secretKey: { scope: 'svc_1/otp_1', key: toHex(secretKey(I, 'Alice ', 'svc_1/otp_1')) },
      requestSignature: toHex(ed25519.sign(requestMessage(FIXED_REQUEST, '1764000000000', 'AAAAAAAAAAAAAAAAAAAAAA'), identityKeypair(I, 'Alice ').secretKey)),
      passwords: SERVICES.flatMap(service => RULES.map(rule => ({ service, rule, password: servicePassword(I, service, rule) }))),
    })
  }
  const passkeys: Vectors['passkeys'] = []
  const I0 = await deriveI(MASTERS[0]!)
  for (const rpId of PASSKEY_RPS) {
    for (const nonce of PASSKEY_NONCES) {
      const d = derivePasskey(I0, 'Alice ', rpId, fromHex(nonce))
      passkeys.push({ username: 'Alice ', rpId, nonce, credentialId: toHex(d.credentialId), publicKey: toHex(d.publicKey) })
    }
  }
  return { legacy, v1, passkeys }
}

const started = performance.now()

// Legacy must match the original implementation exactly.
for (const master of MASTERS) {
  for (const service of SERVICES) assert.equal(legacyPassword(master, service), referenceLegacy(master, service), `legacy ${master} / ${service}`)
}
console.log('✓ legacy matches hashpass.online (js-sha256 reference)')

// Properties the design requires of v1.
const I = await deriveI('correct horse battery staple')
assert.equal(servicePassword(I, 'Google'), servicePassword(I, ' google '), 'norm(): case and whitespace')
assert.notEqual(servicePassword(I, 'google', { preset: 'base58', length: 20, counter: 1 }), servicePassword(I, 'google', { preset: 'base58', length: 20, counter: 2 }), 'counter rotates')
for (const rule of RULES) {
  const pw = servicePassword(I, 'example.com', rule)
  assert.equal(pw.length, rule.length)
}
// Identities: passwords ignore the username; everything else is scoped by it.
const alice = identityKeypair(I, 'alice')
assert.deepEqual(identityKeypair(I, '  ALICE ').publicKey, alice.publicKey, 'username normalised')
assert.notDeepEqual(identityKeypair(I, 'bob').publicKey, alice.publicKey, 'identity keys differ by username')
assert.notDeepEqual(remoteKey(I, 'bob'), remoteKey(I, 'alice'), 'record keys differ by username')

// Request signatures: valid, bound to every part, and time-limited.
const parts = { method: 'PUT', host: 'sync.example.com', path: '/v1/record', body: new TextEncoder().encode('{"a":1}') }
const signed = signRequest(alice, parts, 1_000_000)
assert.equal(verifyRequest(signed, parts, 1_000_000).ok, true, 'signature verifies')
for (const [name, tampered] of Object.entries({
  method: { ...parts, method: 'GET' },
  host: { ...parts, host: 'evil.example.com' },
  path: { ...parts, path: '/v1/identity' },
  body: { ...parts, body: new TextEncoder().encode('{"a":2}') },
})) assert.deepEqual(verifyRequest(signed, tampered, 1_000_000), { ok: false, reason: 'signature' }, `tampered ${name}`)
assert.deepEqual(verifyRequest(signed, parts, 1_000_000 + 5 * 60_000 + 1), { ok: false, reason: 'clock' }, 'expired')
console.log('✓ v1 properties (normalisation, rotation, lengths, identity scoping, request signing)')

const actual = await compute()
if (process.argv.includes('--update')) {
  writeFileSync(FILE, `${JSON.stringify(actual, null, 2)}\n`)
  console.log(`✓ wrote ${FILE.pathname}`)
}
else {
  const expected = JSON.parse(readFileSync(FILE, 'utf8')) as Vectors
  assert.deepEqual(actual, expected)
  console.log(`✓ ${actual.legacy.length} legacy and ${actual.v1.reduce((n, v) => n + v.passwords.length, 0)} v1 vectors match core/vectors.json`)
}
console.log(`  (${Math.round(performance.now() - started)} ms)`)
