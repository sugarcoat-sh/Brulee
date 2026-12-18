/**
 * Passkeys created or used outside the app (browser extension, Android,
 * iOS) arrive as events and are written into the owning identity's record
 * the next time it's open here, so they sync like everything else.
 */
import { nameFromDomain } from './brand'
import { randomId } from './derive'
import { records } from './store'
import type { PasskeyClient, PasskeyMethod, Service } from './types'
import { useVault } from './vault'

export interface PasskeyCreated {
  type: 'created'
  identityId: string
  rpId: string
  credentialId: string
  userHandle: string
  username: string
  displayName?: string
  createdAt: number
  createdOn: PasskeyClient
}

export interface PasskeyUsed {
  type: 'used'
  identityId: string
  credentialId: string
  usedAt: number
}

export type PasskeyEvent = PasskeyCreated | PasskeyUsed

/** What autofill needs to offer a passkey (no secrets: the key is derived). */
export interface IndexPasskey {
  credentialId: string
  rpId: string
  userHandle: string
  username: string
  displayName?: string
}

export function indexPasskeys(service: Service): IndexPasskey[] {
  return service.methods.filter((m): m is PasskeyMethod => m.kind === 'passkey').map(m => ({
    credentialId: m.credentialId,
    rpId: m.rpId,
    userHandle: m.userHandle,
    username: m.username,
    ...(m.displayName ? { displayName: m.displayName } : {}),
  }))
}

const host = (d: string) => d.toLowerCase().replace(/^www\./, '')

/** The service a passkey for rpId belongs to: same domain first, then a parent or child domain. */
function serviceFor(identityId: string, rpId: string) {
  const services = Object.values(records[identityId]?.items ?? {}) as Service[]
  const rp = host(rpId)
  return services.find(s => host(s.domain) === rp)
    ?? services.find(s => rp.endsWith(`.${host(s.domain)}`) || host(s.domain).endsWith(`.${rp}`))
}

function findMethod(identityId: string, credentialId: string) {
  for (const service of Object.values(records[identityId]?.items ?? {}) as Service[]) {
    const method = service.methods.find((m): m is PasskeyMethod => m.kind === 'passkey' && m.credentialId === credentialId)
    if (method) return { service, method }
  }
  return null
}

/**
 * Applies events for identities that are open. Returns the events it used;
 * the rest (identity locked or unknown here) should be kept for later.
 */
export function applyPasskeyEvents(events: PasskeyEvent[]): PasskeyEvent[] {
  const vault = useVault()
  const applied: PasskeyEvent[] = []
  for (const event of [...events].sort((a, b) => (a.type === 'created' ? 0 : 1) - (b.type === 'created' ? 0 : 1))) {
    if (!records[event.identityId]) continue
    const existing = findMethod(event.identityId, event.credentialId)
    if (event.type === 'used') {
      if (existing && (existing.method.lastUsedAt ?? 0) < event.usedAt) {
        vault.updateMethod(existing.service.id, existing.method.id, { lastUsedAt: event.usedAt })
        vault.markUsed(existing.service.id)
      }
      applied.push(event)
      continue
    }
    if (!existing) {
      const method: PasskeyMethod = {
        id: randomId('m'),
        kind: 'passkey',
        username: event.username,
        ...(event.displayName ? { displayName: event.displayName } : {}),
        credentialId: event.credentialId,
        rpId: event.rpId,
        userHandle: event.userHandle,
        createdOn: event.createdOn,
        createdAt: event.createdAt,
      }
      const service = serviceFor(event.identityId, event.rpId)
      if (service) vault.addMethod(service.id, method)
      else vault.addService({ domain: event.rpId, name: nameFromDomain(event.rpId), methods: [method] }, event.identityId)
    }
    applied.push(event)
  }
  return applied
}
