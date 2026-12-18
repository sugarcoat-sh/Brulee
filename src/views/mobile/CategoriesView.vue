<script setup lang="ts">
import { back, gesture, useOrigin } from '@native-vue-router/core-v2'
import { ChevronLeft } from '@lucide/vue'
import { computed, ref } from 'vue'
import CategoriesPage from '@/components/categories/CategoriesPage.vue'
import GestureSurface from '@/components/common/GestureSurface.vue'
import { armHaptic, navHaptic } from '@/lib/clipboard'
import { useVault } from '@/lib/vault'
import { slideBack } from '@/scene/motions'

/** Categories as a full page. Swipe right or tap back to return. */
const props = withDefaults(defineProps<{ backLabel?: string }>(), { backLabel: 'Back' })

const origin = useOrigin()
const vault = useVault()

const gestures = [
  gesture.to
    .right()
    .navigate(ctx => (ctx.canGoBack ? back() : null))
    .onArm(armHaptic)
    .onCommit(navHaptic)
    .animate(slideBack),
]

function close() {
  navHaptic()
  return origin.perform(back(slideBack))
}

/** "Show in vault": back out to the vault with that category selected. */
async function show(key: string) {
  vault.query.value = ''
  vault.categoryFilter.value = key
  await close()
}

const scrollY = ref(0)
const titleProgress = computed(() => Math.min(1, scrollY.value / 48))
</script>

<template>
  <GestureSurface as="main" :gestures="gestures" class="relative flex h-full flex-col overflow-hidden bg-background">
    <header
      class="absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-2 pt-[env(safe-area-inset-top)] transition-colors"
      :class="titleProgress >= 1 ? 'border-b border-border/60 bg-background' : 'border-b border-transparent'"
    >
      <button type="button" class="flex h-11 items-center gap-0.5 rounded-full pr-3 pl-1 text-brand active:opacity-60" @click="close">
        <ChevronLeft class="size-6" /> {{ props.backLabel }}
      </button>
      <span class="flex-1 truncate text-center font-semibold" :style="{ opacity: titleProgress }">Categories</span>
      <span class="w-20" />
    </header>

    <div
      class="no-scrollbar flex-1 overflow-y-auto overscroll-contain"
      :style="{ '--nvo-touch-action': 'pan-y' }"
      @scroll.passive="scrollY = ($event.target as HTMLElement).scrollTop"
    >
      <div class="px-4 pt-[calc(env(safe-area-inset-top)+3.25rem)] pb-[calc(env(safe-area-inset-bottom)+3rem)]">
        <h1 class="text-[34px] leading-tight font-bold tracking-tight" :style="{ opacity: 1 - titleProgress }">Categories</h1>
        <p class="mt-1 mb-5 text-sm text-muted-foreground">
          A service can be in several categories. Searching the vault for a category’s name or any of its tags shows everything in it.
        </p>
        <CategoriesPage @show="show" />
      </div>
    </div>
  </GestureSurface>
</template>
