/**
 * 2FA importers. Every importer takes the exported file or QR text and
 * returns TOTP entries; nothing is uploaded or stored until the user
 * confirms. Passwords are never imported (Brulee derives passwords; see
 * the FAQ) — files that contain them (Bitwarden, Apple Passwords) only give
 * up their 2FA keys, and we say how many passwords were left behind.
 *
 * Supported:
 *  - Google Authenticator "Transfer accounts" QR codes (otpauth-migration://)
 *  - Any 2FA QR code / otpauth:// link, or a text file of them (Ente Auth, …)
 *  - Aegis (.json, plain or encrypted)
 *  - 2FAS (.2fas, plain or encrypted)
 *  - Proton Authenticator (.json, plain or encrypted)
 *  - andOTP (plain .json)
 *  - Bitwarden (unencrypted .json or .csv) — 2FA keys only
 *  - Apple Passwords / iCloud Keychain (.csv, OTPAuth column) — 2FA keys only
 */
import { gcm } from '@noble/ciphers/aes.js'
import { pbkdf2 } from '@noble/hashes/pbkdf2.js'
import { scrypt } from '@noble/hashes/scrypt.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { argon2id } from 'hash-wasm'
import { concatBytes, fromB64, fromHex, fromUtf8, utf8 } from '@core/bytes'
import type { OtpEntry, ParsedOtp, SkippedEntry } from './otpauth'
import { domainFromIssuer, parseOtpauth, toEntry } from './otpauth'

export interface ImportEntry extends OtpEntry {
  /** Best guess at the service's domain (editable before importing). */
  domain: string
}

export interface ImportResult {
  source: string
  entries: ImportEntry[]
  skipped: SkippedEntry[]
  /** Passwords present in the file and deliberately not imported. */
  passwordsIgnored: number
}

/** The file is encrypted: call again with the export password. */
export class PasswordRequired extends Error {
  readonly source: string
  constructor(source: string) {
    super(`${source} export is encrypted`)
    this.source = source
  }
}

export class WrongPassword extends Error {
  constructor() {
    super('That password doesn’t open this export.')
  }
}

export class UnknownFormat extends Error {
  constructor() {
    super('Brulee doesn’t recognise this file. See the FAQ for the supported apps.')
  }
}

function collect(source: string, parsed: (ParsedOtp | null)[], extra: { domains?: (string | undefined)[], passwordsIgnored?: number } = {}): ImportResult {
  const entries: ImportEntry[] = []
  const skipped: SkippedEntry[] = []
  parsed.forEach((p, i) => {
    if (!p) return
    if (!p.ok) return void skipped.push(p.skipped)
    entries.push({ ...p.entry, domain: extra.domains?.[i] || domainFromIssuer(p.entry.issuer, p.entry.account) })
  })
  return { source, entries, skipped, passwordsIgnored: extra.passwordsIgnored ?? 0 }
}

/* ---- Google Authenticator export (protobuf) ---- */

function readVarint(b: Uint8Array, pos: { i: number }) {
  let result = 0n
  let shift = 0n
  for (;;) {
    const byte = b[pos.i++]
    if (byte === undefined) throw new Error('truncated')
    result |= BigInt(byte & 0x7f) << shift
    if (!(byte & 0x80)) return result
    shift += 7n
  }
}

/** Fields of one protobuf message: number → list of varints or byte strings. */
function protoFields(b: Uint8Array) {
  const fields = new Map<number, (bigint | Uint8Array)[]>()
  const pos = { i: 0 }
  while (pos.i < b.length) {
    const key = Number(readVarint(b, pos))
    const field = key >> 3
    const wire = key & 7
    let value: bigint | Uint8Array
    if (wire === 0) value = readVarint(b, pos)
    else if (wire === 2) {
      const len = Number(readVarint(b, pos))
      value = b.subarray(pos.i, pos.i + len)
      pos.i += len
    }
    else if (wire === 1) { pos.i += 8; continue }
    else if (wire === 5) { pos.i += 4; continue }
    else throw new Error('bad wire type')
    fields.set(field, [...(fields.get(field) ?? []), value])
  }
  return fields
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function toBase32(bytes: Uint8Array) {
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

export function parseGoogleMigration(uri: string): ImportResult {
  const url = new URL(uri.trim())
  const data = url.searchParams.get('data')
  if (!data) throw new UnknownFormat()
  const payload = protoFields(fromB64(decodeURIComponent(data).replace(/-/g, '+').replace(/_/g, '/')))
  const text = (v?: bigint | Uint8Array) => (v instanceof Uint8Array ? fromUtf8(v) : '')
  const num = (v?: bigint | Uint8Array) => (typeof v === 'bigint' ? Number(v) : 0)
  const parsed = (payload.get(1) ?? []).map((raw) => {
    const f = protoFields(raw as Uint8Array)
    const secret = f.get(1)?.[0]
    const name = text(f.get(2)?.[0])
    let issuer = text(f.get(3)?.[0])
    let account = name
    if (name.includes(':')) {
      issuer ||= name.slice(0, name.indexOf(':'))
      account = name.slice(name.indexOf(':') + 1)
    }
    const algorithm = ({ 0: 'SHA1', 1: 'SHA1', 2: 'SHA256', 3: 'SHA512', 4: 'MD5' } as Record<number, string>)[num(f.get(4)?.[0])]
    const digits = ({ 0: 6, 1: 6, 2: 8 } as Record<number, number>)[num(f.get(5)?.[0])] ?? 6
    const type = num(f.get(6)?.[0]) === 1 ? 'hotp' : 'totp'
    return toEntry({ type, issuer, account: account.trim(), secret: secret instanceof Uint8Array ? toBase32(secret) : '', digits, period: 30, algorithm })
  })
  const batch = { size: num(payload.get(3)?.[0]), index: num(payload.get(4)?.[0]) }
  const result = collect('Google Authenticator', parsed)
  if (batch.size > 1) result.source = `Google Authenticator (QR ${batch.index + 1} of ${batch.size})`
  return result
}

/* ---- Aegis ---- */

interface AegisEntry { type: string, name: string, issuer: string, info: { secret: string, algo: string, digits: number, period?: number } }

function aegisEntries(db: { entries: AegisEntry[] }) {
  return collect('Aegis', db.entries.map(e => toEntry({ type: e.type, issuer: e.issuer, account: e.name, secret: e.info.secret, digits: e.info.digits, period: e.info.period, algorithm: e.info.algo })))
}

function openAegis(file: { header: { slots: { type: number, key: string, key_params: { nonce: string, tag: string }, n: number, r: number, p: number, salt: string }[], params: { nonce: string, tag: string } }, db: string }, password: string) {
  for (const slot of file.header.slots.filter(s => s.type === 1)) {
    const derived = scrypt(utf8(password), fromHex(slot.salt), { N: slot.n, r: slot.r, p: slot.p, dkLen: 32 })
    let master: Uint8Array
    try {
      master = gcm(derived, fromHex(slot.key_params.nonce)).decrypt(concatBytes(fromHex(slot.key), fromHex(slot.key_params.tag)))
    }
    catch {
      continue
    }
    const plain = gcm(master, fromHex(file.header.params.nonce)).decrypt(concatBytes(fromB64(file.db), fromHex(file.header.params.tag)))
    return JSON.parse(fromUtf8(plain)) as { entries: AegisEntry[] }
  }
  throw new WrongPassword()
}

/* ---- 2FAS ---- */

interface TwoFasService { name: string, secret: string, otp?: { account?: string, issuer?: string, digits?: number, period?: number, algorithm?: string, tokenType?: string } }

function twoFasEntries(services: TwoFasService[]) {
  return collect('2FAS', services.map(s => toEntry({
    type: s.otp?.tokenType ?? 'TOTP',
    issuer: s.otp?.issuer || s.name,
    account: s.otp?.account ?? '',
    secret: s.secret,
    digits: s.otp?.digits,
    period: s.otp?.period,
    algorithm: s.otp?.algorithm,
  })))
}

function openTwoFas(encrypted: string, password: string): TwoFasService[] {
  const [data, salt, iv] = encrypted.split(':').map(fromB64)
  const key = pbkdf2(sha256, utf8(password), salt!, { c: 10_000, dkLen: 32 })
  try {
    return JSON.parse(fromUtf8(gcm(key, iv!).decrypt(data!))) as TwoFasService[]
  }
  catch {
    throw new WrongPassword()
  }
}

/* ---- Proton Authenticator ---- */

function protonEntries(db: { entries: { content: { uri: string } }[] }) {
  return collect('Proton Authenticator', db.entries.map(e => parseOtpauth(e.content.uri)))
}

async function openProton(file: { salt: string, content: string }, password: string) {
  const key = await argon2id({ password, salt: fromB64(file.salt), parallelism: 1, iterations: 2, memorySize: 19 * 1024, hashLength: 32, outputType: 'binary' })
  const content = fromB64(file.content)
  try {
    const plain = gcm(key, content.subarray(0, 12), utf8('proton.authenticator.export.v1')).decrypt(content.subarray(12))
    return JSON.parse(fromUtf8(plain)) as { entries: { content: { uri: string } }[] }
  }
  catch {
    throw new WrongPassword()
  }
}

/* ---- CSV (Bitwarden, Apple Passwords) ---- */

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    }
    else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      if (row.some(Boolean)) rows.push(row)
      row = []
      cell = ''
    }
    else cell += c
  }
  row.push(cell)
  if (row.some(Boolean)) rows.push(row)
  return rows
}

const hostOf = (url: string) => {
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '')
  }
  catch {
    return ''
  }
}

/** A TOTP column holding otpauth links or bare base32 keys. */
function fromTotpField(value: string, issuer: string, account: string): ParsedOtp | null {
  const v = value.trim()
  if (!v) return null
  if (v.startsWith('otpauth://')) {
    const parsed = parseOtpauth(v)
    if (parsed?.ok) {
      parsed.entry.issuer ||= issuer
      parsed.entry.account ||= account
    }
    return parsed
  }
  return toEntry({ issuer, account, secret: v })
}

function parseCsvExport(text: string): ImportResult | null {
  const rows = parseCsv(text.replace(/^﻿/, ''))
  const header = rows[0]?.map(h => h.trim().toLowerCase())
  if (!header) return null
  const col = (...names: string[]) => header.findIndex(h => names.includes(h))
  const totp = col('login_totp', 'otpauth', 'otp', 'totp', 'one-time password')
  if (totp < 0) return null
  const name = col('name', 'title')
  const url = col('login_uri', 'url', 'website')
  const user = col('login_username', 'username')
  const pass = col('login_password', 'password')
  const source = header.includes('login_totp') ? 'Bitwarden' : header.includes('otpauth') ? 'Apple Passwords' : 'CSV'
  const body = rows.slice(1)
  const parsed: (ParsedOtp | null)[] = []
  const domains: (string | undefined)[] = []
  for (const r of body) {
    const issuer = (name >= 0 ? r[name] : '') || hostOf(url >= 0 ? r[url] ?? '' : '')
    parsed.push(fromTotpField(r[totp] ?? '', issuer ?? '', user >= 0 ? r[user] ?? '' : ''))
    domains.push(url >= 0 ? hostOf(r[url] ?? '') || undefined : undefined)
  }
  const passwordsIgnored = pass >= 0 ? body.filter(r => (r[pass] ?? '').length > 0).length : 0
  return collect(source, parsed, { domains, passwordsIgnored })
}

/* ---- entry point ---- */

/**
 * Reads an export (file contents or scanned QR text). Throws
 * PasswordRequired for encrypted exports when no password is given,
 * WrongPassword, or UnknownFormat.
 */
export async function readExport(input: string, password?: string): Promise<ImportResult> {
  const text = input.trim().replace(/^﻿/, '')
  if (text.startsWith('otpauth-migration://')) return parseGoogleMigration(text)

  if (text.startsWith('{') || text.startsWith('[')) {
    let json: unknown
    try {
      json = JSON.parse(text)
    }
    catch {
      throw new UnknownFormat()
    }
    if (Array.isArray(json)) {
      // andOTP
      return collect('andOTP', (json as { secret: string, issuer: string, label: string, digits: number, period: number, type: string, algorithm: string }[])
        .map(e => toEntry({ type: e.type, issuer: e.issuer, account: e.label, secret: e.secret, digits: e.digits, period: e.period, algorithm: e.algorithm })))
    }
    const obj = json as Record<string, unknown>
    // Aegis
    if (obj.header && obj.db !== undefined) {
      const file = obj as Parameters<typeof openAegis>[0] & { header: { slots: unknown } }
      if (typeof obj.db !== 'string') return aegisEntries(obj.db as { entries: AegisEntry[] })
      if (!password) throw new PasswordRequired('Aegis')
      return aegisEntries(openAegis(file, password))
    }
    // 2FAS
    if (Array.isArray(obj.services) && 'schemaVersion' in obj) {
      if (typeof obj.servicesEncrypted === 'string' && obj.servicesEncrypted) {
        if (!password) throw new PasswordRequired('2FAS')
        return twoFasEntries(openTwoFas(obj.servicesEncrypted, password))
      }
      return twoFasEntries(obj.services as TwoFasService[])
    }
    // Proton Authenticator
    if (typeof obj.salt === 'string' && typeof obj.content === 'string') {
      if (!password) throw new PasswordRequired('Proton Authenticator')
      return protonEntries(await openProton(obj as { salt: string, content: string }, password))
    }
    if (Array.isArray(obj.entries) && (obj.entries as { content?: { uri?: string } }[]).every(e => typeof e.content?.uri === 'string'))
      return protonEntries(obj as { entries: { content: { uri: string } }[] })
    // Bitwarden (2FA keys only)
    if (Array.isArray(obj.items)) {
      if (obj.encrypted === true) throw new UnknownFormat()
      const items = (obj.items as { name?: string, login?: { totp?: string | null, username?: string | null, password?: string | null, uris?: { uri?: string }[] | null } }[])
      const parsed: (ParsedOtp | null)[] = []
      const domains: (string | undefined)[] = []
      for (const item of items) {
        parsed.push(fromTotpField(item.login?.totp ?? '', item.name ?? '', item.login?.username ?? ''))
        domains.push(hostOf(item.login?.uris?.[0]?.uri ?? '') || undefined)
      }
      return collect('Bitwarden', parsed, { domains, passwordsIgnored: items.filter(i => i.login?.password).length })
    }
    throw new UnknownFormat()
  }

  const csv = parseCsvExport(text)
  if (csv) return csv

  // A list of otpauth:// links (Ente Auth, plain text exports, one QR code).
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (lines.length && lines.every(l => l.startsWith('otpauth://'))) {
    const result = collect('otpauth links', lines.map(parseOtpauth))
    if (lines.length === 1 && result.entries.length === 1) result.source = '2FA link'
    return result
  }
  throw new UnknownFormat()
}
