import { onScopeDispose, shallowRef } from 'vue'

/**
 * One shared clock for every OTP code and countdown, ticking on whole-second
 * boundaries so codes roll over exactly on time. Smooth ring motion is done
 * in CSS (see OtpRing), so nothing re-renders at frame rate.
 */
const now = shallowRef(Date.now())
let subscribers = 0
let timer: ReturnType<typeof setTimeout> | undefined

function schedule() {
  timer = setTimeout(() => {
    now.value = Date.now()
    schedule()
  }, 1000 - (Date.now() % 1000) + 5)
}

export function useNow() {
  if (subscribers++ === 0) {
    now.value = Date.now()
    schedule()
  }
  onScopeDispose(() => {
    if (--subscribers === 0) clearTimeout(timer)
  })
  return now
}
