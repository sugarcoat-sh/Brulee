/**
 * Keeps a companion's autofill index current — the native apps' autofill
 * and passkey providers, or the browser extension: identity names and locks,
 * and for every open identity its services (derivation inputs and passkey
 * IDs only). A locked identity keeps the index it had when last open.
 *
 * In the other direction, passkeys the companion created or used are pulled
 * in and written to the owning identity's record when it's open.
 */
import { useDocumentVisibility, watchDebounced } from '@vueuse/core'
import { computed, watch } from 'vue'
import { derivationName } from './derive'
import type { NativeIdentity, NativeService } from './native'
import type { PasskeyEvent } from './passkeys'
import { applyPasskeyEvents, indexPasskeys } from './passkeys'
import { identities, records } from './store'
import type { Service } from './types'

export interface Companion {
  setIdentities: (list: NativeIdentity[]) => Promise<void>
  setServices: (identityId: string, services: NativeService[]) => Promise<void>
  /** Takes (and forgets) pending events for these identities. */
  takePasskeyEvents: (identityIds: string[]) => Promise<PasskeyEvent[]>
  /** Calls back when new events may be waiting. */
  onPasskeyEvents?: (callback: () => void) => void
}

export function indexOf(service: Service): NativeService | null {
  const usernames = service.methods.filter(m => m.kind === 'password').map(m => m.username)
  const passkeys = indexPasskeys(service)
  if (!usernames.length && !passkeys.length) return null
  return {
    id: service.id,
    name: service.name,
    domain: service.domain,
    derivationName: derivationName(service),
    usernames,
    passkeys,
    preset: service.advanced.preset,
    length: service.advanced.length,
    counter: service.advanced.counter,
    legacy: service.advanced.legacy,
  }
}

export function startCompanionSync(companion: Companion) {
  const meta = computed(() => identities.value.map(i => ({ id: i.id, name: i.name, hue: i.hue, lock: i.lock, username: i.username, keyCheck: i.keyCheck })))
  watchDebounced(meta, list => void companion.setIdentities(list), { immediate: true, deep: true, debounce: 300 })

  const indexes = computed(() => Object.entries(records).map(([identityId, record]) => ({
    identityId,
    services: Object.values(record.items as Record<string, Service>).map(indexOf).filter(s => s !== null),
  })))
  const sent = new Map<string, string>()
  watchDebounced(indexes, (list) => {
    for (const { identityId, services } of list) {
      const json = JSON.stringify(services)
      if (sent.get(identityId) === json) continue
      sent.set(identityId, json)
      void companion.setServices(identityId, services)
    }
  }, { immediate: true, deep: true, debounce: 800 })

  let pulling = false
  async function pull() {
    const open = Object.keys(records)
    if (pulling || !open.length) return
    pulling = true
    try {
      applyPasskeyEvents(await companion.takePasskeyEvents(open))
    }
    finally {
      pulling = false
    }
  }
  watch(() => Object.keys(records).join(), () => void pull(), { immediate: true })
  watch(useDocumentVisibility(), v => v === 'visible' && void pull())
  companion.onPasskeyEvents?.(() => void pull())
}
