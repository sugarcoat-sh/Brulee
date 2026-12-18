<script setup lang="ts">
import { Check } from '@lucide/vue'
import MethodIcon from '@/components/common/MethodIcon.vue'
import { haptic } from '@/lib/clipboard'
import type { ManualMethodKind } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * Big tappable tiles for choosing sign-in methods. No passkey tile: a passkey
 * is created by the site ("Create a passkey"), with Brulee answering.
 */
const model = defineModel<ManualMethodKind[]>({ required: true })
withDefaults(defineProps<{ multiple?: boolean, disabled?: ManualMethodKind[] }>(), { multiple: true, disabled: () => [] })

const options: { kind: ManualMethodKind, label: string, hint: string, tint: string }[] = [
  { kind: 'password', label: 'Password', hint: 'Generated', tint: 'text-violet-500 bg-violet-500/12' },
  { kind: 'otp', label: '2FA code', hint: 'TOTP', tint: 'text-sky-500 bg-sky-500/12' },
]
</script>

<template>
  <div class="grid grid-cols-2 gap-2" role="group" aria-label="Sign-in methods">
    <button
      v-for="o in options"
      :key="o.kind"
      type="button"
      :disabled="disabled.includes(o.kind)"
      :aria-pressed="model.includes(o.kind)"
      :class="cn(
        'relative flex flex-col items-start gap-2 rounded-2xl border-2 p-3 text-left transition-all duration-200 active:scale-95 disabled:opacity-40',
        model.includes(o.kind) ? 'border-brand bg-brand/5 shadow-[0_8px_24px_-12px] shadow-brand/60' : 'border-border hover:border-foreground/20',
      )"
      @click="() => {
        haptic(6)
        if (!multiple) model = [o.kind]
        else model = model.includes(o.kind) ? model.filter(k => k !== o.kind) : [...model, o.kind]
      }"
    >
      <span :class="cn('grid size-8 place-items-center rounded-lg [&_svg]:size-4', o.tint)"><MethodIcon :kind="o.kind" /></span>
      <span>
        <span class="block text-sm font-semibold">{{ o.label }}</span>
        <span class="block text-[11px] text-muted-foreground">{{ o.hint }}</span>
      </span>
      <span
        :class="cn(
          'absolute top-2.5 right-2.5 grid size-5 place-items-center rounded-full border transition-all duration-200',
          model.includes(o.kind) ? 'scale-100 border-brand bg-brand text-brand-foreground' : 'scale-90 border-border',
        )"
      >
        <Check v-if="model.includes(o.kind)" class="size-3" />
      </span>
    </button>
  </div>
</template>
