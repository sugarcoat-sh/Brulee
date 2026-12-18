/**
 * Parsing 2FA setup data: otpauth:// links (the format behind every 2FA QR
 * code) and base32 keys. Shared by the add form and the importers.
 */
import type { OtpMethod } from './types'

/** A TOTP entry ready to import (secret in base32, not yet sealed). */
export interface OtpEntry {
  issuer: string
  account: string
  secret: string
  digits: OtpMethod['digits']
  period: OtpMethod['period']
  algorithm: OtpMethod['algorithm']
}

/** Something we read but can't use, with the reason shown to the user. */
export interface SkippedEntry {
  label: string
  reason: string
}

export type ParsedOtp = { ok: true, entry: OtpEntry } | { ok: false, skipped: SkippedEntry }

const ALGORITHMS = ['SHA1', 'SHA256', 'SHA512'] as const

export const cleanSecret = (secret: string) => secret.replace(/[\s=-]/g, '').toUpperCase()
export const isBase32Secret = (secret: string) => /^[A-Z2-7]{16,}$/.test(cleanSecret(secret))

/**
 * Normalises digits/period/algorithm and refuses what Brulee can't show
 * (HOTP counters, Steam's 5-character codes, MD5).
 */
export function toEntry(raw: {
  type?: string
  issuer?: string
  account?: string
  secret?: string
  digits?: number | string
  period?: number | string
  algorithm?: string
}): ParsedOtp {
  const issuer = (raw.issuer ?? '').trim()
  const account = (raw.account ?? '').trim()
  const label = [issuer, account].filter(Boolean).join(' · ') || 'Unnamed'
  const type = (raw.type ?? 'totp').toLowerCase()
  if (type !== 'totp') return { ok: false, skipped: { label, reason: type === 'hotp' ? 'Counter-based (HOTP) codes aren’t supported' : `“${raw.type}” codes aren’t supported` } }
  const secret = cleanSecret(raw.secret ?? '')
  if (!/^[A-Z2-7]+$/.test(secret) || secret.length < 16) return { ok: false, skipped: { label, reason: 'Missing or invalid secret' } }
  const digits = Number(raw.digits ?? 6)
  const period = Number(raw.period ?? 30)
  const algorithm = (raw.algorithm ?? 'SHA1').toUpperCase().replace('-', '') as OtpEntry['algorithm']
  if (![6, 7, 8].includes(digits)) return { ok: false, skipped: { label, reason: `${digits}-digit codes aren’t supported` } }
  if (!Number.isInteger(period) || period < 10 || period > 300) return { ok: false, skipped: { label, reason: `${period}-second codes aren’t supported` } }
  if (!ALGORITHMS.includes(algorithm)) return { ok: false, skipped: { label, reason: `${raw.algorithm} isn’t supported` } }
  return { ok: true, entry: { issuer, account, secret, digits, period, algorithm } }
}

/** otpauth://totp/Issuer:account?secret=…&issuer=…&digits=…&period=…&algorithm=… */
export function parseOtpauth(uri: string): ParsedOtp | null {
  const text = uri.trim()
  if (!/^otpauth:\/\//i.test(text)) return null
  let url: URL
  try {
    url = new URL(text)
  }
  catch {
    return { ok: false, skipped: { label: text.slice(0, 40), reason: 'Not a valid otpauth link' } }
  }
  const type = url.host || url.pathname.split('/').filter(Boolean)[0] || ''
  const labelPart = decodeURIComponent(url.pathname.replace(/^\/+/, '').replace(new RegExp(`^${type}/`), ''))
  const [labelIssuer, labelAccount] = labelPart.includes(':') ? [labelPart.slice(0, labelPart.indexOf(':')), labelPart.slice(labelPart.indexOf(':') + 1)] : ['', labelPart]
  const p = url.searchParams
  return toEntry({
    type,
    issuer: p.get('issuer') ?? labelIssuer,
    account: labelAccount,
    secret: p.get('secret') ?? '',
    digits: p.get('digits') ?? undefined,
    period: p.get('period') ?? undefined,
    algorithm: p.get('algorithm') ?? undefined,
  })
}

/** "github", "GitHub", "github.com", "Amazon Web Services" → a best-guess domain. */
export function domainFromIssuer(issuer: string, account = '') {
  const text = issuer.trim().toLowerCase()
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(text)) return text.replace(/^www\./, '')
  const known: Record<string, string> = {
    'google': 'google.com', 'github': 'github.com', 'microsoft': 'microsoft.com', 'amazon web services': 'aws.amazon.com',
    'aws': 'aws.amazon.com', 'amazon': 'amazon.com', 'discord': 'discord.com', 'dropbox': 'dropbox.com', 'facebook': 'facebook.com',
    'meta': 'facebook.com', 'instagram': 'instagram.com', 'twitter': 'x.com', 'x': 'x.com', 'proton': 'proton.me',
    'protonmail': 'proton.me', 'cloudflare': 'cloudflare.com', 'gitlab': 'gitlab.com', 'binance': 'binance.com',
    'coinbase': 'coinbase.com', 'kraken': 'kraken.com', 'paypal': 'paypal.com', 'stripe': 'stripe.com', 'slack': 'slack.com',
    'reddit': 'reddit.com', 'linkedin': 'linkedin.com', 'apple': 'apple.com', 'npm': 'npmjs.com', 'digitalocean': 'digitalocean.com',
    'heroku': 'heroku.com', 'atlassian': 'atlassian.com', 'twitch': 'twitch.tv', 'epic games': 'epicgames.com', 'steam': 'steampowered.com',
    'nintendo': 'nintendo.com', 'tailscale': 'tailscale.com', 'bitwarden': 'bitwarden.com', '1password': '1password.com',
  }
  if (known[text]) return known[text]
  const slug = text.replace(/[^a-z0-9]+/g, '')
  if (slug) return `${slug}.com`
  const at = account.lastIndexOf('@')
  return at > 0 ? account.slice(at + 1).toLowerCase() : ''
}
