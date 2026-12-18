<script setup lang="ts">
import { ChevronRight, Fingerprint, Plus } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { haptic } from '@/lib/clipboard'
import { unlockBiometrics, useIdentities } from '@/lib/identities'
import { identityColor } from '@/lib/identityUi'
import { LOCK_LABEL } from '@/lib/locks'
import { serverLabel } from '@/lib/api'
import AddIdentityForm from './AddIdentityForm.vue'
import UnlockIdentityForm from './UnlockIdentityForm.vue'

/**
 * The launch screen's identity list: unlock one (or every biometric one with
 * a single prompt), or add a new one. With none yet, it's the add form.
 */
const props = withDefaults(defineProps<{ initialMaster?: string }>(), { initialMaster: '' })

const { identities, lockedIdentities } = useIdentities()
const expanded = ref<string | null>(null)
const adding = ref(!identities.value.length || !!props.initialMaster)
watch(() => props.initialMaster, m => m && (adding.value = true))

const biometric = computed(() => lockedIdentities.value.filter(i => i.lock === 'biometric'))
const working = ref(false)

async function unlockAllBiometric() {
  working.value = true
  const result = await unlockBiometrics()
  working.value = false
  if (!result.ok) toast.error(result.message)
  else haptic(12)
}

function added(_id: string, imported: boolean) {
  adding.value = false
  toast.success(imported ? 'Identity imported' : 'Identity added', { description: imported ? 'Its services synced to this device.' : undefined })
}
</script>

<template>
  <div class="space-y-3">
    <template v-if="!adding">
      <button
        v-if="biometric.length > 1"
        type="button"
        class="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand font-semibold text-brand-foreground shadow-lg shadow-brand/25 transition active:scale-[0.98] disabled:opacity-70"
        :disabled="working"
        @click="unlockAllBiometric"
      >
        <Fingerprint class="size-4" /> Unlock {{ biometric.length }} with biometrics
      </button>

      <div class="divide-y overflow-hidden rounded-[1.4rem] border bg-background/90 shadow-lg shadow-black/5 dark:bg-card/80">
        <div v-for="identity in lockedIdentities" :key="identity.id">
          <button
            type="button"
            class="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-muted/60"
            :aria-expanded="expanded === identity.id"
            @click="expanded = expanded === identity.id ? null : identity.id; haptic(4)"
          >
            <span class="grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold" :style="{ background: identityColor(identity.hue, 0.68, 0.16).replace(')', ' / 0.18)'), color: identityColor(identity.hue, 0.55, 0.16) }">
              {{ identity.name.slice(0, 1).toUpperCase() }}
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate font-semibold">{{ identity.name }}</span>
              <span class="block truncate text-xs text-muted-foreground">
                {{ identity.username }} · {{ identity.serverUrl ? serverLabel(identity.serverUrl) : 'Local only' }} · {{ LOCK_LABEL[identity.lock] }}
              </span>
            </span>
            <ChevronRight class="size-4 shrink-0 text-muted-foreground transition-transform" :class="expanded === identity.id && 'rotate-90'" />
          </button>
          <div v-if="expanded === identity.id" class="border-t bg-muted/20 p-3">
            <UnlockIdentityForm :identity="identity" />
          </div>
        </div>
      </div>

      <button
        type="button"
        class="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed text-sm font-medium text-muted-foreground active:bg-muted"
        @click="adding = true"
      >
        <Plus class="size-4" /> Add identity
      </button>
    </template>

    <template v-else>
      <AddIdentityForm :initial-master="initialMaster" @added="added" />
      <button v-if="identities.length" type="button" class="w-full py-1 text-center text-sm text-muted-foreground" @click="adding = false">
        Back to identities
      </button>
    </template>
  </div>
</template>
