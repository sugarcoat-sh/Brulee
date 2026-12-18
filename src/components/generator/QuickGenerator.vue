<script setup lang="ts">
import { ChevronDown, Copy, Eye, EyeOff, Globe, KeyRound, Lock, SlidersHorizontal, Sparkles, UserPlus, X } from '@lucide/vue'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import MasterFingerprint from '@/components/common/MasterFingerprint.vue'
import ServiceAvatar from '@/components/common/ServiceAvatar.vue'
import AdvancedSettings from '@/components/service/AdvancedSettings.vue'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useIdleForget } from '@/composables/useAutoForget'
import { useMasterDerivation } from '@/composables/useMasterDerivation'
import { nameFromDomain, normalizeDomain } from '@/lib/brand'
import { copySecret, haptic } from '@/lib/clipboard'
import { entropyBits, v1Password } from '@/lib/derive'
import { deriveLegacy } from '@/lib/kdf'
import type { Derived } from '@/composables/useMasterDerivation'
import type { ServiceAdvanced } from '@/lib/types'
import { DEFAULT_ADVANCED, ruleSummary } from '@/lib/types'

/**
 * Signed-out generation. Master password first: I is derived in a worker as
 * soon as the user pauses or moves on, so it's ready by the time the service
 * is typed. I stays in memory for this tab until Forget, idle, or the page is
 * hidden for a while. Nothing is saved unless the user saves it as an identity.
 */
const emit = defineEmits<{ save: [master: string] }>()

const master = ref('')
const show = ref(false)
const service = ref('')
const advanced = ref<ServiceAdvanced>({ ...DEFAULT_ADVANCED })
const optionsOpen = ref(false)
const submitted = ref(false)
const revealed = ref(false)

const derivation = useMasterDerivation(master)
const { secrets, deriving, glyphs } = derivation

const domain = computed(() => normalizeDomain(service.value))
const name = computed(() => (domain.value ? nameFromDomain(domain.value) : ''))
const summary = computed(() => ruleSummary(advanced.value))
const bits = computed(() => entropyBits(advanced.value))

/* ---- result ---- */
// Legacy uses exactly what was typed (it only lowercases), like hashpass.online did.
const legacyResult = shallowRef<{ secrets: Derived, service: string, password: string } | null>(null)
watch([secrets, service, () => advanced.value.legacy], async ([current, typed, legacy]) => {
  if (!legacy || !current || !typed) return
  const pw = await deriveLegacy(current.master, typed)
  legacyResult.value = { secrets: current, service: typed, password: pw }
})

const password = computed(() => {
  if (!secrets.value || !domain.value) return ''
  if (!advanced.value.legacy) return v1Password(secrets.value.I, { domain: domain.value, advanced: advanced.value })
  const r = legacyResult.value
  return r && r.secrets === secrets.value && r.service === service.value ? r.password : ''
})
const showResult = computed(() => submitted.value && !!secrets.value && !!domain.value)
watch(master, () => {
  submitted.value = false
  revealed.value = false
})

const resultEl = ref<HTMLElement>()
async function generate() {
  if (!domain.value || !master.value) return
  haptic(10)
  submitted.value = true
  await derivation.derive()
  await nextTick()
  resultEl.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

function copy() {
  if (password.value) void copySecret(password.value, 'Password', name.value)
}

function forget() {
  derivation.reset()
  master.value = ''
  submitted.value = false
  revealed.value = false
  legacyResult.value = null
}
useIdleForget(() => !!master.value, forget)

/** Keep this master as an identity (services, sync, a lock). */
function saveAsIdentity() {
  emit('save', master.value)
  forget()
}
</script>

<template>
  <div class="space-y-3">
    <form class="space-y-3" @submit.prevent="generate">
      <!-- Master password, then service: one grouped card -->
      <div class="rounded-[1.4rem] border bg-background/90 shadow-lg shadow-black/5 transition focus-within:border-brand/60 dark:bg-card/80">
        <label class="flex items-center gap-3 py-1.5 pr-1.5 pl-3">
          <span class="grid size-8 shrink-0 place-items-center text-muted-foreground"><Lock class="size-4" /></span>
          <input
            v-model="master"
            :type="show ? 'text' : 'password'"
            placeholder="Master password"
            autocomplete="current-password"
            class="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/70"
            aria-label="Master password"
            @blur="derivation.derive()"
          >
          <button type="button" class="p-2 text-muted-foreground hover:text-foreground" :aria-label="show ? 'Hide' : 'Show'" @click="show = !show">
            <EyeOff v-if="show" class="size-4" />
            <Eye v-else class="size-4" />
          </button>
        </label>
        <div class="ml-14 border-t" />
        <label class="flex items-center gap-3 py-1.5 pr-2 pl-3">
          <Transition name="avatar" mode="out-in">
            <ServiceAvatar v-if="domain" :key="domain" :name="name" :domain="domain" size="sm" />
            <span v-else class="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Globe class="size-4" /></span>
          </Transition>
          <input
            v-model="service"
            placeholder="Website or service"
            inputmode="url"
            autocapitalize="off"
            autocomplete="off"
            spellcheck="false"
            class="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/70"
            aria-label="Website or service"
          >
          <button v-if="service" type="button" class="grid size-8 place-items-center rounded-full text-muted-foreground active:bg-muted" aria-label="Clear" @click="service = ''">
            <X class="size-4" />
          </button>
        </label>
      </div>

      <MasterFingerprint :glyphs="glyphs" :deriving="deriving" :empty="!master" />

      <!-- Derivation options -->
      <Collapsible v-model:open="optionsOpen" class="rounded-[1.4rem] border bg-background/70 dark:bg-card/60">
        <CollapsibleTrigger class="flex w-full items-center gap-3 px-4 py-3 text-left text-sm">
          <SlidersHorizontal class="size-4 text-muted-foreground" />
          <span class="font-medium">Options</span>
          <span class="flex-1 truncate text-right text-xs text-muted-foreground">{{ summary }}</span>
          <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform duration-300" :class="optionsOpen && 'rotate-180'" />
        </CollapsibleTrigger>
        <CollapsibleContent class="collapsible-content">
          <div class="border-t p-4">
            <AdvancedSettings v-model="advanced" :domain="domain" compact />
          </div>
        </CollapsibleContent>
      </Collapsible>

      <button
        type="submit"
        class="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand font-semibold text-brand-foreground shadow-lg shadow-brand/25 transition active:scale-[0.98] disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none"
        :disabled="!domain || !master"
      >
        <Sparkles class="size-4" />
        Generate password
      </button>
    </form>

    <!-- Result -->
    <Transition name="result">
      <div v-if="showResult" ref="resultEl" class="scroll-mb-6 rounded-[1.4rem] border bg-background/90 p-4 shadow-lg shadow-black/5 dark:bg-card/80">
        <div class="flex items-center gap-3">
          <ServiceAvatar :name="name" :domain="domain" size="sm" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-semibold">{{ name }}</p>
            <p class="truncate text-xs text-muted-foreground">{{ advanced.legacy ? service : domain }}</p>
          </div>
          <span class="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {{ advanced.legacy ? 'legacy' : `${bits} bits` }}
          </span>
        </div>

        <button
          type="button"
          class="mt-3 flex w-full items-center gap-2 rounded-xl bg-muted/60 px-3 py-3 text-left active:bg-muted"
          :aria-label="revealed ? 'Hide password' : 'Show password'"
          @click="revealed = !revealed"
        >
          <KeyRound class="size-4 shrink-0 text-muted-foreground" />
          <span v-if="!password" class="flex-1 text-sm text-muted-foreground">Deriving…</span>
          <span v-else class="min-w-0 flex-1 font-mono text-[15px] break-all" :class="!revealed && 'tracking-[0.2em]'">
            {{ revealed ? password : '•'.repeat(Math.min(password.length, 20)) }}
          </span>
          <EyeOff v-if="revealed" class="size-4 shrink-0 text-muted-foreground" />
          <Eye v-else class="size-4 shrink-0 text-muted-foreground" />
        </button>

        <div class="mt-3 flex items-center gap-2">
          <button
            type="button"
            class="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-foreground text-sm font-semibold text-background active:scale-[0.98] disabled:opacity-60"
            :disabled="!password"
            @click="copy"
          >
            <Copy class="size-4" /> Copy password
          </button>
          <button
            type="button"
            class="flex h-11 items-center gap-1.5 rounded-xl border px-3 text-xs text-muted-foreground active:bg-muted"
            title="Forget the master password now"
            @click="forget"
          >
            Forget
          </button>
        </div>

        <button
          type="button"
          class="mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-brand active:bg-muted"
          @click="saveAsIdentity"
        >
          <UserPlus class="size-4" /> Save as an identity
        </button>
        <p class="mt-1 text-center text-[11px] text-muted-foreground/80">
          Your key stays in memory until you press Forget, go idle, or leave the app.
        </p>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.avatar-enter-active { transition: transform 260ms cubic-bezier(.2,1.3,.4,1), opacity 160ms; }
.avatar-leave-active { transition: transform 120ms, opacity 120ms; }
.avatar-enter-from { transform: scale(.5); opacity: 0; }
.avatar-leave-to { transform: scale(.8); opacity: 0; }

.result-enter-active { transition: transform 420ms cubic-bezier(.2,1.2,.3,1), opacity 220ms; }
.result-leave-active { transition: transform 200ms ease-in, opacity 160ms; }
.result-enter-from { transform: translateY(16px) scale(.97); opacity: 0; }
.result-leave-to { transform: translateY(8px) scale(.98); opacity: 0; }
</style>
