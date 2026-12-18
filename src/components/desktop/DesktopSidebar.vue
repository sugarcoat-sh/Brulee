<script setup lang="ts">
import { useIdentities } from '@/lib/identities'
import { Fingerprint, Hash, KeyRound, Layers, Lock, Plus, Settings, Star, TimerReset } from '@lucide/vue'
import AppMark from '@/components/common/AppMark.vue'
import GetAppHint from '@/components/common/GetAppHint.vue'
import SyncPill from '@/components/common/SyncPill.vue'
import IdentityChips from '@/components/identity/IdentityChips.vue'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import type { VaultFilter } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useVault } from '@/lib/vault'

const emit = defineEmits<{ add: [], settings: [], lock: [], categories: [], vault: [] }>()
const vault = useVault()

const nav: { id: VaultFilter, label: string, icon: typeof Layers, key: string }[] = [
  { id: 'all', label: 'All services', icon: Layers, key: '1' },
  { id: 'favorites', label: 'Favourites', icon: Star, key: '2' },
  { id: 'password', label: 'Passwords', icon: KeyRound, key: '3' },
  { id: 'otp', label: '2FA codes', icon: TimerReset, key: '4' },
  { id: 'passkey', label: 'Passkeys', icon: Fingerprint, key: '5' },
]
const { hasLockable } = useIdentities()

function toggleCategory(key: string) {
  vault.categoryFilter.value = vault.categoryFilter.value === key ? null : key
  emit('vault')
}
</script>

<template>
  <aside class="flex h-full flex-col bg-sidebar px-3 pt-4 pb-3">
    <div class="flex items-center gap-2.5 px-2">
      <AppMark class="size-8" />
      <span class="text-[15px] font-semibold tracking-tight">Brulee</span>
    </div>

    <Button class="mt-5 h-9 justify-between bg-brand text-brand-foreground hover:bg-brand/90" @click="$emit('add')">
      <span class="flex items-center gap-2"><Plus /> New service</span>
      <Kbd class="bg-white/15 text-inherit">N</Kbd>
    </Button>

    <nav class="mt-5 space-y-0.5">
      <button
        v-for="item in nav"
        :key="item.id"
        type="button"
        :class="cn(
          'group flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors',
          vault.filter.value === item.id ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
        )"
        @click="vault.filter.value = item.id; emit('vault')"
      >
        <component :is="item.icon" class="size-4" />
        <span class="flex-1 text-left">{{ item.label }}</span>
        <span class="text-xs tabular-nums opacity-60 group-hover:hidden">{{ vault.counts.value[item.id] }}</span>
        <Kbd class="hidden group-hover:inline-flex">⌥{{ item.key }}</Kbd>
      </button>
    </nav>

    <div class="mt-6 mb-1.5 flex items-center justify-between pr-1 pl-2.5">
      <p class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Categories</p>
      <button type="button" class="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground" @click="$emit('categories')">
        Edit
      </button>
    </div>
    <nav v-if="vault.categoryGroups.value.length" class="max-h-56 shrink-0 space-y-0.5 overflow-y-auto">
      <button
        v-for="group in vault.categoryGroups.value"
        :key="group.key"
        type="button"
        :title="group.tags.length ? group.tags.map(t => `#${t}`).join(' ') : undefined"
        :aria-pressed="vault.categoryFilter.value === group.key"
        :class="cn(
          'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors',
          vault.categoryFilter.value === group.key ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
        )"
        @click="toggleCategory(group.key)"
      >
        <Hash class="size-3.5" />
        <span class="flex-1 truncate text-left">{{ group.name }}</span>
        <span class="text-xs tabular-nums opacity-60">{{ vault.categoryCounts.value[group.key] ?? 0 }}</span>
      </button>
    </nav>
    <button v-else type="button" class="mx-2.5 text-left text-xs text-muted-foreground hover:text-foreground" @click="$emit('categories')">
      Group services and search them by tag →
    </button>

    <p class="mt-6 mb-1.5 px-2.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Identities</p>
    <IdentityChips vertical class="min-h-0 overflow-y-auto" />

    <div class="mt-auto space-y-1 pt-4">
      <GetAppHint variant="sidebar" />
      <div class="mb-2 rounded-xl border bg-background/60 p-3">
        <p class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Local-first</p>
        <p class="mt-1 text-xs text-muted-foreground">Works offline. Changes sync when a connection is available.</p>
        <SyncPill class="mt-2 w-full justify-start" />
      </div>
      <button type="button" class="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground" @click="$emit('settings')">
        <Settings class="size-4" /><span class="flex-1 text-left">Settings</span><Kbd>,</Kbd>
      </button>
      <button v-if="hasLockable" type="button" class="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground" @click="$emit('lock')">
        <Lock class="size-4" /><span class="flex-1 text-left">Lock</span><Kbd>L</Kbd>
      </button>
    </div>
  </aside>
</template>
