import { useStorage } from '@vueuse/core'
import { toast } from 'vue-sonner'

export const preferences = useStorage('brulee.prefs', {
  clipboardClearSeconds: 30,
  haptics: true,
  revealOnHold: true,
}, localStorage, { mergeDefaults: true })

/**
 * iOS Safari has no Vibration API, but since iOS 18 toggling a native
 * `<input type="checkbox" switch>` plays the system haptic tick. A hidden
 * switch is clicked through its label. Like vibrate(), it only works during
 * a user interaction (a tap or a gesture release).
 */
let iosSwitch: HTMLLabelElement | undefined
function iosTick() {
  if (!iosSwitch) {
    iosSwitch = document.createElement('label')
    iosSwitch.setAttribute('aria-hidden', 'true')
    iosSwitch.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('switch', '')
    input.tabIndex = -1
    iosSwitch.append(input)
    document.body.append(iosSwitch)
  }
  iosSwitch.click()
}

export function haptic(pattern: number | number[] = 8) {
  if (!preferences.value.haptics) return
  if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern)
  else iosTick()
}

/** Confirmation buzz when a navigation commits (tap or released gesture). */
export function navHaptic() {
  haptic(12)
}

/** Light tick when a drag crosses the point where releasing would commit. */
export function armHaptic() {
  haptic(6)
}

let clearTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Copy a secret, confirm with a toast, and wipe the clipboard afterwards.
 * `value` may be a promise (a legacy password still deriving): Safari only
 * allows the write during the tap, so it gets a ClipboardItem promise.
 */
export async function copySecret(pending: string | Promise<string>, label: string, description?: string) {
  // Buzz before awaiting: iOS only allows the haptic while the tap is current.
  haptic(10)
  let value: string
  try {
    if (typeof pending !== 'string' && typeof ClipboardItem !== 'undefined') {
      const text = pending.then(v => new Blob([v], { type: 'text/plain' }))
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])
      value = await pending
    }
    else {
      value = await pending
      await navigator.clipboard.writeText(value)
    }
  }
  catch {
    toast.error('Clipboard unavailable', { description: 'Your browser blocked clipboard access.' })
    return false
  }
  const seconds = preferences.value.clipboardClearSeconds
  toast.success(`${label} copied`, {
    description: description ?? (seconds > 0 ? `Clipboard clears in ${seconds}s` : undefined),
    duration: 2200,
  })
  clearTimeout(clearTimer)
  if (seconds > 0) {
    clearTimer = setTimeout(async () => {
      try {
        if ((await navigator.clipboard.readText()) === value) await navigator.clipboard.writeText('')
      }
      catch {
        // Reading needs focus/permission; best effort only.
      }
    }, seconds * 1000)
  }
  return true
}
