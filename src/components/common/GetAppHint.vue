<script setup lang="ts">
import { ChevronRight, Download, ExternalLink, Puzzle, Smartphone, X } from '@lucide/vue'
import { computed } from 'vue'
import { detectTarget, dismissHint, extensionInstalled, hintDismissed, offerFor } from '@/lib/getApp'

/**
 * Suggests the companion that fits this browser (see lib/getApp.ts).
 *
 *  - `vault`: a quiet row under the mobile service list, dismissible;
 *  - `sidebar`: the same at the foot of the desktop sidebar, dismissible;
 *  - `settings`: a permanent row in Settings, so it's still there after the
 *    hint is dismissed.
 */
const props = defineProps<{ variant: 'vault' | 'sidebar' | 'settings' }>()

const target = detectTarget()
const offer = computed(() => (target === 'extension' && extensionInstalled.value ? null : offerFor(target)))
const visible = computed(() => !!offer.value && (props.variant === 'settings' || !hintDismissed.value))
const icon = computed(() => (offer.value?.target === 'extension' ? Puzzle : Smartphone))
</script>

<template>
  <template v-if="visible && offer">
    <a
      v-if="variant === 'settings'"
      :href="offer.href"
      :target="offer.file ? undefined : '_blank'"
      :download="offer.file ? 'brulee.apk' : undefined"
      rel="noopener"
      class="flex items-center justify-between gap-4 py-3"
    >
      <span class="min-w-0">
        <span class="flex items-center gap-2 text-sm font-medium"><component :is="icon" class="size-4" /> {{ offer.title }}</span>
        <span class="mt-0.5 block text-xs text-muted-foreground">{{ offer.benefit }}</span>
      </span>
      <component :is="offer.direct ? Download : ExternalLink" class="size-4 shrink-0 text-muted-foreground" />
    </a>

    <div
      v-else
      class="group flex items-center gap-1 rounded-xl text-muted-foreground transition-colors"
      :class="variant === 'vault' ? 'mx-auto mt-6 w-fit border border-border/70 pl-3' : 'mb-2 pl-2.5 hover:bg-sidebar-accent/60 hover:text-foreground'"
      data-origin-gesture="ignore"
    >
      <a
        :href="offer.href"
        :target="offer.file ? undefined : '_blank'"
        :download="offer.file ? 'brulee.apk' : undefined"
        rel="noopener"
        class="flex min-w-0 flex-1 items-center gap-2.5 py-2 text-left"
        :title="offer.benefit"
      >
        <component :is="icon" class="size-4 shrink-0" :class="variant === 'vault' && 'text-brand'" />
        <span class="min-w-0">
          <span class="block truncate text-[13px] font-medium" :class="variant === 'vault' && 'text-foreground'">{{ variant === 'sidebar' ? offer.shortTitle : offer.title }}</span>
          <span class="block truncate text-[11px]">{{ variant === 'sidebar' ? offer.shortBenefit : offer.benefit }}</span>
        </span>
        <ChevronRight v-if="variant === 'vault'" class="size-4 shrink-0 opacity-60" />
      </a>
      <button
        type="button"
        class="grid shrink-0 place-items-center rounded-full text-muted-foreground/70 hover:text-foreground"
        :class="variant === 'vault' ? 'size-10' : 'size-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'"
        aria-label="Hide this suggestion"
        title="Hide (still in Settings)"
        @click="dismissHint"
      >
        <X class="size-3.5" />
      </button>
    </div>
  </template>
</template>
