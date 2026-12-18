<script setup lang="ts">
import { ChevronDown, Plus, SlidersHorizontal, StickyNote, Tags } from '@lucide/vue'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type { AuthMethod, Service, ServiceAdvanced } from '@/lib/types'
import { METHOD_LABEL, ruleSummary } from '@/lib/types'
import { useVault } from '@/lib/vault'
import IdentityBadge from '@/components/identity/IdentityBadge.vue'
import { Label } from '@/components/ui/label'
import TagInput from '@/components/common/TagInput.vue'
import { openIdentities } from '@/lib/identities'
import AddMethodDialog from './AddMethodDialog.vue'
import AdvancedSettings from './AdvancedSettings.vue'
import NotesEditor from './NotesEditor.vue'
import OtpMethodCard from './OtpMethodCard.vue'
import PasskeyMethodCard from './PasskeyMethodCard.vue'
import PasswordMethodCard from './PasswordMethodCard.vue'

/** Body of a service: methods, notes and advanced. Shared by mobile and desktop. */
const props = defineProps<{ service: Service }>()

const vault = useVault()
const addOpen = ref(false)
const advancedOpen = ref(false)

const order = { otp: 0, password: 1, passkey: 2 }
const methods = computed(() => [...props.service.methods].sort((a, b) => order[a.kind] - order[b.kind]))

const advanced = computed({
  get: () => props.service.advanced,
  set: (value: ServiceAdvanced) => vault.updateAdvanced(props.service.id, value),
})

function remove(method: AuthMethod) {
  const snapshot = JSON.parse(JSON.stringify(method)) as AuthMethod
  vault.removeMethod(props.service.id, method.id)
  toast(`${METHOD_LABEL[method.kind]} removed`, {
    action: { label: 'Undo', onClick: () => vault.addMethod(props.service.id, snapshot) },
  })
}

const categories = computed({
  get: () => vault.categoriesOf(props.service).map(g => g.name),
  set: (names: string[]) => vault.setServiceCategories(props.service.id, names),
})
const categoryNames = computed(() => vault.categoryGroups.value.map(g => g.name))
/** Tags of this service's categories, as a search hint. */
const categoryTags = computed(() => [...new Set(vault.categoriesOf(props.service).flatMap(g => g.tags))])

const owner = computed(() => vault.identityOf(props.service))
const others = computed(() => openIdentities.value.filter(i => i.id !== owner.value?.id))

function move(identityId: string) {
  if (identityId === owner.value?.id) return
  const target = others.value.find(i => i.id === identityId)
  const moved = vault.moveService(props.service.id, identityId)
  if (moved) toast.success(`Moved to ${target?.name}`, { description: `Its password changed. Update it on ${props.service.domain}.` })
}

defineExpose({ openAddMethod: () => (addOpen.value = true) })
</script>

<template>
  <div class="space-y-8">
    <section>
      <div class="mb-3 flex items-center justify-between px-1">
        <h2 class="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Sign-in methods</h2>
        <Button variant="ghost" size="sm" class="text-brand" @click="addOpen = true">
          <Plus /> Add
        </Button>
      </div>
      <TransitionGroup name="list" tag="div" class="relative space-y-3">
        <template v-for="m in methods" :key="m.id">
          <PasswordMethodCard v-if="m.kind === 'password'" :service="service" :method="m" @remove="remove(m)" />
          <OtpMethodCard v-else-if="m.kind === 'otp'" :service="service" :method="m" @remove="remove(m)" />
          <PasskeyMethodCard v-else :service="service" :method="m" @remove="remove(m)" />
        </template>
        <button
          v-if="!methods.length"
          key="empty"
          type="button"
          class="w-full rounded-2xl border-2 border-dashed p-6 text-sm text-muted-foreground transition hover:border-brand hover:text-brand"
          @click="addOpen = true"
        >
          No sign-in methods yet — add a password or 2FA code. Passkeys appear here when the site creates one with Brulee.
        </button>
      </TransitionGroup>
    </section>

    <section>
      <h2 class="mb-3 flex items-center gap-1.5 px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        <Tags class="size-3.5" /> Categories
      </h2>
      <TagInput v-model="categories" :suggestions="categoryNames" placeholder="Add a category…" aria-label="Categories" class="rounded-xl bg-muted/40" />
      <p v-if="categoryTags.length" class="mt-1.5 px-1 text-xs text-muted-foreground">
        Also found by {{ categoryTags.map(t => `#${t}`).join(' ') }}
      </p>
    </section>

    <section>
      <h2 class="mb-3 flex items-center gap-1.5 px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        <StickyNote class="size-3.5" /> Notes
      </h2>
      <NotesEditor :service-id="service.id" :notes="vault.notesFor(service)" />
    </section>

    <Collapsible v-model:open="advancedOpen" as="section" class="rounded-2xl border border-border/70 bg-card">
      <CollapsibleTrigger class="flex w-full items-center gap-3 px-4 py-3.5 text-left">
        <SlidersHorizontal class="size-4 text-muted-foreground" />
        <div class="flex-1">
          <div class="text-sm font-semibold">Advanced</div>
          <div class="text-xs text-muted-foreground">
            <IdentityBadge v-if="owner && openIdentities.length > 1" :identity="owner" class="mr-1 align-middle" /> {{ ruleSummary(service.advanced) }}
          </div>
        </div>
        <ChevronDown class="size-4 text-muted-foreground transition-transform duration-300" :class="advancedOpen && 'rotate-180'" />
      </CollapsibleTrigger>
      <CollapsibleContent class="collapsible-content">
        <div class="border-t px-4 pt-4 pb-5">
          <AdvancedSettings v-model="advanced" :domain="service.domain" :identity-id="owner?.id" />
          <div v-if="others.length" class="mt-6 space-y-2 border-t pt-5">
            <Label>Identity</Label>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="identity in [owner!, ...others]"
                :key="identity.id"
                type="button"
                class="flex h-8 items-center gap-2 rounded-full border px-3 text-sm transition active:scale-[0.97]"
                :class="identity.id === owner?.id ? 'border-transparent bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'"
                @click="move(identity.id)"
              >
                <IdentityBadge :identity="identity" />
              </button>
            </div>
            <p class="text-xs text-muted-foreground">Moving to another identity changes the password. Update it on {{ service.domain }} afterwards.</p>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>

    <AddMethodDialog v-model:open="addOpen" :service="service" />
  </div>
</template>

<style scoped>
.list-enter-active, .list-leave-active { transition: opacity 260ms, transform 320ms cubic-bezier(.2,.8,.2,1); }
.list-enter-from { opacity: 0; transform: translateY(12px) scale(.98); }
.list-leave-to { opacity: 0; transform: translateX(-30px) scale(.96); }
.list-leave-active { position: absolute; left: 0; right: 0; }
.list-move { transition: transform 320ms cubic-bezier(.2,.8,.2,1); }
</style>
