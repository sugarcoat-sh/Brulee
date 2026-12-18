<script setup lang="ts">
import { Fingerprint, KeyRound, TimerReset } from '@lucide/vue'
import type { MethodKind } from '@/lib/types'

defineProps<{ kind: MethodKind }>()

const icons = { password: KeyRound, otp: TimerReset, passkey: Fingerprint }
</script>

<template>
  <component :is="icons[kind]" />
</template>
