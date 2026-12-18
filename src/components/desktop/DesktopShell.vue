<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { Command, Copy, ExternalLink, EllipsisVertical, KeyRound, Plus, Search, Star, TimerReset, Trash2, User, X } from '@lucide/vue'
import { computed, nextTick, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import ServiceAvatar from '@/components/common/ServiceAvatar.vue'
import ServiceDetail from '@/components/service/ServiceDetail.vue'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useNow } from '@/composables/useNow'
import { siteUrl } from '@/lib/brand'
import { copySecret } from '@/lib/clipboard'
import { timeAgo } from '@/lib/format'
import { useSync } from '@/lib/sync'
import type { Service, VaultFilter } from '@/lib/types'
import { useVault } from '@/lib/vault'
import { lockVault } from '@/scene/scene'
import CategoriesPage from '@/components/categories/CategoriesPage.vue'
import CommandPalette from './CommandPalette.vue'
import DesktopSidebar from './DesktopSidebar.vue'
import NewServiceDialog from './NewServiceDialog.vue'
import ServiceListItem from './ServiceListItem.vue'
import SettingsDialog from './SettingsDialog.vue'

const vault = useVault()
const sync = useSync()
const now = useNow()

const selectedId = ref<string | null>(vault.visible.value[0]?.id ?? null)
const selected = computed(() => (selectedId.value ? vault.byId(selectedId.value) : undefined))
const paletteOpen = ref(false)
const addOpen = ref(false)
const settingsOpen = ref(false)
function openSettings() {
  settingsOpen.value = true
}

/** The main area: the vault (list + detail) or the Categories page. */
const page = ref<'vault' | 'categories'>('vault')
function showCategory(key: string | null) {
  vault.query.value = ''
  vault.categoryFilter.value = key
  page.value = 'vault'
}
const searchEl = ref<HTMLInputElement>()
const listEl = ref<HTMLElement>()
const detail = ref<InstanceType<typeof ServiceDetail>>()

// Keep a valid selection as the filter/search narrows the list.
watch(vault.visible, (list) => {
  if (!list.some(s => s.id === selectedId.value)) selectedId.value = list[0]?.id ?? null
})

function select(id: string | null) {
  page.value = 'vault'
  selectedId.value = id
  nextTick(() => listEl.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }))
}

function step(delta: number) {
  const list = vault.visible.value
  if (!list.length) return
  const i = list.findIndex(s => s.id === selectedId.value)
  select(list[Math.min(list.length - 1, Math.max(0, i + delta))]!.id)
}

/* ---------------- actions ---------------- */

function copyPassword(service = selected.value) {
  const method = service && vault.firstOf(service, 'password')
  if (!service || !method) return toast.error('No password for this service')
  vault.markUsed(service.id)
  void copySecret(vault.passwordAsync(service), 'Password')
}
function copyUsername(service = selected.value) {
  const method = service?.methods.find(m => m.kind !== 'otp')
  if (!method || !('username' in method)) return
  void copySecret(method.username, 'Username', method.username)
}
function copyCode(service = selected.value) {
  const method = service && vault.firstOf(service, 'otp')
  if (!service || !method) return toast.error('No 2FA code for this service')
  vault.markUsed(service.id)
  void copySecret(vault.codeFor(method, now.value), 'Code', service.name)
}
function remove(service = selected.value) {
  if (!service) return
  const removed = vault.removeService(service.id)
  if (!removed) return
  toast(`${service.name} deleted`, {
    action: { label: 'Undo', onClick: () => { vault.restoreService(removed); select(removed.service.id) } },
  })
}
function created(service: Service) {
  vault.query.value = ''
  vault.filter.value = 'all'
  if (vault.categoryFilter.value && !vault.categoriesOf(service).some(g => g.key === vault.categoryFilter.value)) vault.categoryFilter.value = null
  nextTick(() => select(service.id))
  toast.success(`${service.name} added`, { description: 'Encrypted and queued for sync.' })
}

/* ---------------- inline rename ---------------- */

const renaming = ref(false)
const nameDraft = ref('')
const nameInput = ref<HTMLInputElement>()
function startRename() {
  if (!selected.value) return
  nameDraft.value = selected.value.name
  renaming.value = true
  nextTick(() => nameInput.value?.select())
}
function saveRename() {
  if (selected.value && nameDraft.value.trim()) vault.updateService(selected.value.id, { name: nameDraft.value.trim() })
  renaming.value = false
}

/* ---------------- keyboard ---------------- */

const filterKeys: Record<string, VaultFilter> = { 1: 'all', 2: 'favorites', 3: 'password', 4: 'otp', 5: 'passkey' }
const dialogOpen = computed(() => paletteOpen.value || addOpen.value || settingsOpen.value)

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  const mod = e.metaKey || e.ctrlKey
  if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    paletteOpen.value = !paletteOpen.value
    return
  }
  if (dialogOpen.value) return
  if (page.value === 'categories') {
    if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input, textarea')) page.value = 'vault'
    return
  }

  const target = e.target as HTMLElement
  const typing = target.closest('input, textarea, [contenteditable="true"]')
  if (typing) {
    if (target === searchEl.value) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        step(e.key === 'ArrowDown' ? 1 : -1)
      }
      else if (e.key === 'Enter') { copyPassword() }
      else if (e.key === 'Escape') { vault.query.value ? (vault.query.value = '') : searchEl.value?.blur() }
    }
    return
  }
  if (mod) return
  if (e.altKey && filterKeys[e.code.replace('Digit', '')]) {
    e.preventDefault()
    vault.filter.value = filterKeys[e.code.replace('Digit', '')]!
    return
  }
  if (e.altKey) return

  const actions: Record<string, () => void> = {
    '/': () => searchEl.value?.focus(),
    'ArrowDown': () => step(1),
    'j': () => step(1),
    'ArrowUp': () => step(-1),
    'k': () => step(-1),
    'n': () => (addOpen.value = true),
    'c': () => copyPassword(),
    'u': () => copyUsername(),
    'o': () => copyCode(),
    'f': () => selected.value && vault.toggleFavorite(selected.value.id),
    'r': () => startRename(),
    ',': () => openSettings(),
    'l': () => lockVault(),
    'Delete': () => remove(),
  }
  const action = actions[e.key]
  if (action) {
    e.preventDefault()
    action()
  }
})

const activeCategory = computed(() => (vault.categoryFilter.value ? vault.groupOf(vault.categoryFilter.value) : undefined))

const password = computed(() => selected.value && vault.firstOf(selected.value, 'password'))
const otp = computed(() => selected.value && vault.firstOf(selected.value, 'otp'))
</script>

<template>
  <div class="grid h-full grid-cols-[232px_minmax(300px,360px)_1fr] bg-sidebar">
    <DesktopSidebar @add="addOpen = true" @settings="openSettings()" @categories="page = 'categories'" @vault="page = 'vault'" @lock="lockVault" />

    <!-- Categories page -->
    <section v-if="page === 'categories'" class="col-span-2 min-h-0 overflow-y-auto border-l bg-background">
      <div class="mx-auto max-w-5xl px-8 pt-8 pb-16">
        <header class="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 class="text-2xl font-semibold tracking-tight">Categories</h1>
            <p class="mt-1 max-w-xl text-sm text-muted-foreground">
              A service can be in several categories. Searching the vault for a category’s name or any of its tags shows everything in it.
            </p>
          </div>
          <Button variant="outline" @click="page = 'vault'">Done <Kbd class="ml-1">Esc</Kbd></Button>
        </header>
        <CategoriesPage @show="showCategory" />
      </div>
    </section>

    <template v-else>
    <!-- List pane -->
    <section class="flex min-h-0 flex-col border-r border-l bg-background">
      <div class="flex items-center gap-2 p-3">
        <label class="flex h-9 flex-1 items-center gap-2 rounded-lg border bg-muted/40 px-2.5 transition focus-within:border-brand focus-within:bg-background focus-within:ring-3 focus-within:ring-brand/15">
          <Search class="size-4 text-muted-foreground" />
          <input
            ref="searchEl"
            v-model="vault.query.value"
            placeholder="Search names, categories, tags"
            class="h-full min-w-0 flex-1 bg-transparent text-sm outline-none"
            autocomplete="off"
            spellcheck="false"
          >
          <Kbd>/</Kbd>
        </label>
        <Tooltip>
          <TooltipTrigger as-child>
            <Button variant="outline" size="icon" aria-label="Command palette" @click="paletteOpen = true"><Command /></Button>
          </TooltipTrigger>
          <TooltipContent>Command palette <Kbd>⌘K</Kbd></TooltipContent>
        </Tooltip>
      </div>

      <div v-if="activeCategory" class="-mt-1 flex items-center gap-2 px-3 pb-2 text-xs text-muted-foreground">
        <span>In</span>
        <button type="button" class="inline-flex h-6 items-center gap-1 rounded-full bg-brand/10 pr-1.5 pl-2.5 font-medium text-brand hover:bg-brand/15" aria-label="Clear category filter" @click="vault.categoryFilter.value = null">
          {{ activeCategory.name }} <X class="size-3" />
        </button>
      </div>

      <div ref="listEl" class="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <TransitionGroup name="dlist" tag="div" class="relative space-y-0.5">
          <ServiceListItem
            v-for="s in vault.visible.value"
            :key="s.id"
            :service="s"
            :selected="s.id === selectedId"
            @click="select(s.id)"
            @dblclick="copyPassword(s)"
          />
        </TransitionGroup>
        <div v-if="!vault.visible.value.length" class="px-4 py-12 text-center text-sm text-muted-foreground">
          <p>{{ activeCategory && !vault.query.value ? `Nothing in ${activeCategory.name} yet.` : 'No services match.' }}</p>
          <Button variant="link" class="text-brand" @click="addOpen = true">Add “{{ vault.query.value || 'new service' }}”</Button>
        </div>
      </div>

      <footer class="flex flex-wrap gap-x-3 gap-y-1 border-t px-3 py-2 text-[11px] text-muted-foreground">
        <span><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span>
        <span><Kbd>C</Kbd> password</span>
        <span><Kbd>U</Kbd> user</span>
        <span><Kbd>O</Kbd> code</span>
        <span><Kbd>F</Kbd> fav</span>
      </footer>
    </section>

    <!-- Detail pane -->
    <section class="min-h-0 overflow-y-auto bg-background">
      <Transition name="detail" mode="out-in">
        <div v-if="selected" :key="selected.id" class="mx-auto max-w-2xl px-8 pt-8 pb-16">
          <header class="flex items-start gap-4">
            <ServiceAvatar :name="selected.name" :domain="selected.domain" size="lg" />
            <div class="min-w-0 flex-1">
              <form v-if="renaming" @submit.prevent="saveRename">
                <input
                  ref="nameInput"
                  v-model="nameDraft"
                  class="-ml-1 w-full rounded-md bg-muted px-1 text-2xl font-semibold tracking-tight outline-none focus:ring-2 focus:ring-brand/40"
                  @blur="saveRename"
                  @keydown.esc="renaming = false"
                >
              </form>
              <h1 v-else class="truncate text-2xl font-semibold tracking-tight" title="Double-click or press R to rename" @dblclick="startRename">
                {{ selected.name }}
              </h1>
              <a :href="siteUrl(selected.domain)" target="_blank" rel="noopener" class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-brand">
                {{ selected.domain }} <ExternalLink class="size-3" />
              </a>
              <p class="mt-1 text-xs text-muted-foreground/80">
                Updated {{ timeAgo(selected.updatedAt) }}<template v-if="selected.lastUsedAt"> · used {{ timeAgo(selected.lastUsedAt) }}</template>
              </p>
            </div>
            <div class="flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button variant="ghost" size="icon" :aria-label="selected.favorite ? 'Unfavourite' : 'Favourite'" @click="vault.toggleFavorite(selected.id)">
                    <Star :class="selected.favorite ? 'fill-amber-400 text-amber-400' : ''" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Favourite <Kbd>F</Kbd></TooltipContent>
              </Tooltip>
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button variant="ghost" size="icon" aria-label="More"><EllipsisVertical /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="w-52">
                  <DropdownMenuItem @select="detail?.openAddMethod()"><Plus /> Add sign-in method</DropdownMenuItem>
                  <DropdownMenuItem @select="startRename">Rename <Kbd class="ml-auto">R</Kbd></DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" @select="remove()"><Trash2 /> Delete <Kbd class="ml-auto">Del</Kbd></DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          <!-- Quick actions -->
          <div class="mt-6 flex flex-wrap gap-2">
            <Button v-if="password" class="bg-brand text-brand-foreground hover:bg-brand/90" @click="copyPassword()">
              <KeyRound /> Copy password <Kbd class="ml-1 bg-white/15 text-inherit">C</Kbd>
            </Button>
            <Button v-if="password" variant="outline" @click="copyUsername()">
              <User /> Copy username <Kbd class="ml-1">U</Kbd>
            </Button>
            <Button v-if="otp" variant="outline" @click="copyCode()">
              <TimerReset /> Copy code <Kbd class="ml-1">O</Kbd>
            </Button>
          </div>

          <ServiceDetail ref="detail" :service="selected" class="mt-8" />
        </div>

        <div v-else class="grid h-full place-items-center p-8 text-center">
          <div>
            <div class="mx-auto grid size-16 place-items-center rounded-3xl bg-muted"><Copy class="size-6 text-muted-foreground" /></div>
            <p class="mt-4 font-medium">Select a service</p>
            <p class="mt-1 text-sm text-muted-foreground">or press <Kbd>N</Kbd> to add one · <Kbd>⌘K</Kbd> for everything else</p>
            <p v-if="sync.pending.value" class="mt-3 text-xs text-muted-foreground">{{ sync.pending.value }} local changes waiting to sync</p>
          </div>
        </div>
      </Transition>
    </section>
    </template>

    <CommandPalette
      v-model:open="paletteOpen"
      @select="select"
      @add="addOpen = true"
      @settings="openSettings()"
      @categories="page = 'categories'"
      @vault="page = 'vault'"
      @copy-password="copyPassword"
      @copy-code="copyCode"
    />
    <NewServiceDialog v-model:open="addOpen" :initial-domain="vault.visible.value.length ? '' : vault.query.value" @created="created" />
    <SettingsDialog v-model:open="settingsOpen" />
  </div>
</template>

<style scoped>
.detail-enter-active { transition: opacity 200ms, transform 260ms cubic-bezier(.2,.8,.2,1); }
.detail-leave-active { transition: opacity 90ms; }
.detail-enter-from { opacity: 0; transform: translateY(6px); }
.detail-leave-to { opacity: 0; }

.dlist-enter-active { transition: opacity 220ms, transform 260ms cubic-bezier(.2,.8,.2,1); }
.dlist-leave-active { transition: opacity 150ms; position: absolute; left: 0; right: 0; }
.dlist-enter-from { opacity: 0; transform: translateX(-6px); }
.dlist-leave-to { opacity: 0; }
.dlist-move { transition: transform 260ms cubic-bezier(.2,.8,.2,1); }
</style>
