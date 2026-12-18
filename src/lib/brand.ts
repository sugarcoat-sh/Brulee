/** Deterministic avatar colours and names derived from a service's domain. */

const KNOWN: Record<string, { name: string, hue: number }> = {
  'github.com': { name: 'GitHub', hue: 265 },
  'google.com': { name: 'Google', hue: 215 },
  'proton.me': { name: 'Proton', hue: 275 },
  'figma.com': { name: 'Figma', hue: 15 },
  'aws.amazon.com': { name: 'AWS', hue: 35 },
  'cloudflare.com': { name: 'Cloudflare', hue: 28 },
  'discord.com': { name: 'Discord', hue: 235 },
  'linear.app': { name: 'Linear', hue: 245 },
  'stripe.com': { name: 'Stripe', hue: 250 },
  'vercel.com': { name: 'Vercel', hue: 0 },
  'notion.so': { name: 'Notion', hue: 30 },
  'kraken.com': { name: 'Kraken', hue: 260 },
}

export function normalizeDomain(input: string) {
  let value = input.trim().toLowerCase()
  value = value.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '')
  return value.split(/[/?#]/)[0] ?? ''
}

export function nameFromDomain(domain: string) {
  const d = normalizeDomain(domain)
  if (KNOWN[d]) return KNOWN[d].name
  const parts = d.split('.').filter(Boolean)
  const core = parts.length > 1 ? parts[parts.length - 2]! : (parts[0] ?? '')
  return core.charAt(0).toUpperCase() + core.slice(1)
}

export function hueFor(domain: string) {
  const d = normalizeDomain(domain)
  if (KNOWN[d]) return KNOWN[d].hue
  let h = 0
  for (const c of d) h = (h * 31 + c.charCodeAt(0)) % 360
  return h
}

export function initialsFor(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length > 1) return (words[0]![0]! + words[1]![0]!).toUpperCase()
  return (name.slice(0, 2) || '?').replace(/^./, c => c.toUpperCase())
}

/** External link for a service. Built here rather than in templates. */
export function siteUrl(domain: string) {
  return `https://${normalizeDomain(domain)}`
}
