import { registerSW } from 'virtual:pwa-register'
import { toast } from 'vue-sonner'

/** Offline-first shell: precache everything, and ask before swapping versions. */
export function registerPwa() {
  const update = registerSW({
    onNeedRefresh() {
      toast('Update available', {
        description: 'A new version of Brulee is ready.',
        duration: Infinity,
        action: { label: 'Reload', onClick: () => void update(true) },
      })
    },
    onOfflineReady() {
      toast('Ready to work offline', { duration: 2500 })
    },
  })
}
