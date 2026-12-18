<script setup lang="ts">
import { Minus, Plus, RotateCw, TriangleAlert } from '@lucide/vue'
import { computed } from 'vue'
import type { Preset } from '@core/derive'
import { PRESETS } from '@core/derive'
import Segmented from '@/components/common/Segmented.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { ServiceAdvanced } from '@/lib/types'
import { useVault } from '@/lib/vault'

/**
 * Edits a service's password rule. Deliberately small (a few presets, fixed
 * lengths, a counter) so a signed-out user can reproduce any password from
 * memory. Used for a saved service (v-model is written straight to the vault
 * by the parent), inside the add form, and — `compact`, without the preview
 * and name override — in the signed-out generator.
 */
const model = defineModel<ServiceAdvanced>({ required: true })
const props = withDefaults(defineProps<{ domain: string, identityId?: string | null, showWarning?: boolean, compact?: boolean }>(), {
  identityId: null,
  showWarning: true,
  compact: false,
})

const vault = useVault()

const PRESET_OPTIONS = (Object.keys(PRESETS) as Preset[]).map(value => ({ value, label: PRESETS[value].label }))
const lengthOptions = computed(() => PRESETS[model.value.preset].lengths.map(n => ({ value: String(n), label: String(n) })))

function set<K extends keyof ServiceAdvanced>(key: K, value: ServiceAdvanced[K]) {
  model.value = { ...model.value, [key]: value }
}

function setPreset(preset: Preset) {
  const { lengths, defaultLength } = PRESETS[preset]
  model.value = { ...model.value, preset, length: (lengths as readonly number[]).includes(model.value.length) ? model.value.length : defaultLength }
}

/** Previewed under the identity that owns (or will own) the service. */
const preview = computed(() => (props.identityId ? vault.passwordFor({ domain: props.domain, advanced: model.value }, props.identityId) : ''))
</script>

<template>
  <div class="space-y-5">
    <p v-if="showWarning && !compact" class="flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
      <TriangleAlert class="mt-px size-3.5 shrink-0" />
      Changing any of these produces a different password. Update it on {{ domain || 'the site' }} afterwards.
    </p>

    <div v-if="!compact && identityId" class="rounded-xl bg-muted/50 px-3 py-2.5 font-mono text-sm break-all">
      <span class="mr-2 font-sans text-xs text-muted-foreground">Preview</span>
      <span>{{ preview || 'Deriving…' }}</span>
    </div>

    <div class="flex items-center justify-between gap-4">
      <div>
        <Label for="legacy">Legacy v0</Label>
        <p class="text-xs text-muted-foreground">For passwords made with the old hashpass.online.</p>
      </div>
      <Switch id="legacy" :model-value="model.legacy" @update:model-value="v => set('legacy', v)" />
    </div>
    <p v-if="model.legacy" class="-mt-2 flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
      <TriangleAlert class="mt-px size-3.5 shrink-0" />
      Legacy passwords use a fast hash, so if this site leaks it your master password is much cheaper to crack. Rotate to a v1 password when you can.
    </p>

    <template v-if="!model.legacy">
      <div class="space-y-2">
        <Label>Characters</Label>
        <Segmented :model-value="model.preset" :options="PRESET_OPTIONS" size="sm" @update:model-value="setPreset" />
      </div>

      <div class="space-y-2">
        <Label>Length</Label>
        <Segmented
          :model-value="String(model.length)"
          :options="lengthOptions"
          size="sm"
          @update:model-value="(v: string) => set('length', Number(v))"
        />
      </div>

      <div class="flex items-center justify-between gap-4">
        <div>
          <Label>Counter</Label>
          <p class="text-xs text-muted-foreground">Bump to rotate without changing your master password.</p>
        </div>
        <div class="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" aria-label="Previous counter" :disabled="model.counter <= 1" @click="set('counter', model.counter - 1)">
            <Minus />
          </Button>
          <span class="w-8 text-center font-mono text-sm tabular-nums">{{ model.counter }}</span>
          <Button variant="outline" size="icon-sm" aria-label="Next counter" @click="set('counter', model.counter + 1)">
            <Plus />
          </Button>
        </div>
      </div>
    </template>

    <div v-if="!compact" class="space-y-1.5">
      <Label for="derive-domain">{{ model.legacy ? 'Legacy service name' : 'Derive from name' }}</Label>
      <Input
        id="derive-domain"
        :model-value="model.derivationDomain"
        :placeholder="domain || 'example.com'"
        autocapitalize="off"
        spellcheck="false"
        @update:model-value="v => set('derivationDomain', String(v))"
      />
      <p class="text-xs text-muted-foreground">
        {{ model.legacy
          ? 'Exactly what you typed into hashpass.online for this site (case doesn’t matter, spaces do).'
          : 'Share one password across related domains, e.g. live.com → outlook.com.' }}
      </p>
    </div>

    <Button v-if="showWarning && !compact && !model.legacy" variant="outline" class="w-full" @click="set('counter', model.counter + 1)">
      <RotateCw /> Rotate password now
    </Button>
  </div>
</template>
