import { useDocumentVisibility, useIdle, useIntervalFn } from '@vueuse/core'
import { watch } from 'vue'
import { useIdentities } from '@/lib/identities'

/**
 * Per-identity auto-lock. Each open identity with a lock and an auto-lock
 * time is locked once the user has been idle (or the page hidden) for that
 * long. Identities with no lock, or "Never", stay open. `onLocked` runs after
 * any identity locks, with whether one is still open.
 */
export function useIdentityAutoLock(lockOne: (id: string) => Promise<void>, onLocked: (anyOpen: boolean) => void) {
  const { openIdentities, anyOpen } = useIdentities()
  const { lastActive } = useIdle()
  let hiddenAt = 0

  async function check() {
    // While hidden, lastActive stops moving; count from whichever is earlier.
    const since = hiddenAt ? Math.min(hiddenAt, lastActive.value) : lastActive.value
    const idle = Date.now() - since
    const due = openIdentities.value.filter(i => i.lock !== 'none' && i.autoLockMinutes > 0 && idle > i.autoLockMinutes * 60_000)
    if (!due.length) return
    await Promise.all(due.map(i => lockOne(i.id)))
    onLocked(anyOpen.value)
  }

  useIntervalFn(() => void check(), 10_000)

  // Background timers are throttled; check again on return.
  const visibility = useDocumentVisibility()
  watch(visibility, (state) => {
    if (state === 'hidden') {
      hiddenAt = Date.now()
      return
    }
    void check().finally(() => (hiddenAt = 0))
  })
}

/** Hidden longer than this, and a typed master in the quick generator is dropped. */
export const HIDDEN_GRACE_MS = 30_000

/**
 * For transient secrets outside any identity (the quick generator): calls
 * `forget` after `minutes` idle or HIDDEN_GRACE_MS hidden.
 */
export function useIdleForget(active: () => boolean, forget: () => void, minutes = 5) {
  const { lastActive } = useIdle()
  useIntervalFn(() => {
    if (active() && Date.now() - lastActive.value > minutes * 60_000) forget()
  }, 10_000)

  const visibility = useDocumentVisibility()
  let hiddenAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(visibility, (state) => {
    clearTimeout(timer)
    if (state === 'hidden') {
      hiddenAt = Date.now()
      timer = setTimeout(() => active() && forget(), HIDDEN_GRACE_MS)
    }
    else if (hiddenAt && Date.now() - hiddenAt >= HIDDEN_GRACE_MS && active()) {
      forget()
    }
  })
}
