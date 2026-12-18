<script setup lang="ts">
import { computed } from 'vue'
import { hueFor, initialsFor } from '@/lib/brand'
import { cn } from '@/lib/utils'

const props = withDefaults(defineProps<{
  name: string
  domain: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
  class?: string
}>(), { size: 'md' })

const style = computed(() => {
  const h = hueFor(props.domain || props.name)
  return {
    background: `linear-gradient(135deg, oklch(0.72 0.16 ${h}), oklch(0.52 0.19 ${(h + 40) % 360}))`,
    boxShadow: `0 6px 18px -8px oklch(0.55 0.2 ${h} / 0.8), inset 0 1px 0 rgb(255 255 255 / 0.25)`,
  }
})

const sizes = {
  sm: 'size-8 rounded-lg text-[11px]',
  md: 'size-11 rounded-xl text-sm',
  lg: 'size-14 rounded-2xl text-lg',
  xl: 'size-20 rounded-[1.6rem] text-2xl',
}
</script>

<template>
  <div
    :class="cn('grid shrink-0 place-items-center font-semibold tracking-tight text-white select-none', sizes[size], props.class)"
    :style="style"
    aria-hidden="true"
  >
    {{ initialsFor(name) }}
  </div>
</template>
