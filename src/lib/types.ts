import type { Preset } from '@core/derive'
import { DEFAULT_RULE, PRESETS } from '@core/derive'
import type { Sealed } from '@core/record'

export type MethodKind = 'password' | 'otp' | 'passkey'

interface BaseMethod {
  id: string
  kind: MethodKind
  createdAt: number
}

/**
 * Passwords are never stored. Only the inputs to the derivation are kept;
 * the secret itself is recomputed from master password + service on demand.
 */
export interface PasswordMethod extends BaseMethod {
  kind: 'password'
  username: string
}

/**
 * TOTP seeds are genuine state, so they live in the record, each sealed
 * under its own key (secretKey(I, "<serviceId>/<methodId>")).
 */
export interface OtpMethod extends BaseMethod {
  kind: 'otp'
  account: string
  secret: Sealed
  /** 6–8 (6 is almost universal). */
  digits: number
  /** Seconds per code, usually 30. */
  period: number
  algorithm: 'SHA1' | 'SHA256' | 'SHA512'
}

/**
 * A passkey Brulee created when a site asked (browser extension, Android
 * or iOS). Its private key is never stored: it's derived from the identity's
 * I and the credential ID (core/passkey.ts). This entry lets "sign in
 * without a username" list it, and lets you see and remove it.
 */
export interface PasskeyMethod extends BaseMethod {
  kind: 'passkey'
  /** The account name the site gave (user.name). */
  username: string
  displayName?: string
  /** base64url. Holds the nonce the key is derived from. */
  credentialId: string
  rpId: string
  /** base64url user.id from the site, returned for username-less sign-in. */
  userHandle: string
  /** Where it was created. */
  createdOn: PasskeyClient
  lastUsedAt?: number
}

export type PasskeyClient = 'chrome' | 'android' | 'ios'

/** Methods you can add by hand (passkeys only come from a site's "create passkey"). */
export type ManualMethodKind = Exclude<MethodKind, 'passkey'>

export type AuthMethod = PasswordMethod | OtpMethod | PasskeyMethod

export interface ServiceAdvanced {
  /** Character preset (see PRESETS in core/derive.ts). */
  preset: Preset
  /** One of the preset's allowed lengths. */
  length: number
  /** Bumped to rotate a derived password without changing the master. */
  counter: number
  /** Use the old hashpass.online derivation (for passwords made before v1). */
  legacy: boolean
  /** Optional override, e.g. derive `outlook.com` from `live.com`, or the exact legacy name. */
  derivationDomain: string
}

export interface Service {
  id: string
  name: string
  domain: string
  favorite: boolean
  /** Ids of categories in the same identity's record (absent in older records). */
  categories?: string[]
  /** Sealed under secretKey(I, "<serviceId>/notes"); null when empty. */
  notes: Sealed | null
  methods: AuthMethod[]
  advanced: ServiceAdvanced
  createdAt: number
  updatedAt: number
  lastUsedAt?: number
}

/**
 * A named group of services, with tags that also find it in search
 * (e.g. "Self-hosted" tagged "local", "homelab"). Lives in each identity's
 * record; the UI merges same-named categories across open identities.
 */
export interface Category {
  id: string
  name: string
  /** Lowercase, unique. */
  tags: string[]
  updatedAt: number
}

export type VaultFilter = 'all' | 'favorites' | MethodKind

export const DEFAULT_ADVANCED: ServiceAdvanced = {
  ...DEFAULT_RULE,
  legacy: false,
  derivationDomain: '',
}

export const METHOD_LABEL: Record<MethodKind, string> = {
  password: 'Password',
  otp: 'One-time code',
  passkey: 'Passkey',
}

/** e.g. "20 chars · Letters & numbers · #1", or "Legacy v0". */
export function ruleSummary(advanced: ServiceAdvanced) {
  if (advanced.legacy) return 'Legacy v0 · 16 chars'
  return `${advanced.length} ${advanced.preset === 'pin' ? 'digits' : 'chars'} · ${PRESETS[advanced.preset].label} · #${advanced.counter}`
}
