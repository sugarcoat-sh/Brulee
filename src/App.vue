<script setup lang="ts">
import { OriginScene } from '@native-vue-router/core-v2'
import '@native-vue-router/core-v2/style.css'
import { useColorMode } from '@vueuse/core'
import { computed, watchEffect } from 'vue'
import 'vue-sonner/style.css'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { isDesktop } from '@/composables/useLayout'
import { useIdentityAutoLock } from '@/composables/useAutoForget'
import IdentityDialogs from '@/components/identity/IdentityDialogs.vue'
import { lock } from '@/lib/identities'
import { useVault } from '@/lib/vault'
import { lockVault, scene, sceneId } from '@/scene/scene'

const vault = useVault()
const mode = useColorMode({ storageKey: 'brulee.theme', initialValue: 'auto' })
const theme = computed(() => (mode.state.value === 'auto' ? mode.system.value : mode.state.value) as 'light' | 'dark')

// Browser chrome follows the app's theme, not only the system's.
watchEffect(() => {
  const color = theme.value === 'dark' ? '#09090b' : '#ffffff'
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta => meta.setAttribute('content', color))
})

// Per-identity auto-lock. Once nothing is open, tear down every view too.
useIdentityAutoLock(lock, (anyOpen) => {
  if (anyOpen) vault.forgetCaches()
  else void lockVault()
})
</script>

<template>
  <TooltipProvider :delay-duration="400">
    <div class="app-shell">
      <OriginScene :key="sceneId" :scene="scene" />
    </div>
    <IdentityDialogs />
    <Toaster :theme="theme" :position="isDesktop ? 'bottom-right' : 'top-center'" :offset="isDesktop ? undefined : { top: 'calc(env(safe-area-inset-top) + 8px)' }" rich-colors />
  </TooltipProvider>
</template>

<style>
html,
body,
#app {
  width: 100%;
  height: 100%;
  margin: 0;
  overflow: hidden;
}

/*
 * Pinned to the screen. --app-height is only set by lib/iosStandalone.ts when
 * iOS reports a viewport shorter than the screen it actually draws on.
 */
.app-shell {
  position: fixed;
  inset: 0 0 auto;
  height: var(--app-height, 100%);
  overflow: hidden;
}
</style>
