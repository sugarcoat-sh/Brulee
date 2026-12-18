import type { CSSProperties, Ref } from 'vue'
import { computed, ref, watch } from 'vue'
import { haptic } from '@/lib/clipboard'

const EASE = 'cubic-bezier(.2,.9,.25,1)'

/**
 * Drag-to-dismiss for the shadcn bottom sheets (the ones that aren't scenes).
 * Bind `handlers` to the grab area (handle + header) and `style` to the
 * SheetContent. Pulling down follows the finger; up is resisted. On release
 * it closes past ~30% of the sheet's height or on a quick flick, otherwise
 * springs back.
 *
 * Closing slides the sheet the rest of the way itself, then turns off the
 * sheet's own exit keyframes so reka unmounts it in place rather than
 * replaying the slide from the bottom.
 */
export function useSheetDrag(open: Ref<boolean>) {
  const offset = ref(0)
  const dragging = ref(false)
  const dismissing = ref(false)
  let start = 0
  let height = 0
  let lastY = 0
  let lastT = 0
  let velocity = 0

  watch(open, (isOpen) => {
    if (!isOpen) return
    offset.value = 0
    dismissing.value = false
  })

  function down(e: PointerEvent) {
    if (e.button > 0 || dismissing.value) return
    const sheet = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-slot="sheet-content"]')
    if (!sheet) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    height = sheet.offsetHeight
    start = lastY = e.clientY
    lastT = e.timeStamp
    velocity = 0
    dragging.value = true
  }

  function move(e: PointerEvent) {
    if (!dragging.value) return
    const dy = e.clientY - start
    offset.value = dy >= 0 ? dy : -Math.min(24, Math.sqrt(-dy) * 2)
    const dt = e.timeStamp - lastT
    if (dt > 0) velocity = (e.clientY - lastY) / dt
    lastY = e.clientY
    lastT = e.timeStamp
  }

  function up() {
    if (!dragging.value) return
    dragging.value = false
    if (offset.value > height * 0.3 || (velocity > 0.5 && offset.value > 12)) {
      dismissing.value = true
      offset.value = height + 24
      haptic(8)
      setTimeout(() => (open.value = false), 240)
    }
    else {
      offset.value = 0
    }
  }

  const style = computed<CSSProperties>(() => ({
    transform: offset.value ? `translateY(${offset.value}px)` : undefined,
    transition: dragging.value ? 'none' : `transform ${dismissing.value ? 240 : 320}ms ${EASE}`,
    animation: dismissing.value ? 'none' : undefined,
  }))

  return {
    style,
    handlers: { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up },
  }
}
