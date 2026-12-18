<script setup lang="ts">
import { useColorMode } from '@vueuse/core'
import { Hash, KeyRound, Lock, Moon, Plus, RefreshCw, Settings, TimerReset } from '@lucide/vue'
import ServiceAvatar from '@/components/common/ServiceAvatar.vue'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from '@/components/ui/command'
import { useSync } from '@/lib/sync'
import type { Service } from '@/lib/types'
import { useVault } from '@/lib/vault'
import { lockVault } from '@/scene/scene'

const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{
  'select': [id: string]
  'add': []
  'settings': []
  'categories': []
  'vault': []
  'copy-password': [service: Service]
  'copy-code': [service: Service]
}>()

const vault = useVault()
const sync = useSync()
const { store: theme } = useColorMode({ storageKey: 'brulee.theme' })

function run(fn: () => void) {
  open.value = false
  fn()
}

const has = (s: Service, kind: 'password' | 'otp') => s.methods.some(m => m.kind === kind)
/** Category names and tags, so "photos" finds services by their category's tags. */
const terms = (s: Service) => vault.categoriesOf(s).flatMap(g => [g.name, ...g.tags]).join(' ')
</script>

<template>
  <CommandDialog v-model:open="open" title="Command palette" description="Search services and actions">
    <CommandInput placeholder="Search services, copy a password, run an action…" />
    <CommandList class="max-h-[420px]">
      <CommandEmpty>Nothing found.</CommandEmpty>

      <CommandGroup heading="Services">
        <CommandItem
          v-for="s in vault.services.value"
          :key="s.id"
          :value="`open ${s.name} ${s.domain} ${terms(s)}`"
          @select="run(() => emit('select', s.id))"
        >
          <ServiceAvatar :name="s.name" :domain="s.domain" size="sm" class="size-6 rounded-md text-[9px]" />
          <span>{{ s.name }}</span>
          <span class="text-xs text-muted-foreground">{{ s.domain }}</span>
        </CommandItem>
      </CommandGroup>

      <template v-if="vault.categoryGroups.value.length">
        <CommandSeparator />
        <CommandGroup heading="Categories">
          <CommandItem
            v-for="g in vault.categoryGroups.value"
            :key="g.key"
            :value="`category show ${g.name} ${g.tags.join(' ')}`"
            @select="run(() => { vault.query.value = ''; vault.categoryFilter.value = g.key; emit('vault') })"
          >
            <Hash /> Show {{ g.name }}
            <span v-if="g.tags.length" class="truncate text-xs text-muted-foreground">{{ g.tags.map(t => `#${t}`).join(' ') }}</span>
          </CommandItem>
        </CommandGroup>
      </template>

      <CommandSeparator />
      <CommandGroup heading="Quick copy">
        <template v-for="s in vault.services.value" :key="s.id">
          <CommandItem v-if="has(s, 'password')" :value="`copy password ${s.name} ${s.domain}`" @select="run(() => emit('copy-password', s))">
            <KeyRound /> Copy password · {{ s.name }}
          </CommandItem>
          <CommandItem v-if="has(s, 'otp')" :value="`copy code 2fa otp ${s.name} ${s.domain}`" @select="run(() => emit('copy-code', s))">
            <TimerReset /> Copy 2FA code · {{ s.name }}
          </CommandItem>
        </template>
      </CommandGroup>

      <CommandSeparator />
      <CommandGroup heading="Actions">
        <CommandItem value="new service add" @select="run(() => emit('add'))">
          <Plus /> New service <CommandShortcut>N</CommandShortcut>
        </CommandItem>
        <CommandItem value="manage categories tags edit" @select="run(() => emit('categories'))">
          <Hash /> Manage categories
        </CommandItem>
        <CommandItem value="sync now" @select="run(() => sync.syncNow())">
          <RefreshCw /> Sync now
        </CommandItem>
        <CommandItem value="settings preferences server" @select="run(() => emit('settings'))">
          <Settings /> Settings <CommandShortcut>,</CommandShortcut>
        </CommandItem>
        <CommandItem value="toggle theme dark light" @select="run(() => (theme = theme === 'dark' ? 'light' : 'dark'))">
          <Moon /> Toggle dark mode
        </CommandItem>
        <CommandItem value="lock vault" @select="run(lockVault)">
          <Lock /> Lock vault <CommandShortcut>L</CommandShortcut>
        </CommandItem>
      </CommandGroup>
    </CommandList>
  </CommandDialog>
</template>
