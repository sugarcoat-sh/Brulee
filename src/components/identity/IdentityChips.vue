<script setup lang="ts">
import { Lock, Plus } from '@lucide/vue'
import { haptic } from '@/lib/clipboard'
import { useIdentities } from '@/lib/identities'
import { identityColor, identityUi } from '@/lib/identityUi'
import type { IdentityMeta } from '@/lib/store'
import { isOpen } from '@/lib/store'
import { cn } from '@/lib/utils'
import { useVault } from '@/lib/vault'

/**
 * Every identity on this device: tap an open one to show only its services
 * (again for all), a locked one to unlock it, + to add another.
 */
withDefaults(defineProps<{ vertical?: boolean }>(), { vertical: false })
const { identities } = useIdentities()
const vault = useVault()

function select(identity: IdentityMeta) {
  haptic(6)
  if (!isOpen(identity.id)) {
    identityUi.unlock = identity.id
    return
  }
  vault.identityFilter.value = vault.identityFilter.value === identity.id ? null : identity.id
}
</script>

<template>
  <div :class="cn(vertical ? 'space-y-0.5' : 'no-scrollbar flex gap-1.5 overflow-x-auto')">
    <button
      v-for="identity in identities"
      :key="identity.id"
      type="button"
      :class="cn(
        'flex shrink-0 items-center gap-2 text-sm transition active:scale-[0.97]',
        vertical ? 'h-8 w-full rounded-lg px-2.5 hover:bg-sidebar-accent/60' : 'h-8 rounded-full border px-3',
        vault.identityFilter.value === identity.id && (vertical ? 'bg-sidebar-accent font-medium' : 'border-transparent bg-foreground text-background'),
        !isOpen(identity.id) && 'text-muted-foreground',
      )"
      :aria-pressed="vault.identityFilter.value === identity.id"
      :title="isOpen(identity.id) ? `Show only ${identity.name}` : `Unlock ${identity.name}`"
      @click="select(identity)"
    >
      <span class="size-2 shrink-0 rounded-full" :style="{ background: identityColor(identity.hue) }" />
      <span class="truncate" :class="vertical && 'flex-1 text-left'">{{ identity.name }}</span>
      <Lock v-if="!isOpen(identity.id)" class="size-3 shrink-0" />
    </button>
    <button
      type="button"
      :class="cn(
        'flex shrink-0 items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground active:scale-[0.97]',
        vertical ? 'h-8 w-full rounded-lg px-2.5 hover:bg-sidebar-accent/60' : 'h-8 rounded-full border border-dashed px-3',
      )"
      @click="identityUi.add = true"
    >
      <Plus class="size-3.5" /> {{ vertical ? 'Add identity' : 'Identity' }}
    </button>
  </div>
</template>
