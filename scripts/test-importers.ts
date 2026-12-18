/**
 * 2FA importers against real export files from other apps (fetched by
 * scripts/fetch-import-fixtures.sh; encrypted ones use the password "test").
 *
 *   node --import ./scripts/app-resolver.mjs scripts/test-importers.ts
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { toB64 } from '../core/bytes.ts'
import type { ImportResult } from '../src/lib/importers.ts'
import { PasswordRequired, readExport, toBase32, WrongPassword } from '../src/lib/importers.ts'
import { domainFromIssuer, parseOtpauth } from '../src/lib/otpauth.ts'

const dir = new URL('../.cache/import-fixtures/', import.meta.url)
if (!existsSync(dir)) {
  console.error('Run scripts/fetch-import-fixtures.sh first.')
  process.exit(1)
}
const read = (name: string) => readFileSync(new URL(name, dir), 'utf8')
let passed = 0
const ok = (name: string, detail = '') => {
  passed++
  console.log(`✓ ${name}${detail ? ` — ${detail}` : ''}`)
}
const key = (r: ImportResult) => r.entries.map(e => `${e.issuer}|${e.account}|${e.secret}|${e.digits}|${e.period}|${e.algorithm}`).sort()

// The reference set: every TOTP entry the fixtures share, from plain otpauth links.
const plain = await readExport(read('plain.txt'))
assert.ok(plain.entries.length >= 3)
assert.ok(plain.skipped.length > 0, 'unsupported entries are reported, not dropped silently')
ok('otpauth list', `${plain.entries.length} imported, ${plain.skipped.length} skipped (${[...new Set(plain.skipped.map(s => s.reason))].join('; ')})`)
// Every secret any fixture may contain (old 2FAS files mark HOTP entries as TOTP).
const secrets = new Set(read('plain.txt').match(/secret=([A-Z2-7]+)/g)!.map(m => m.slice(7)))

async function check(name: string, file: string, expectSource: string, opts: { password?: string } = {}) {
  const result = await readExport(read(file), opts.password)
  assert.equal(result.source, expectSource, file)
  assert.ok(result.entries.length > 0, `${file}: no entries`)
  for (const e of result.entries) assert.ok(secrets.has(e.secret), `${file}: unexpected secret ${e.issuer}`)
  ok(name, `${result.entries.length} imported, ${result.skipped.length} skipped${result.passwordsIgnored ? `, ${result.passwordsIgnored} passwords ignored` : ''}`)
  return result
}

await check('Ente Auth', 'ente_auth.txt', 'otpauth links')
const aegisPlain = await check('Aegis (plain)', 'aegis_plain.json', 'Aegis')
await assert.rejects(readExport(read('aegis_encrypted.json')), PasswordRequired)
await assert.rejects(readExport(read('aegis_encrypted.json'), 'wrong'), WrongPassword)
const aegisEnc = await check('Aegis (encrypted)', 'aegis_encrypted.json', 'Aegis', { password: 'test' })
assert.deepEqual(key(aegisEnc), key(aegisPlain))
for (const v of ['', '_v3', '_v4']) {
  const plainFas = await check(`2FAS${v || ' v2'} (plain)`, `2fas_authenticator_plain${v}.2fas`, '2FAS')
  await assert.rejects(readExport(read(`2fas_authenticator_encrypted${v}.2fas`)), PasswordRequired)
  await assert.rejects(readExport(read(`2fas_authenticator_encrypted${v}.2fas`), 'nope'), WrongPassword)
  const enc = await check(`2FAS${v || ' v2'} (encrypted)`, `2fas_authenticator_encrypted${v}.2fas`, '2FAS', { password: 'test' })
  assert.deepEqual(key(enc), key(plainFas))
}
await check('Proton Authenticator (plain)', 'proton_authenticator.json', 'Proton Authenticator')
await assert.rejects(readExport(read('proton_authenticator_encrypted.json'), 'wrong'), WrongPassword)
await check('Proton Authenticator (encrypted)', 'proton_authenticator_encrypted.json', 'Proton Authenticator', { password: 'test' })
await check('andOTP', 'andotp_plain.json', 'andOTP')
await check('Bitwarden JSON (2FA only)', 'bitwarden.json', 'Bitwarden')
await check('Bitwarden CSV (2FA only)', 'bitwarden.csv', 'Bitwarden')

// Apple Passwords CSV: 2FA keys come in, passwords are counted and left behind.
const apple = await readExport('Title,URL,Username,Password,Notes,OTPAuth\n'
  + 'GitHub,https://github.com/login,alice,hunter2,,otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXPJBSWY3DP&issuer=GitHub\n'
  + 'Bank,https://bank.example,alice,"pa,ss",,\n')
assert.equal(apple.source, 'Apple Passwords')
assert.equal(apple.entries.length, 1)
assert.equal(apple.entries[0]!.domain, 'github.com')
assert.equal(apple.passwordsIgnored, 2)
assert.ok(!JSON.stringify(apple).includes('hunter2'), 'passwords never enter the result')
ok('Apple Passwords CSV (2FA only)', '1 imported, 2 passwords ignored')

// Google Authenticator transfer QR: build a payload like the app does.
function varint(n: number) {
  const out: number[] = []
  while (n > 0x7f) { out.push((n & 0x7f) | 0x80); n >>>= 7 }
  out.push(n)
  return out
}
const field = (no: number, bytes: Uint8Array | string) => {
  const b = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
  return [...varint((no << 3) | 2), ...varint(b.length), ...b]
}
const num = (no: number, v: number) => [...varint(no << 3), ...varint(v)]
const secretBytes = new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x21, 0xde, 0xad, 0xbe, 0xef, 0x01, 0x02])
const otp1 = [...field(1, secretBytes), ...field(2, 'Example:alice@example.com'), ...field(3, 'Example'), ...num(4, 1), ...num(5, 1), ...num(6, 2)]
const otp2 = [...field(1, secretBytes), ...field(2, 'bob'), ...field(3, 'GitHub'), ...num(4, 2), ...num(5, 2), ...num(6, 2)]
const otp3 = [...field(1, secretBytes), ...field(2, 'counter'), ...num(6, 1)]
const payload = new Uint8Array([...field(1, new Uint8Array(otp1)), ...field(1, new Uint8Array(otp2)), ...field(1, new Uint8Array(otp3)), ...num(2, 1), ...num(3, 2), ...num(4, 0)])
const ga = await readExport(`otpauth-migration://offline?data=${encodeURIComponent(toB64(payload))}`)
assert.equal(ga.source, 'Google Authenticator (QR 1 of 2)')
assert.equal(ga.entries.length, 2)
assert.deepEqual(ga.entries[0], { issuer: 'Example', account: 'alice@example.com', secret: toBase32(secretBytes), digits: 6, period: 30, algorithm: 'SHA1', domain: 'example.com' })
assert.equal(ga.entries[1]!.algorithm, 'SHA256')
assert.equal(ga.entries[1]!.digits, 8)
assert.equal(ga.entries[1]!.domain, 'github.com')
assert.equal(ga.skipped[0]!.reason, 'Counter-based (HOTP) codes aren’t supported')
assert.equal(toBase32(secretBytes), 'JBSWY3DPEHPK3PXPAEBA', 'base32 (RFC 4648)')
ok('Google Authenticator transfer QR', '2 imported, 1 skipped (HOTP)')

// otpauth details.
const link = parseOtpauth('otpauth://totp/ACME%20Co:john.doe@email.com?secret=HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ&issuer=ACME%20Co&algorithm=SHA1&digits=6&period=30')
assert.ok(link?.ok && link.entry.issuer === 'ACME Co' && link.entry.account === 'john.doe@email.com')
assert.equal(domainFromIssuer('GitHub'), 'github.com')
assert.equal(domainFromIssuer('accounts.google.com'), 'accounts.google.com')
ok('otpauth parsing and domain guesses')

console.log(`\nAll ${passed} importer checks passed.`)
