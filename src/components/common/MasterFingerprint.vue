<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'

/**
 * Typo check for the master password: four symbols keyed from I (see
 * fingerprint() in core/derive.ts), so they appear once I is derived.
 */
defineProps<{ glyphs: { glyph: number, hue: number }[], deriving?: boolean, empty?: boolean }>()
const GLYPHS = ['◆', '●', '▲', '■', '★', '⬢', '✚', '◗']
</script>

<template>
  <div class="flex h-6 items-center justify-center gap-2" aria-live="polite">
    <TransitionGroup name="glyph">
      <span
        v-for="(g, i) in glyphs"
        :key="`${i}-${g.glyph}-${g.hue}`"
        class="inline-block text-lg leading-none"
        aria-hidden="true"
        :style="{ color: `oklch(0.72 0.17 ${g.hue * 45 + 15})` }"
      >{{ GLYPHS[g.glyph] }}</span>
    </TransitionGroup>
    <span v-if="!glyphs.length && deriving" class="inline-flex items-center gap-1.5 text-xs text-muted-foreground/80">
      <LoaderCircle class="size-3 animate-spin" /> Deriving key…
    </span>
    <span v-else-if="!glyphs.length" class="text-xs text-muted-foreground/70">
      {{ empty ? 'Fingerprint appears after you type' : 'Fingerprint appears when you pause' }}
    </span>
  </div>
</template>

<style scoped>
.glyph-enter-active { transition: transform 260ms cubic-bezier(.2,.9,.3,1.4), opacity 200ms; }
.glyph-leave-active { transition: transform 160ms, opacity 160ms; position: absolute; }
.glyph-enter-from { transform: scale(.3) rotate(-40deg); opacity: 0; }
.glyph-leave-to { transform: scale(.3); opacity: 0; }
</style>
