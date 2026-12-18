<script setup lang="ts">
import { Hash, Plus, Search, Trash2, X } from '@lucide/vue'
import { computed, nextTick, ref } from 'vue'
import { toast } from 'vue-sonner'
import ServiceAvatar from '@/components/common/ServiceAvatar.vue'
import TagInput from '@/components/common/TagInput.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Service } from '@/lib/types'
import { normalizeTag, useVault } from '@/lib/vault'
import type { CategoryGroup } from '@/lib/vault'

/**
 * Body of the Categories page (desktop pane and mobile page): create,
 * rename, tag and delete categories, and pick their services. Searching a
 * category's name or any of its tags in the vault shows everything in it.
 */
const emit = defineEmits<{ show: [key: string] }>()
const vault = useVault()

const query = ref('')
const allTags = computed(() => [...new Set(vault.categoryGroups.value.flatMap(g => g.tags))].sort())
const groups = computed(() => {
  const q = normalizeTag(query.value)
  if (!q) return vault.categoryGroups.value
  return vault.categoryGroups.value.filter(g => g.key.includes(q) || g.tags.some(t => t.includes(q)))
})

const inGroup = (s: Service, group: CategoryGroup) => vault.categoriesOf(s).some(g => g.key === group.key)

/** Services in a group, by name. */
const membersOf = (group: CategoryGroup) => vault.services.value
  .filter(s => inGroup(s, group))
  .sort((a, b) => a.name.localeCompare(b.name))

/* ---- create ---- */

const newName = ref('')
const newTags = ref<string[]>([])

function create() {
  const result = vault.saveCategory(null, { name: newName.value, tags: newTags.value })
  if (!result.ok) return toast.error(result.message)
  newName.value = ''
  newTags.value = []
  query.value = ''
  nextTick(() => document.getElementById(`category-${result.key}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
}

/* ---- edit ---- */

function rename(group: CategoryGroup, event: Event) {
  const input = event.target as HTMLInputElement
  const name = input.value.trim()
  if (name === group.name) return
  const result = vault.saveCategory(group.key, { name, tags: group.tags })
  if (!result.ok) {
    input.value = group.name
    toast.error(result.message)
  }
}

const retag = (group: CategoryGroup, tags: string[]) => vault.saveCategory(group.key, { name: group.name, tags })

function remove(group: CategoryGroup) {
  const removed = vault.removeCategory(group.key)
  if (!removed) return
  const n = removed.services.length
  toast(`${group.name} deleted`, {
    description: n ? `Removed from ${n} service${n === 1 ? '' : 's'}.` : undefined,
    action: { label: 'Undo', onClick: () => vault.restoreCategory(removed) },
  })
}

/* ---- membership ---- */

/** Unique picker labels: the name, plus the domain when names repeat. */
const labels = computed(() => {
  const counts = new Map<string, number>()
  for (const s of vault.services.value) counts.set(s.name.toLowerCase(), (counts.get(s.name.toLowerCase()) ?? 0) + 1)
  return new Map(vault.services.value.map(s => [s.id, counts.get(s.name.toLowerCase())! > 1 ? `${s.name} · ${s.domain}` : s.name]))
})
const candidatesFor = (group: CategoryGroup) => vault.services.value
  .filter(s => !inGroup(s, group))
  .map(s => labels.value.get(s.id)!)
  .sort()

function setMembership(service: Service, group: CategoryGroup, member: boolean) {
  const names = vault.categoriesOf(service).filter(g => g.key !== group.key).map(g => g.name)
  vault.setServiceCategories(service.id, member ? [...names, group.name] : names)
}

function addPicked(group: CategoryGroup, picked: string[]) {
  for (const label of picked) {
    const service = vault.services.value.find(s => labels.value.get(s.id) === label)
    if (service) setMembership(service, group, true)
  }
}
</script>

<template>
  <div class="space-y-6">
    <!-- New category -->
    <form class="rounded-2xl border bg-card p-4" @submit.prevent="create">
      <h2 class="text-sm font-semibold">New category</h2>
      <div class="mt-3 flex gap-2">
        <Input v-model="newName" placeholder="Name, e.g. Self-hosted" aria-label="New category name" class="h-9 flex-1" />
        <Button type="submit" class="h-9 bg-brand text-brand-foreground hover:bg-brand/90" :disabled="!newName.trim()"><Plus /> Create</Button>
      </div>
      <TagInput v-model="newTags" :suggestions="allTags" :normalize="normalizeTag" prefix="#" placeholder="Search tags, e.g. local, homelab" aria-label="Tags for the new category" class="mt-2" />
    </form>

    <!-- Filter -->
    <label v-if="vault.categoryGroups.value.length > 3" class="flex h-10 items-center gap-2 rounded-xl bg-muted/60 px-3 focus-within:ring-2 focus-within:ring-brand/30">
      <Search class="size-4 text-muted-foreground" />
      <input v-model="query" type="search" placeholder="Filter categories or tags" class="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm" autocomplete="off">
      <button v-if="query" type="button" class="text-muted-foreground" aria-label="Clear filter" @click="query = ''"><X class="size-4" /></button>
    </label>

    <!-- Categories -->
    <TransitionGroup v-if="groups.length" name="cat" tag="div" class="relative grid gap-4 lg:grid-cols-2">
      <article v-for="group in groups" :id="`category-${group.key}`" :key="group.key" class="flex flex-col rounded-2xl border bg-card p-4">
        <header class="flex items-center gap-2">
          <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand"><Hash class="size-4" /></span>
          <input
            :value="group.name"
            :aria-label="`Name of ${group.name}`"
            class="h-9 min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 text-base font-semibold outline-none transition-colors hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            autocomplete="off"
            spellcheck="false"
            @change="rename(group, $event)"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          >
          <Button variant="ghost" size="icon-sm" :aria-label="`Delete ${group.name}`" class="text-muted-foreground hover:text-destructive" @click="remove(group)">
            <Trash2 />
          </Button>
        </header>

        <section class="mt-4">
          <h3 class="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Search tags</h3>
          <TagInput
            :model-value="group.tags"
            :suggestions="allTags"
            :normalize="normalizeTag"
            prefix="#"
            placeholder="Add tags…"
            :aria-label="`Tags for ${group.name}`"
            @update:model-value="retag(group, $event)"
          />
        </section>

        <section class="mt-4 flex-1">
          <div class="mb-1.5 flex items-center justify-between">
            <h3 class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              Services <span class="tabular-nums">· {{ membersOf(group).length }}</span>
            </h3>
            <button v-if="membersOf(group).length" type="button" class="text-xs font-medium text-brand hover:underline" @click="emit('show', group.key)">
              Show in vault →
            </button>
          </div>
          <ul v-if="membersOf(group).length" class="mb-2 flex flex-wrap gap-1.5">
            <li v-for="s in membersOf(group)" :key="s.id" class="flex h-8 items-center gap-1.5 rounded-full bg-muted pr-1 pl-1 text-sm">
              <ServiceAvatar :name="s.name" :domain="s.domain" size="sm" class="size-6 rounded-full text-[9px]" />
              <span class="max-w-40 truncate">{{ s.name }}</span>
              <button type="button" class="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground" :aria-label="`Remove ${s.name} from ${group.name}`" @click="setMembership(s, group, false)">
                <X class="size-3" />
              </button>
            </li>
          </ul>
          <TagInput
            :model-value="[]"
            :suggestions="candidatesFor(group)"
            :allow-create="false"
            placeholder="Add a service…"
            :aria-label="`Add a service to ${group.name}`"
            @update:model-value="addPicked(group, $event)"
          />
        </section>
      </article>
    </TransitionGroup>

    <div v-else class="rounded-2xl border-2 border-dashed p-8 text-center">
      <p class="font-medium">{{ query ? `No category or tag matches “${query}”` : 'No categories yet' }}</p>
      <p class="mt-1 text-sm text-muted-foreground">
        Group services, then give the group tags. Searching “photos” in the vault finds every service in a category tagged #photos.
      </p>
    </div>
  </div>
</template>

<style scoped>
.cat-enter-active { transition: opacity 240ms, transform 280ms cubic-bezier(.2,.8,.2,1); }
.cat-enter-from { opacity: 0; transform: translateY(8px) scale(.98); }
.cat-leave-active { transition: opacity 160ms; }
.cat-leave-to { opacity: 0; }
.cat-move { transition: transform 280ms cubic-bezier(.2,.8,.2,1); }
</style>
