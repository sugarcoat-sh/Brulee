import { nextTick, onBeforeUnmount } from 'vue'
import { isDesktop } from './useLayout'

/*
 * Focusing an input that is still moving (a sheet sliding up, a pane sliding
 * across) puts iOS in a bind: it only raises the keyboard for a focus made
 * inside the tap, but it works out how far to scroll the page from where the
 * input is at that moment, so the input ends up behind the keyboard.
 *
 * The way round it: inside the tap, focus an invisible stand-in input pinned
 * to the top of the screen (the keyboard comes up, nothing needs scrolling),
 * then hand focus to the real input once it has settled. Moving focus between
 * inputs keeps the keyboard up, and iOS scrolls to the real one properly.
 *
 * Phones only; desktop just focuses directly.
 */
let proxy: HTMLInputElement | undefined

function stand() {
  if (!proxy) {
    proxy = document.createElement('input')
    proxy.setAttribute('aria-hidden', 'true')
    proxy.tabIndex = -1
    proxy.autocomplete = 'off'
    // 16px so iOS doesn't zoom; fully transparent and out of the way.
    proxy.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;pointer-events:none;border:0;padding:0'
    document.body.append(proxy)
  }
  return proxy
}

export function useKeyboardHandoff() {
  let timer: ReturnType<typeof setTimeout> | undefined

  /** Call synchronously in the tap handler. */
  function raise() {
    clearTimeout(timer)
    if (!isDesktop.value) stand().focus()
  }

  /** Focus the real input, now or once it has settled (`after` ms). */
  function handTo(target: () => HTMLElement | null | undefined, after = 0) {
    clearTimeout(timer)
    const go = () => target()?.focus()
    if (after > 0 && !isDesktop.value) timer = setTimeout(go, after)
    else void nextTick(go) // after the render that shows / un-inerts the target
  }

  /** Abandon a pending hand-off and drop the keyboard if the stand-in has it. */
  function cancel() {
    clearTimeout(timer)
    if (proxy && document.activeElement === proxy) proxy.blur()
  }

  onBeforeUnmount(() => clearTimeout(timer))
  return { raise, handTo, cancel }
}
