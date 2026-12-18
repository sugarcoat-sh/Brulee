<script setup lang="ts">
import { ArrowRight, Eye, EyeOff, Fingerprint, LoaderCircle, Lock } from '@lucide/vue'
import { computed, nextTick, onMounted, ref } from 'vue'
import MasterFingerprint from '@/components/common/MasterFingerprint.vue'
import { useMasterDerivation } from '@/composables/useMasterDerivation'
import { haptic } from '@/lib/clipboard'
import { unlock, unlockBiometrics } from '@/lib/identities'
import type { IdentityMeta } from '@/lib/store'

/**
 * Unlocks one identity with its lock: a PIN pad, a biometric prompt, or the
 * master password. The master password always works, whatever the lock.
 */
const props = defineProps<{ identity: IdentityMeta }>()
const emit = defineEmits<{ unlocked: [] }>()

const useMaster = ref(props.identity.lock === 'master' || !props.identity.sealed)
const pin = ref('')
const master = ref('')
const show = ref(false)
const working = ref(false)
const error = ref('')
const shaking = ref(false)
const field = ref<HTMLInputElement>()
const derivation = useMasterDerivation(master)

/** The fingerprint they should see: from the identity, shown only when the typed one matches. */
const matches = computed(() => derivation.glyphs.value.length > 0
  && JSON.stringify(derivation.glyphs.value) === JSON.stringify(props.identity.fingerprint))

async function fail(message: string) {
  error.value = message
  shaking.value = false
  await nextTick()
  shaking.value = true
  haptic([20, 40, 20])
}

async function submit() {
  error.value = ''
  working.value = true
  const result = useMaster.value
    ? await unlock(props.identity.id, { master: master.value })
    : props.identity.lock === 'biometric'
      ? await unlockBiometrics()
      : await unlock(props.identity.id, { pin: pin.value })
  working.value = false
  if (!result.ok) {
    pin.value = ''
    return fail(result.message)
  }
  haptic(12)
  emit('unlocked')
}

function onPin() {
  pin.value = pin.value.replace(/\D/g, '').slice(0, 12)
}

function switchToMaster() {
  useMaster.value = true
  error.value = ''
  void nextTick(() => field.value?.focus())
}

// Biometric prompts need a tap (Safari refuses WebAuthn without one), so no auto-prompt.
onMounted(() => setTimeout(() => field.value?.focus(), 250))
</script>

<template>
  <form class="space-y-3" @submit.prevent="submit">
    <!-- Biometric -->
    <button
      v-if="!useMaster && identity.lock === 'biometric'"
      type="submit"
      class="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand font-semibold text-brand-foreground shadow-lg shadow-brand/25 transition active:scale-[0.98] disabled:opacity-70"
      :disabled="working"
    >
      <LoaderCircle v-if="working" class="size-4 animate-spin" />
      <template v-else><Fingerprint class="size-4" /> Unlock with biometrics</template>
    </button>

    <!-- PIN -->
    <template v-else-if="!useMaster && identity.lock === 'pin'">
      <div class="rounded-[1.4rem] border bg-background/90 transition focus-within:border-brand/60 dark:bg-card/80" :class="shaking && 'shake'" @animationend="shaking = false">
        <input
          ref="field"
          v-model="pin"
          type="password"
          inputmode="numeric"
          autocomplete="off"
          placeholder="PIN"
          aria-label="PIN"
          class="h-14 w-full bg-transparent text-center font-mono text-2xl tracking-[0.5em] outline-none placeholder:text-base placeholder:tracking-normal placeholder:text-muted-foreground/70"
          :disabled="working"
          @input="onPin"
        >
      </div>
      <button
        type="submit"
        class="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand font-semibold text-brand-foreground shadow-lg shadow-brand/25 transition active:scale-[0.98] disabled:opacity-70"
        :disabled="working || pin.length < 4"
      >
        <LoaderCircle v-if="working" class="size-4 animate-spin" />
        <template v-else>Unlock <ArrowRight class="size-4" /></template>
      </button>
    </template>

    <!-- Master password -->
    <template v-else>
      <div class="rounded-[1.4rem] border bg-background/90 transition focus-within:border-brand/60 dark:bg-card/80" :class="shaking && 'shake'" @animationend="shaking = false">
        <label class="flex items-center gap-3 py-1.5 pr-1.5 pl-4">
          <Lock class="size-4 shrink-0 text-muted-foreground" />
          <input
            ref="field"
            v-model="master"
            :type="show ? 'text' : 'password'"
            placeholder="Master password"
            autocomplete="current-password"
            class="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/70"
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
      <p v-if="derivation.glyphs.value.length && !matches" class="-mt-1 text-center text-xs text-amber-600 dark:text-amber-400">
        Doesn’t match this identity’s fingerprint
      </p>
      <button
        type="submit"
        class="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand font-semibold text-brand-foreground shadow-lg shadow-brand/25 transition active:scale-[0.98] disabled:opacity-70"
        :disabled="working || !master"
      >
        <LoaderCircle v-if="working" class="size-4 animate-spin" />
        <template v-else>Unlock <ArrowRight class="size-4" /></template>
      </button>
    </template>

    <p v-if="error" class="text-center text-sm text-destructive">{{ error }}</p>
    <button v-if="!useMaster" type="button" class="w-full py-1 text-center text-xs text-muted-foreground hover:text-foreground" @click="switchToMaster">
      Use the master password instead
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
