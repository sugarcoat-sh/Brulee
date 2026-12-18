<script setup lang="ts">
import { computed } from 'vue'
import { useNow } from '@/composables/useNow'

/**
 * Countdown ring for a TOTP period. The sweep is a CSS animation whose
 * negative delay aligns it with wall-clock time, so it stays smooth without
 * re-rendering every frame.
 */
const props = withDefaults(defineProps<{ period: number, size?: number, stroke?: number }>(), {
  size: 22,
  stroke: 2.5,
})

const now = useNow()
const r = computed(() => (props.size - props.stroke) / 2)
const circumference = computed(() => 2 * Math.PI * r.value)
const delay = `-${Date.now() % (props.period * 1000)}ms`
const remaining = computed(() => props.period - Math.floor((now.value / 1000) % props.period))
const urgent = computed(() => remaining.value <= 5)
</script>

<template>
  <svg
    :width="size"
    :height="size"
    :viewBox="`0 0 ${size} ${size}`"
    class="-rotate-90 shrink-0 transition-colors duration-300"
    :class="urgent ? 'text-rose-500' : 'text-brand'"
    role="img"
    :aria-label="`${remaining} seconds remaining`"
  >
    <circle :cx="size / 2" :cy="size / 2" :r="r" fill="none" stroke="currentColor" :stroke-width="stroke" opacity="0.18" />
    <circle
      class="otp-sweep"
      :cx="size / 2"
      :cy="size / 2"
      :r="r"
      fill="none"
      stroke="currentColor"
      :stroke-width="stroke"
      stroke-linecap="round"
      :stroke-dasharray="circumference"
      :style="{
        '--c': `${circumference}px`,
        'animationDuration': `${period}s`,
        'animationDelay': delay,
      }"
    />
  </svg>
</template>

<style scoped>
.otp-sweep {
  animation-name: otp-sweep;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
}

@keyframes otp-sweep {
  from { stroke-dashoffset: 0; }
  to { stroke-dashoffset: var(--c); }
}

@media (prefers-reduced-motion: reduce) {
  .otp-sweep { animation: none; }
}
</style>
