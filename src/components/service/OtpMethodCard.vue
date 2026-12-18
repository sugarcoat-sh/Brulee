<script setup lang="ts">
import { Copy, KeySquare } from '@lucide/vue'
import { computed, ref } from 'vue'
import OtpRing from '@/components/common/OtpRing.vue'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useNow } from '@/composables/useNow'
import { copySecret } from '@/lib/clipboard'
import type { OtpMethod, Service } from '@/lib/types'
import { useVault } from '@/lib/vault'
import MethodShell from './MethodShell.vue'

const props = defineProps<{ service: Service, method: OtpMethod }>()
const emit = defineEmits<{ remove: [] }>()

const vault = useVault()
const now = useNow()
const showSecret = ref(false)

const code = computed(() => vault.codeFor(props.method, now.value))
const next = computed(() => vault.codeFor(props.method, now.value + props.method.period * 1000))
const remaining = computed(() => props.method.period - Math.floor((now.value / 1000) % props.method.period))
const grouped = (c: string) => c.length === 8 ? `${c.slice(0, 4)} ${c.slice(4)}` : `${c.slice(0, 3)} ${c.slice(3)}`

function copy() {
  vault.markUsed(props.service.id)
  void copySecret(code.value, 'Code', `Valid for ${remaining.value}s`)
}
</script>

<template>
  <MethodShell kind="otp" title="One-time code" :subtitle="`${method.account} · ${method.digits} digits · ${method.period}s`" @remove="emit('remove')">
    <template #menu>
      <DropdownMenuItem @select="showSecret = !showSecret">
        <KeySquare /> {{ showSecret ? 'Hide' : 'Show' }} setup key
      </DropdownMenuItem>
    </template>

    <button
      type="button"
      class="group/code flex w-full items-center gap-4 rounded-xl bg-muted/50 px-4 py-3 text-left transition active:scale-[0.98]"
      @click="copy"
    >
      <div class="min-w-0 flex-1">
        <Transition name="roll" mode="out-in">
          <div :key="code" class="font-mono text-3xl font-semibold tracking-[0.12em] tabular-nums" :class="remaining <= 5 && 'text-rose-500'">
            {{ grouped(code) }}
          </div>
        </Transition>
        <div class="mt-0.5 text-xs text-muted-foreground tabular-nums">
          Next <span class="font-mono">{{ grouped(next) }}</span> in {{ remaining }}s
        </div>
      </div>
      <div class="relative grid place-items-center">
        <OtpRing :period="method.period" :size="44" :stroke="3.5" />
        <Copy class="absolute size-4 text-muted-foreground transition group-hover/code:text-foreground" />
      </div>
    </button>

    <Transition name="fold">
      <div v-if="showSecret" class="mt-2 rounded-xl border border-dashed px-3 py-2 font-mono text-xs break-all text-muted-foreground">
        {{ vault.otpSecret(service.id, method) }} · {{ method.algorithm }}
      </div>
    </Transition>
  </MethodShell>
</template>

<style scoped>
.roll-enter-active, .roll-leave-active { transition: transform 260ms cubic-bezier(.2,.8,.2,1), opacity 200ms, filter 200ms; }
.roll-enter-from { transform: translateY(60%); opacity: 0; filter: blur(3px); }
.roll-leave-to { transform: translateY(-60%); opacity: 0; filter: blur(3px); }
.fold-enter-active, .fold-leave-active { transition: opacity 180ms, transform 180ms; }
.fold-enter-from, .fold-leave-to { opacity: 0; transform: translateY(-4px); }
</style>
