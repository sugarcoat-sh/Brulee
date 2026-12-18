import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import { fingerprint } from '@core/derive'
import type { Job } from '@/lib/kdf'
import { deriveIJob } from '@/lib/kdf'

/** A master password and its I. */
export interface Derived { master: string, I: Uint8Array }

const PAUSE_MS = 700

/**
 * Derives I in a worker once the user pauses typing the master password (or
 * leaves the field), so it's usually ready by the time they need it. A newer
 * keystroke cancels the job in flight.
 */
export function useMasterDerivation(master: Ref<string>) {
  const secrets = shallowRef<Derived | null>(null)
  const deriving = ref(false)
  const glyphs = shallowRef<{ glyph: number, hue: number }[]>([])
  let job: Job<Uint8Array> | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancel() {
    clearTimeout(timer)
    job?.cancel()
    job = null
    deriving.value = false
  }

  /** Starts now (on blur or submit). Resolves to the secrets for the current value. */
  async function derive(): Promise<Derived | null> {
    const value = master.value
    if (!value) return null
    if (secrets.value?.master === value) return secrets.value
    cancel()
    deriving.value = true
    const current = deriveIJob(value)
    job = current
    try {
      const I = await current.promise
      if (job !== current) return null
      secrets.value = { master: value, I }
      glyphs.value = fingerprint(I)
      return secrets.value
    }
    catch {
      return null
    }
    finally {
      if (job === current) {
        job = null
        deriving.value = false
      }
    }
  }

  watch(master, (value) => {
    cancel()
    if (secrets.value?.master !== value) {
      secrets.value = null
      glyphs.value = []
    }
    if (value && !secrets.value) timer = setTimeout(() => void derive(), PAUSE_MS)
  })

  /** Uses a derivation done elsewhere; set the field to s.master after. */
  function adopt(s: Derived) {
    cancel()
    secrets.value = s
    glyphs.value = fingerprint(s.I)
  }

  function reset() {
    cancel()
    secrets.value = null
    glyphs.value = []
  }

  onBeforeUnmount(cancel)
  return { secrets, deriving, glyphs, derive, adopt, reset }
}
