<script setup lang="ts">
import { ChevronDown, Globe, SlidersHorizontal } from '@lucide/vue'
import { computed, onMounted, ref, watch } from 'vue'
import ServiceAvatar from '@/components/common/ServiceAvatar.vue'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { nameFromDomain, normalizeDomain } from '@/lib/brand'
import { buildMethods, draftProblems, emptyDraft } from '@/lib/draft'
import type { ManualMethodKind, Service, ServiceAdvanced } from '@/lib/types'
import { DEFAULT_ADVANCED, ruleSummary } from '@/lib/types'
import { useVault } from '@/lib/vault'
import Segmented from '@/components/common/Segmented.vue'
import TagInput from '@/components/common/TagInput.vue'
import { openIdentities } from '@/lib/identities'
import AdvancedSettings from './AdvancedSettings.vue'
import MethodFields from './MethodFields.vue'
import MethodPicker from './MethodPicker.vue'

/**
 * One-screen "add service" flow. Only the domain is required: the name and
 * avatar are inferred and a password works immediately because nothing needs
 * to be generated and stored.
 */
const props = withDefaults(defineProps<{ initialDomain?: string, initialKinds?: ManualMethodKind[], autofocus?: boolean }>(), {
  initialDomain: '',
  initialKinds: () => ['password'],
  autofocus: true,
})
const emit = defineEmits<{ created: [service: Service] }>()

const vault = useVault()
const domainRaw = ref(props.initialDomain)
const name = ref('')
const nameTouched = ref(false)
const kinds = ref<ManualMethodKind[]>([...props.initialKinds])
const draft = ref(emptyDraft())
const notes = ref('')
const advanced = ref<ServiceAdvanced>({ ...DEFAULT_ADVANCED })
const advancedOpen = ref(false)
/** Starts with the category being viewed, if any. */
const categories = ref<string[]>(vault.categoryFilter.value ? [vault.groupOf(vault.categoryFilter.value)?.name ?? ''].filter(Boolean) : [])
const categoryNames = computed(() => vault.categoryGroups.value.map(g => g.name))
/** Which identity will own it: the one being viewed, else the first open one. */
const identityId = ref(vault.identityFilter.value ?? openIdentities.value[0]?.id ?? '')
const identityOptions = computed(() => openIdentities.value.map(i => ({ value: i.id, label: i.name })))
const domainInput = ref<InstanceType<typeof Input>>()

const domain = computed(() => normalizeDomain(domainRaw.value))
const inferredName = computed(() => (domain.value ? nameFromDomain(domain.value) : ''))
watch(inferredName, (n) => {
  if (!nameTouched.value) name.value = n
}, { immediate: true })

const duplicate = computed(() => vault.services.value.find(s => s.domain === domain.value))
const problems = computed(() => [
  ...(domain.value.length < 3 ? ['Enter a website or service'] : []),
  ...draftProblems(kinds.value, draft.value),
])
const valid = computed(() => problems.value.length === 0)

function focus() {
  (domainInput.value?.$el as HTMLInputElement | undefined)?.focus({ preventScroll: true })
}

onMounted(() => {
  if (props.autofocus) setTimeout(focus, 350)
})

function submit() {
  if (!valid.value) return
  const service = vault.addService({
    domain: domain.value,
    name: name.value || inferredName.value,
    methods: buildMethods(kinds.value, draft.value),
    notes: notes.value,
    advanced: advanced.value,
    categories: categories.value,
  }, identityId.value)
  emit('created', service)
}

defineExpose({ submit, focus, valid, problems })
</script>

<template>
  <form class="space-y-6" @submit.prevent="submit">
    <!-- Identity -->
    <div class="flex items-center gap-4">
      <Transition name="pop" mode="out-in">
        <ServiceAvatar v-if="domain" :key="inferredName" :name="name || inferredName" :domain="domain" size="lg" />
        <div v-else class="grid size-14 place-items-center rounded-2xl border-2 border-dashed text-muted-foreground">
          <Globe class="size-6" />
        </div>
      </Transition>
      <div class="min-w-0 flex-1 space-y-1.5">
        <Label for="svc-domain">Website or service</Label>
        <Input
          id="svc-domain"
          ref="domainInput"
          v-model="domainRaw"
          placeholder="github.com"
          inputmode="url"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          class="h-11 text-base"
        />
      </div>
    </div>

    <Transition name="field">
      <div v-if="domain" class="space-y-1.5">
        <Label for="svc-name">Display name</Label>
        <Input id="svc-name" v-model="name" :placeholder="inferredName" @input="nameTouched = true" />
        <p v-if="duplicate" class="text-xs text-amber-600 dark:text-amber-400">
          You already have “{{ duplicate.name }}” for this domain — this will be a separate entry.
        </p>
      </div>
    </Transition>

    <div v-if="identityOptions.length > 1" class="space-y-2">
      <Label>Identity</Label>
      <Segmented v-model="identityId" :options="identityOptions" size="sm" />
    </div>

    <div class="space-y-2">
      <Label>How do you sign in?</Label>
      <MethodPicker v-model="kinds" />
    </div>

    <MethodFields v-model="draft" :kinds="kinds" :domain="domain" />

    <div class="space-y-1.5">
      <Label>Categories <span class="font-normal text-muted-foreground">(optional)</span></Label>
      <TagInput v-model="categories" :suggestions="categoryNames" placeholder="Work, Self-hosted…" aria-label="Categories" />
    </div>

    <div class="space-y-1.5">
      <Label for="svc-notes">Notes <span class="font-normal text-muted-foreground">(optional)</span></Label>
      <Textarea id="svc-notes" v-model="notes" placeholder="Recovery codes, account numbers…" class="field-sizing-content min-h-16 resize-none" />
    </div>

    <Collapsible v-if="kinds.includes('password')" v-model:open="advancedOpen" class="rounded-2xl border">
      <CollapsibleTrigger class="flex w-full items-center gap-3 px-4 py-3 text-left text-sm">
        <SlidersHorizontal class="size-4 text-muted-foreground" />
        <span class="flex-1 font-medium">Password rules</span>
        <span class="text-xs text-muted-foreground">{{ ruleSummary(advanced) }}</span>
        <ChevronDown class="size-4 text-muted-foreground transition-transform duration-300" :class="advancedOpen && 'rotate-180'" />
      </CollapsibleTrigger>
      <CollapsibleContent class="collapsible-content">
        <div class="border-t p-4">
          <AdvancedSettings v-model="advanced" :domain="domain" :identity-id="identityId" :show-warning="false" />
        </div>
      </CollapsibleContent>
    </Collapsible>

    <slot name="footer" :valid="valid" :problems="problems" />
  </form>
</template>

<style scoped>
.pop-enter-active { transition: transform 360ms cubic-bezier(.2,1.4,.4,1), opacity 200ms; }
.pop-leave-active { transition: transform 120ms, opacity 120ms; }
.pop-enter-from { transform: scale(.4) rotate(-12deg); opacity: 0; }
.pop-leave-to { transform: scale(.8); opacity: 0; }
.field-enter-active, .field-leave-active { transition: opacity 220ms, transform 260ms cubic-bezier(.2,.8,.2,1); }
.field-enter-from, .field-leave-to { opacity: 0; transform: translateY(-6px); }
</style>
