/**
 * Derived passkeys against an independent WebAuthn verifier
 * (@simplewebauthn/server): registration, then authentication, with the
 * credential ID alone (no stored key). Also checks the derivation vectors.
 *
 *   node scripts/test-passkeys.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { fromB64url, fromHex, toB64url, toHex } from '../core/bytes.ts'
import { deriveI } from '../core/derive.ts'
import { attestationObject, authenticatorData, clientDataJSON, derivePasskey, nonceOf, ownsCredential, rpIdAllowed, signAssertion } from '../core/passkey.ts'
import { sha256 } from '@noble/hashes/sha2.js'

const vectors = JSON.parse(readFileSync(new URL('../core/vectors.json', import.meta.url), 'utf8'))
const v = vectors.v1[0]
const I = fromHex(v.I)
const username = v.username as string
const rpId = 'example.com'
const origin = 'https://login.example.com'

let passed = 0
const ok = (name: string) => {
  passed++
  console.log(`✓ ${name}`)
}

// Vectors (other platforms check the same values).
for (const p of vectors.passkeys as { username: string, rpId: string, nonce: string, credentialId: string, publicKey: string }[]) {
  const d = derivePasskey(fromHex(vectors.v1.find((x: { username: string }) => x.username === p.username).I), p.username, p.rpId, fromHex(p.nonce))
  assert.equal(toHex(d.credentialId), p.credentialId)
  assert.equal(toHex(d.publicKey), p.publicKey)
}
ok('passkey vectors')

// Registration.
const regOptions = await generateRegistrationOptions({ rpName: 'Example', rpID: rpId, userName: 'alice', attestationType: 'none' })
const nonce = crypto.getRandomValues(new Uint8Array(16))
const key = derivePasskey(I, username, rpId, nonce)
const createData = clientDataJSON('webauthn.create', fromB64url(regOptions.challenge), origin)
const authData = authenticatorData(rpId, key)
const registration = await verifyRegistrationResponse({
  response: {
    id: toB64url(key.credentialId),
    rawId: toB64url(key.credentialId),
    type: 'public-key',
    clientExtensionResults: {},
    response: { clientDataJSON: toB64url(createData), attestationObject: toB64url(attestationObject(authData)), transports: ['internal', 'hybrid'] },
  },
  expectedChallenge: regOptions.challenge,
  expectedOrigin: origin,
  expectedRPID: rpId,
  requireUserVerification: true,
})
assert.ok(registration.verified)
assert.equal(registration.registrationInfo!.credentialDeviceType, 'multiDevice')
assert.equal(registration.registrationInfo!.credentialBackedUp, true)
ok('registration verifies (none attestation, ES256, backed up)')

// Authentication: rebuild the key from the credential ID only.
const credential = registration.registrationInfo!.credential
const fromId = fromB64url(credential.id)
assert.ok(ownsCredential(I, username, rpId, fromId))
const again = derivePasskey(I, username, rpId, nonceOf(fromId)!)
const authOptions = await generateAuthenticationOptions({ rpID: rpId, allowCredentials: [{ id: credential.id }], userVerification: 'required' })
const getData = clientDataJSON('webauthn.get', fromB64url(authOptions.challenge), origin)
const assertData = authenticatorData(rpId)
const signature = signAssertion(again.privateKey, assertData, sha256(getData))
const authentication = await verifyAuthenticationResponse({
  response: {
    id: credential.id,
    rawId: credential.id,
    type: 'public-key',
    clientExtensionResults: {},
    response: { clientDataJSON: toB64url(getData), authenticatorData: toB64url(assertData), signature: toB64url(signature), userHandle: toB64url(new Uint8Array([1, 2, 3])) },
  },
  expectedChallenge: authOptions.challenge,
  expectedOrigin: origin,
  expectedRPID: rpId,
  credential,
  requireUserVerification: true,
})
assert.ok(authentication.verified)
ok('authentication verifies with a key rebuilt from the credential ID')

// Isolation.
assert.ok(!ownsCredential(I, username, 'evil.example', fromId), 'other site')
assert.ok(!ownsCredential(I, 'bob', rpId, fromId), 'other identity')
const tampered = fromId.slice()
tampered[5] = tampered[5]! ^ 1
assert.ok(!ownsCredential(I, username, rpId, tampered), 'tampered id')
const I2 = await deriveI('another master')
assert.ok(!ownsCredential(I2, username, rpId, fromId), 'other master')
ok('credential IDs are bound to identity, site and master')

assert.ok(rpIdAllowed('example.com', 'login.example.com'))
assert.ok(rpIdAllowed('example.com', 'example.com'))
assert.ok(!rpIdAllowed('example.com', 'example.com.evil.io'))
assert.ok(!rpIdAllowed('com', 'example.com'))
assert.ok(!rpIdAllowed('login.example.com', 'example.com'))
ok('rpId / origin checks')

console.log(`\nAll ${passed} passkey checks passed.`)
