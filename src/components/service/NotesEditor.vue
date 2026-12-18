<script setup lang="ts">
import { useDebounceFn } from '@vueuse/core'
import { Check, Lock } from '@lucide/vue'
import { ref, watch } from 'vue'
import { Textarea } from '@/components/ui/textarea'
import { useVault } from '@/lib/vault'

const props = defineProps<{ serviceId: string, notes: string }>()
const vault = useVault()

const draft = ref(props.notes)
const state = ref<'idle' | 'typing' | 'saved'>('idle')

watch(() => props.serviceId, () => {
  draft.value = props.notes
  state.value = 'idle'
})

const save = useDebounceFn(() => {
  vault.setNotes(props.serviceId, draft.value)
  state.value = 'saved'
}, 600)

function onInput() {
  state.value = 'typing'
  void save()
}
</script>

<template>
  <div class="relative">
    <Textarea
      v-model="draft"
      placeholder="Recovery codes, security questions, account numbers… anything."
      class="field-sizing-content min-h-28 resize-none rounded-xl bg-muted/40 pb-8 font-mono text-[13px] leading-relaxed"
      @input="onInput"
    />
    <div class="pointer-events-none absolute right-3 bottom-2 flex items-center gap-1 text-[11px] text-muted-foreground">
      <Transition name="fade" mode="out-in">
        <span v-if="state === 'typing'" key="t">Saving…</span>
        <span v-else-if="state === 'saved'" key="s" class="inline-flex items-center gap-1 text-emerald-500"><Check class="size-3" /> Saved</span>
        <span v-else key="i" class="inline-flex items-center gap-1"><Lock class="size-3" /> Encrypted</span>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.fade-enter-active, .fade-leave-active { transition: opacity 150ms; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
