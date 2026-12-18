<script setup lang="ts">
import type { OriginGestureDefinition } from '@native-vue-router/core-v2'
import { useOriginGesture } from '@native-vue-router/core-v2'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * Stand-in for the library's `OriginGestureSurface` (core-v2 @ caf2ad6) until
 * its host ref is fixed upstream.
 *
 * The library component binds `:ref="surface.ref"`, and that callback bumps a
 * reactive counter. Vue 3.5 calls function refs synchronously on every patch
 * of the owning component, with tracking still on, so the render effect both
 * reads and writes the counter and re-renders until Vue aborts with
 * "Maximum recursive updates exceeded". Here the host element is handed over
 * from lifecycle hooks instead, outside any render.
 *
 * Everything else matches the library component: one binding per
 * definition, pointer events forwarded to all of them, their listeners
 * merged, and their touch-action values intersected (the same rule the
 * library applies across a surface's gestures) and published as
 * --nvo-touch-action for descendants.
 */
const props = withDefaults(defineProps<{
  gestures: readonly OriginGestureDefinition[]
  as?: string
}>(), { as: 'div' })

const bindings = props.gestures.map((_, index) => useOriginGesture(() => props.gestures[index]!))
const host = ref<HTMLElement>()

onMounted(() => bindings.forEach(b => b.ref(host.value)))
onBeforeUnmount(() => bindings.forEach(b => b.ref(null)))

type Pan = 'left' | 'right' | 'up' | 'down'
const ALL: Pan[] = ['left', 'right', 'up', 'down']

function pansOf(value: string): Set<Pan> {
  if (value === 'auto' || value === 'manipulation') return new Set(ALL)
  const pans = new Set<Pan>()
  for (const token of value.split(/\s+/)) {
    if (token === 'pan-x') pans.add('left').add('right')
    else if (token === 'pan-y') pans.add('up').add('down')
    else if (token.startsWith('pan-')) pans.add(token.slice(4) as Pan)
  }
  return pans
}

function touchActionOf(pans: Set<Pan>) {
  if (pans.size === 4) return 'manipulation'
  if (pans.size === 0) return 'none'
  const axis = (a: Pan, b: Pan, both: string) =>
    pans.has(a) && pans.has(b) ? [both] : pans.has(a) ? [`pan-${a}`] : pans.has(b) ? [`pan-${b}`] : []
  return [...axis('left', 'right', 'pan-x'), ...axis('up', 'down', 'pan-y')].join(' ')
}

const touchAction = computed(() => {
  const pans = new Set(ALL)
  for (const binding of bindings) {
    const own = pansOf(String(binding.style.touchAction ?? 'auto'))
    for (const pan of ALL) if (!own.has(pan)) pans.delete(pan)
  }
  return touchActionOf(pans)
})

const style = computed(() => ({
  width: '100%',
  height: '100%',
  touchAction: touchAction.value,
  '--nvo-touch-action': touchAction.value,
}))

/** Every binding's extra listeners (scroll tracking, Safari's touchmove fallback), merged per event. */
const listeners = computed(() => {
  const merged: Record<string, (event: Event) => void> = {}
  for (const binding of bindings) {
    for (const [name, handler] of Object.entries(binding.listeners)) {
      const previous = merged[name]
      merged[name] = previous ? (event) => { previous(event); handler(event) } : handler
    }
  }
  return merged
})
</script>

<template>
  <component
    :is="as"
    ref="host"
    v-bind="listeners"
    class="nvo-gesture"
    :style="style"
    @pointerdown="(e: PointerEvent) => bindings.forEach(b => b.onPointerdown(e))"
    @pointermove="(e: PointerEvent) => bindings.forEach(b => b.onPointermove(e))"
    @pointerup="(e: PointerEvent) => bindings.forEach(b => b.onPointerup(e))"
    @pointercancel="() => bindings.forEach(b => b.onPointercancel())"
    @lostpointercapture="(e: PointerEvent) => bindings.forEach(b => b.onLostpointercapture(e))"
  >
    <slot />
  </component>
</template>
