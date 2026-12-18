<script setup lang="ts" generic="T extends string">
import type { Component } from 'vue'
import { computed } from 'vue'
import { haptic } from '@/lib/clipboard'
import { cn } from '@/lib/utils'

/**
 * Rounded segmented control with a sliding pill, the same pattern as the
 * launch screen's Generate | Sign in switch. Equal-width segments, so the pill
 * only ever translates.
 */
const model = defineModel<T>({ required: true })
const props = withDefaults(defineProps<{
  options: readonly { value: T, label?: string, icon?: Component, ariaLabel?: string }[]
  size?: 'sm' | 'md'
  class?: string
}>(), { size: 'md' })

const index = computed(() => Math.max(0, props.options.findIndex(o => o.value === model.value)))

function select(value: T) {
  if (value === model.value) return
  haptic(6)
  model.value = value
}
</script>

<template>
  <div
    role="radiogroup"
    :class="cn('relative grid rounded-xl bg-muted p-1 font-medium', size === 'sm' ? 'text-xs' : 'text-sm', props.class)"
    :style="{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }"
  >
    <span
      class="absolute inset-y-1 left-1 rounded-lg bg-background shadow-sm transition-transform duration-300 ease-[cubic-bezier(.2,1.1,.3,1)] dark:bg-card"
      :style="{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${index * 100}%)` }"
      aria-hidden="true"
    />
    <button
      v-for="o in options"
      :key="o.value"
      type="button"
      role="radio"
      :aria-checked="o.value === model"
      :aria-label="o.ariaLabel"
      :class="cn(
        'relative z-10 flex items-center justify-center gap-1.5 rounded-lg transition-colors [&_svg]:size-4',
        size === 'sm' ? 'h-7 px-2.5' : 'h-8 px-3',
        o.value === model ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
      )"
      @click="select(o.value)"
    >
      <component :is="o.icon" v-if="o.icon" />
      <span v-if="o.label">{{ o.label }}</span>
    </button>
  </div>
</template>
