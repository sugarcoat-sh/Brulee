<script setup lang="ts">
import DesktopShell from '@/components/desktop/DesktopShell.vue'
import MobileVault from '@/components/mobile/MobileVault.vue'
import { isDesktop } from '@/composables/useLayout'
import { useIdentities } from '@/lib/identities'
import LockView from './LockView.vue'

const { anyOpen } = useIdentities()

/**
 * Root scene view: the launch screen until an identity is open, then the vault. Desktop is a single keyboard-first surface;
 * mobile is the origin of every gesture-driven push (detail, add, settings).
 */
</script>

<template>
  <LockView v-if="!anyOpen" />
  <DesktopShell v-else-if="isDesktop" />
  <MobileVault v-else />
</template>
