<script setup lang="ts">
import { ArrowRight, Eye, EyeOff, LoaderCircle, Lock, Tag, User } from '@lucide/vue'
import { computed, nextTick, ref, watch } from 'vue'
import MasterFingerprint from '@/components/common/MasterFingerprint.vue'
import Segmented from '@/components/common/Segmented.vue'
import { useMasterDerivation } from '@/composables/useMasterDerivation'
import { DEFAULT_SERVER } from '@/lib/api'
import { haptic } from '@/lib/clipboard'
import { addIdentity } from '@/lib/identities'
import type { LockInput, LockKind } from '@/lib/locks'
import { passkeysSupported } from '@/lib/locks'
import { isNative } from '@/lib/native'

/**
 * Adds an identity: a username and master password, where it syncs (this
 * server, another, or nowhere) and how it locks on this device. If the
 * identity already exists on that server, adding it imports its services.
 */
const props = withDefaults(defineProps<{ initialMaster?: string }>(), { initialMaster: '' })
const emit = defineEmits<{ added: [id: string, imported: boolean] }>()

const name = ref('')
const username = ref('')
const master = ref(props.initialMaster)
const show = ref(false)
const serverMode = ref<'here' | 'custom' | 'local'>('here')
const customServer = ref('https://')
const lockKind = ref<LockKind>('none')
const pin = ref('')
const autoLock = ref('5')
const working = ref(false)
const error = ref<{ field: string, message: string } | null>(null)
const shaking = ref(false)

const derivation = useMasterDerivation(master)
if (props.initialMaster) void derivation.derive()

const SERVER_MODES = [
  { value: 'here', label: 'This server' },
  { value: 'custom', label: 'Other' },
  { value: 'local', label: 'Local only' },
] as const
const LOCKS = computed(() => [
  { value: 'none', label: 'None' },
  { value: 'pin', label: 'PIN' },
  ...(passkeysSupported() ? [{ value: 'biometric', label: 'Biometric' }] : []),
  { value: 'master', label: 'Master' },
] as { value: LockKind, label: string }[])
const LOCK_HINT: Record<LockKind, string> = {
  none: 'Opens without asking. Your phone’s own lock is the protection.',
  pin: 'A quick PIN on this device. Stops casual access, not a determined attacker with your storage.',
  biometric: isNative
    ? 'Fingerprint or face, via this device’s secure key store.'
    : 'Fingerprint or face, via a passkey on this device.',
  master: 'Nothing saved on this device. Type the master password each time.',
}

watch([name, username, master, pin, customServer], () => (error.value = null))

async function fail(field: string, message: string) {
  error.value = { field, message }
  shaking.value = false
  await nextTick()
  shaking.value = true
  haptic([20, 40, 20])
}

async function submit() {
  error.value = null
  working.value = true
  const derived = await derivation.derive()
  const lock: LockInput = lockKind.value === 'pin' ? { kind: 'pin', pin: pin.value } : { kind: lockKind.value } as LockInput
  const result = await addIdentity({
    name: name.value,
    username: username.value,
    master: master.value,
    I: derived?.master === master.value ? derived.I : null,
    serverUrl: serverMode.value === 'local' ? null : serverMode.value === 'here' ? DEFAULT_SERVER : customServer.value,
    lock,
    autoLockMinutes: Number(autoLock.value),
  })
  working.value = false
  if (!result.ok) return fail(result.field, result.message)
  haptic(12)
  derivation.reset()
  master.value = ''
  pin.value = ''
  emit('added', result.id, result.imported)
}

// Kept out of the template: a literal URL in an attribute trips vue-tsc 3.3.
const EXAMPLE_URL = 'https://vault.example.com'
const inputClass = 'h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/70'
</script>

<template>
  <form class="space-y-4" @submit.prevent="submit">
    <div class="space-y-3">
      <div
        class="rounded-[1.4rem] border bg-background/90 shadow-lg shadow-black/5 transition focus-within:border-brand/60 dark:bg-card/80"
        :class="shaking && 'shake'"
        @animationend="shaking = false"
      >
        <label class="flex items-center gap-3 py-1.5 pr-3 pl-4">
          <Tag class="size-4 shrink-0 text-muted-foreground" />
          <input v-model="name" placeholder="Name, e.g. Work" autocomplete="off" :class="inputClass" :disabled="working" aria-label="Identity name">
          <span class="text-xs text-muted-foreground/70">Optional</span>
        </label>
        <div class="ml-11 border-t" />
        <label class="flex items-center gap-3 py-1.5 pr-3 pl-4">
          <User class="size-4 shrink-0 text-muted-foreground" />
          <input v-model="username" placeholder="Username" autocomplete="username" autocapitalize="off" spellcheck="false" :class="inputClass" :disabled="working" aria-label="Username">
        </label>
        <div class="ml-11 border-t" />
        <label class="flex items-center gap-3 py-1.5 pr-1.5 pl-4">
          <Lock class="size-4 shrink-0 text-muted-foreground" />
          <input
            v-model="master"
            :type="show ? 'text' : 'password'"
            placeholder="Master password"
            autocomplete="current-password"
            :class="inputClass"
            :disabled="working"
            aria-label="Master password"
            @blur="derivation.derive()"
          >
          <button type="button" class="p-2 text-muted-foreground hover:text-foreground" :aria-label="show ? 'Hide' : 'Show'" @click="show = !show">
            <EyeOff v-if="show" class="size-4" />
            <Eye v-else class="size-4" />
          </button>
        </label>
      </div>
      <MasterFingerprint :glyphs="derivation.glyphs.value" :deriving="derivation.deriving.value" :empty="!master" />
      <p class="px-1 text-center text-xs text-muted-foreground">
        The username stays on this device; the server only sees a key derived from both.
        Passwords depend on the master password alone.
      </p>
    </div>

    <div class="space-y-2">
      <p class="px-1 text-sm font-medium">Sync</p>
      <Segmented v-model="serverMode" :options="SERVER_MODES" size="sm" />
      <input
        v-if="serverMode === 'custom'"
        v-model="customServer"
        :placeholder="EXAMPLE_URL"
        inputmode="url"
        autocapitalize="off"
        spellcheck="false"
        class="h-11 w-full rounded-xl border bg-background px-3 font-mono text-sm outline-none focus:border-brand"
        :class="error?.field === 'server' && 'border-destructive'"
        aria-label="Server URL"
      >
      <p class="px-1 text-xs text-muted-foreground">
        {{ serverMode === 'local' ? 'Services stay on this device only.' : 'Encrypted before upload. Adding an identity that exists there imports its services.' }}
      </p>
    </div>

    <div class="space-y-2">
      <p class="px-1 text-sm font-medium">Lock on this device</p>
      <Segmented v-model="lockKind" :options="LOCKS" size="sm" />
      <input
        v-if="lockKind === 'pin'"
        v-model="pin"
        type="password"
        inputmode="numeric"
        autocomplete="off"
        placeholder="PIN (4+ digits)"
        class="h-11 w-full rounded-xl border bg-background px-3 text-center font-mono text-lg tracking-[0.4em] outline-none placeholder:text-sm placeholder:tracking-normal focus:border-brand"
        :class="error?.field === 'pin' && 'border-destructive'"
        aria-label="PIN"
        @input="pin = pin.replace(/\D/g, '').slice(0, 12)"
      >
      <div v-if="lockKind !== 'none'" class="flex items-center justify-between gap-3 px-1">
        <span class="text-xs text-muted-foreground">Lock after inactivity</span>
        <select v-model="autoLock" class="h-8 rounded-lg border bg-background px-2 text-xs" aria-label="Auto-lock">
          <option value="1">1 minute</option>
          <option value="5">5 minutes</option>
          <option value="15">15 minutes</option>
          <option value="60">1 hour</option>
          <option value="0">Never</option>
        </select>
      </div>
      <p class="px-1 text-xs text-muted-foreground">{{ LOCK_HINT[lockKind] }}</p>
    </div>

    <p v-if="error" class="text-center text-sm text-destructive">{{ error.message }}</p>

    <button
      type="submit"
      class="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand font-semibold text-brand-foreground shadow-lg shadow-brand/25 transition active:scale-[0.98] disabled:opacity-70"
      :disabled="working || !username || !master"
    >
      <LoaderCircle v-if="working" class="size-4 animate-spin" />
      <template v-else>Add identity <ArrowRight class="size-4" /></template>
    </button>
  </form>
</template>

<style scoped>
.shake { animation: shake 420ms cubic-bezier(.36,.07,.19,.97); }
@keyframes shake {
  10%, 90% { transform: translateX(-2px); }
  20%, 80% { transform: translateX(4px); }
  30%, 50%, 70% { transform: translateX(-8px); }
  40%, 60% { transform: translateX(8px); }
}
</style>
