<script setup lang="ts">
import { back, forward, gesture, originView, useOrigin } from '@native-vue-router/core-v2'
import GestureSurface from '@/components/common/GestureSurface.vue'
import { ChevronRight, Hash, Lock, ShieldCheck } from '@lucide/vue'
import AppMark from '@/components/common/AppMark.vue'
import SecuritySettings from '@/components/settings/SecuritySettings.vue'
import IdentitySettings from '@/components/settings/IdentitySettings.vue'
import { useIdentities } from '@/lib/identities'
import { armHaptic, navHaptic } from '@/lib/clipboard'
import { useVault } from '@/lib/vault'
import { DRAWER_DISTANCE, DRAWER_WIDTH, drawerClose, slideIn } from '@/scene/motions'
import CategoriesView from './CategoriesView.vue'
import { lockVault } from '@/scene/scene'

/**
 * Connected partial drawer. The vault stays visible (exposed + inert) to the
 * right; swipe left anywhere or tap the vault sliver to close.
 */
const origin = useOrigin()
const vault = useVault()
const { hasLockable } = useIdentities()

const gestures = [
  gesture.to
    .left({ distance: DRAWER_DISTANCE })
    .navigate(ctx => (ctx.canGoBack ? back() : null))
    .onArm(armHaptic)
    .onCommit(navHaptic)
    .animate(drawerClose),
]

function openCategories() {
  navHaptic()
  void origin.perform(forward(originView(CategoriesView, { backLabel: 'Settings' }, { key: 'categories', name: 'Categories' }), slideIn))
}

function close() {
  navHaptic()
  void origin.perform(back(drawerClose))
}
</script>

<template>
  <GestureSurface as="main" :gestures="gestures" class="flex h-full select-none">
    <!--
      Floating drawer: the panel is a rounded card inset below the status bar,
      on a margin in the page background colour. iOS paints the status bar in
      that same colour, so the bar becomes part of the frame instead of a band
      that doesn't match the drawer.
    -->
    <aside
      class="flex h-full shrink-0 flex-col bg-background pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 pl-2"
      :style="{ width: `${DRAWER_WIDTH * 100}%` }"
    >
      <div class="drawer-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-[1.75rem] border bg-sidebar">
      <div class="no-scrollbar flex-1 overflow-y-auto px-4 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div class="flex items-center gap-3">
          <AppMark class="size-12" />
          <div>
            <h1 class="text-lg font-semibold">Brulee</h1>
            <p class="text-xs text-muted-foreground">{{ vault.counts.value.all }} services · local-first</p>
          </div>
        </div>

        <div class="mt-5 flex gap-3 rounded-2xl bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
          <ShieldCheck class="size-4 shrink-0" />
          <p>Passwords are derived on this device from each identity’s master password. Only encrypted service lists, 2FA keys and notes are synced.</p>
        </div>

        <h2 class="mt-8 mb-3 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Identities & sync</h2>
        <IdentitySettings />

        <button type="button" class="mt-8 flex w-full items-center gap-3 rounded-2xl border bg-background/60 px-3 py-3 text-left active:scale-[0.98]" @click="openCategories">
          <span class="grid size-9 place-items-center rounded-xl bg-brand/10 text-brand"><Hash class="size-4" /></span>
          <span class="flex-1">
            <span class="block text-sm font-medium">Categories</span>
            <span class="block text-xs text-muted-foreground">{{ vault.categoryGroups.value.length ? `${vault.categoryGroups.value.length} categories · names, tags, services` : 'Group services and search them by tag' }}</span>
          </span>
          <ChevronRight class="size-4 text-muted-foreground" />
        </button>

        <h2 class="mt-8 mb-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">App</h2>
        <SecuritySettings />

        <button
          v-if="hasLockable"
          type="button"
          class="mt-8 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-foreground font-semibold text-background active:scale-[0.98]"
          @click="lockVault"
        >
          <Lock class="size-4" /> Lock identities
        </button>
        <p class="mt-4 text-center text-[11px] text-muted-foreground">Brulee concept · v0.1.0</p>
      </div>
      </div>
    </aside>
    <!-- Tap the exposed vault to close -->
    <button type="button" class="h-full flex-1" aria-label="Close settings" @click="close" />
  </GestureSurface>
</template>

<style scoped>
.drawer-card {
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.04), 0 12px 32px -8px rgb(0 0 0 / 0.12);
}
.dark .drawer-card {
  box-shadow: 0 12px 32px -8px rgb(0 0 0 / 0.6);
}
</style>
