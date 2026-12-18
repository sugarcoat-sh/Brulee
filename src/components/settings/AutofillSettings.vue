<script setup lang="ts">
import { KeyRound } from '@lucide/vue'
import { useDocumentVisibility } from '@vueuse/core'
import { ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import type { NativeCapabilities } from '@/lib/native'
import { isNative, loadCapabilities, openAutofillSettings } from '@/lib/native'

/**
 * Password autofill (native apps only). Each identity fills the way it's
 * locked: no lock fills at once, PIN / biometrics / master ask first.
 */
const caps = ref<NativeCapabilities | null>(null)
const refresh = async () => (caps.value = await loadCapabilities())
void refresh()
// Coming back from the system settings: re-read whether we're the provider now.
watch(useDocumentVisibility(), v => v === 'visible' && void refresh())
</script>

<template>
  <div v-if="isNative && caps?.autofill" class="flex items-center justify-between gap-4 py-3">
    <div class="min-w-0">
      <div class="flex items-center gap-2 text-sm font-medium"><KeyRound class="size-4" /> Password autofill</div>
      <p class="text-xs text-muted-foreground">
        <template v-if="caps.autofillEnabled">Brulee fills passwords in apps and browsers.</template>
        <template v-else-if="caps.platform === 'ios'">Turn on Brulee in Settings → General → AutoFill &amp; Passwords.</template>
        <template v-else>Fill passwords in other apps and browsers.</template>
        Identities fill the way they’re locked.
      </p>
    </div>
    <Button v-if="!caps.autofillEnabled" size="sm" variant="outline" @click="openAutofillSettings()">
      Turn on
    </Button>
  </div>
</template>
