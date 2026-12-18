<script setup lang="ts">
import { useColorMode } from '@vueuse/core'
import { CircleHelp, ExternalLink, Monitor, Moon, Sun } from '@lucide/vue'
import { computed } from 'vue'
import Segmented from '@/components/common/Segmented.vue'
import GetAppHint from '@/components/common/GetAppHint.vue'
import AutofillSettings from '@/components/settings/AutofillSettings.vue'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { preferences } from '@/lib/clipboard'
import { faqUrl } from '@/lib/faq'

/** App preferences. Locks and auto-lock are per identity (Identities). */
const { store: theme } = useColorMode({ storageKey: 'brulee.theme' })

const clipboard = computed({
  get: () => String(preferences.value.clipboardClearSeconds),
  set: v => (preferences.value.clipboardClearSeconds = Number(v)),
})
</script>

<template>
  <div class="space-y-1">
    <AutofillSettings />

    <div class="flex items-center justify-between gap-4 py-3">
      <div>
        <Label>Clear clipboard</Label>
        <p class="text-xs text-muted-foreground">Wipe copied secrets automatically.</p>
      </div>
      <Select v-model="clipboard">
        <SelectTrigger class="w-32"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="15">15 seconds</SelectItem>
          <SelectItem value="30">30 seconds</SelectItem>
          <SelectItem value="90">90 seconds</SelectItem>
          <SelectItem value="0">Never</SelectItem>
        </SelectContent>
      </Select>
    </div>

    <div class="flex items-center justify-between gap-4 py-3">
      <div>
        <Label for="haptics">Haptic feedback</Label>
        <p class="text-xs text-muted-foreground">Vibrate on copy and gestures (Android).</p>
      </div>
      <Switch id="haptics" v-model="preferences.haptics" />
    </div>

    <div class="flex items-center justify-between gap-4 py-3">
      <Label>Appearance</Label>
      <Segmented
        v-model="theme"
        :options="[{ value: 'light', icon: Sun, ariaLabel: 'Light' }, { value: 'auto', icon: Monitor, ariaLabel: 'System' }, { value: 'dark', icon: Moon, ariaLabel: 'Dark' }]"
        size="sm"
        class="w-32 shrink-0"
      />
    </div>

    <a :href="faqUrl()" target="_blank" rel="noopener" class="flex items-center justify-between gap-4 py-3">
      <span class="flex items-center gap-2 text-sm font-medium"><CircleHelp class="size-4" /> Help &amp; FAQ</span>
      <ExternalLink class="size-4 text-muted-foreground" />
    </a>

    <GetAppHint variant="settings" />

  </div>
</template>
