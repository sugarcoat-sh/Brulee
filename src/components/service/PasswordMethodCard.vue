<script setup lang="ts">
import { Check, Copy, Eye, EyeOff, Pencil, Sparkles } from '@lucide/vue'
import { computed, nextTick, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { copySecret, haptic } from '@/lib/clipboard'
import { entropyBits } from '@/lib/derive'
import type { PasswordMethod, Service } from '@/lib/types'
import { useVault } from '@/lib/vault'
import MethodShell from './MethodShell.vue'

const props = defineProps<{ service: Service, method: PasswordMethod }>()
const emit = defineEmits<{ remove: [] }>()

const vault = useVault()
const revealed = ref(false)
const peeking = ref(false)
const editing = ref(false)
const draft = ref('')
const usernameInput = ref<InstanceType<typeof Input>>()

const password = computed(() => vault.passwordFor(props.service))
const visible = computed(() => revealed.value || peeking.value)
const bits = computed(() => entropyBits(props.service.advanced))
const strength = computed(() => {
  const b = bits.value
  if (b >= 110) return { label: 'Excellent', tone: 'bg-emerald-500', pct: 100 }
  if (b >= 80) return { label: 'Strong', tone: 'bg-emerald-500', pct: 78 }
  if (b >= 60) return { label: 'Fair', tone: 'bg-amber-500', pct: 52 }
  return { label: 'Weak', tone: 'bg-rose-500', pct: 28 }
})

function copyPassword() {
  vault.markUsed(props.service.id)
  void copySecret(vault.passwordAsync(props.service), 'Password')
}

async function startEdit() {
  draft.value = props.method.username
  editing.value = true
  await nextTick()
  ;(usernameInput.value?.$el as HTMLInputElement | undefined)?.focus()
}

function saveEdit() {
  if (draft.value.trim() && draft.value !== props.method.username)
    vault.updateMethod(props.service.id, props.method.id, { username: draft.value.trim() })
  editing.value = false
}

function peek(on: boolean) {
  if (on) haptic(4)
  peeking.value = on
}
</script>

<template>
  <MethodShell kind="password" title="Password" subtitle="Derived on demand · never stored" @remove="emit('remove')">
    <template #menu>
      <DropdownMenuItem @select="startEdit">
        <Pencil /> Edit username
      </DropdownMenuItem>
    </template>

    <div class="space-y-2">
      <!-- Username -->
      <div class="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2">
        <span class="w-20 shrink-0 text-xs text-muted-foreground">Username</span>
        <form v-if="editing" class="flex flex-1 gap-1" @submit.prevent="saveEdit">
          <Input ref="usernameInput" v-model="draft" class="h-7" @blur="saveEdit" @keydown.esc="editing = false" />
          <Button size="icon-sm" type="submit" aria-label="Save username"><Check /></Button>
        </form>
        <template v-else>
          <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ method.username || '—' }}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Copy username" @click="copySecret(method.username, 'Username', method.username)">
            <Copy />
          </Button>
        </template>
      </div>

      <!-- Password -->
      <div class="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2">
        <span class="w-20 shrink-0 text-xs text-muted-foreground">Password</span>
        <button
          type="button"
          class="min-w-0 flex-1 truncate text-left font-mono text-sm tracking-wide select-none"
          :title="visible ? '' : 'Hold to peek'"
          data-origin-gesture="ignore"
          @pointerdown="peek(true)"
          @pointerup="peek(false)"
          @pointerleave="peek(false)"
          @pointercancel="peek(false)"
          @contextmenu.prevent
        >
          <Transition name="swap" mode="out-in">
            <span v-if="visible" :key="password" class="text-foreground">
              <span
                v-for="(c, i) in password"
                :key="i"
                :class="/[0-9]/.test(c) ? 'text-sky-500' : /[^a-zA-Z0-9]/.test(c) ? 'text-rose-500' : ''"
              >{{ c }}</span>
            </span>
            <span v-else-if="!password" class="text-xs text-muted-foreground">Deriving…</span>
            <span v-else class="text-muted-foreground">{{ '•'.repeat(12) }}</span>
          </Transition>
        </button>
        <Button variant="ghost" size="icon-sm" :aria-label="revealed ? 'Hide password' : 'Reveal password'" @click="revealed = !revealed">
          <EyeOff v-if="revealed" />
          <Eye v-else />
        </Button>
        <Button size="icon-sm" class="bg-brand text-brand-foreground hover:bg-brand/90" aria-label="Copy password" @click="copyPassword">
          <Copy />
        </Button>
      </div>

      <div class="flex items-center gap-3 px-1 pt-1">
        <div class="h-1 flex-1 overflow-hidden rounded-full bg-muted">
          <div class="h-full rounded-full transition-all duration-500" :class="strength.tone" :style="{ width: `${strength.pct}%` }" />
        </div>
        <span class="text-[11px] text-muted-foreground tabular-nums">{{ strength.label }} · {{ bits }} bits</span>
        <span class="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <Sparkles class="size-3" /> {{ service.advanced.legacy ? 'legacy' : `#${service.advanced.counter}` }}
        </span>
      </div>
    </div>
  </MethodShell>
</template>

<style scoped>
.swap-enter-active, .swap-leave-active { transition: opacity 120ms, filter 120ms, transform 120ms; }
.swap-enter-from, .swap-leave-to { opacity: 0; filter: blur(4px); transform: translateY(2px); }
</style>
