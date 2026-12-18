<script setup lang="ts">
import { Star } from '@lucide/vue'
import { computed } from 'vue'
import MethodIcon from '@/components/common/MethodIcon.vue'
import OtpRing from '@/components/common/OtpRing.vue'
import ServiceAvatar from '@/components/common/ServiceAvatar.vue'
import { useNow } from '@/composables/useNow'
import type { Service } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useVault } from '@/lib/vault'

const props = defineProps<{ service: Service, selected: boolean }>()
const vault = useVault()
const now = useNow()

const otp = computed(() => vault.firstOf(props.service, 'otp'))
const code = computed(() => (otp.value ? vault.codeFor(otp.value, now.value) : ''))
const username = computed(() => {
  const m = props.service.methods[0]
  return m ? (m.kind === 'otp' ? m.account : m.username) : props.service.domain
})
const kinds = computed(() => [...new Set(props.service.methods.map(m => m.kind))])
</script>

<template>
  <button
    type="button"
    :aria-selected="selected"
    :class="cn(
      'group relative flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors',
      selected ? 'bg-brand/10' : 'hover:bg-muted/70',
    )"
  >
    <span v-if="selected" class="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-brand" />
    <ServiceAvatar :name="service.name" :domain="service.domain" size="sm" />
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-1">
        <span class="truncate text-sm font-medium">{{ service.name }}</span>
        <Star v-if="service.favorite" class="size-3 shrink-0 fill-amber-400 text-amber-400" />
      </div>
      <div class="truncate text-xs text-muted-foreground">{{ username }}</div>
    </div>
    <div v-if="otp" class="flex items-center gap-1.5">
      <span class="font-mono text-xs font-medium tabular-nums text-muted-foreground">{{ code.slice(0, 3) }} {{ code.slice(3) }}</span>
      <OtpRing :period="otp.period" :size="14" :stroke="2" />
    </div>
    <div v-else class="flex gap-1 text-muted-foreground/60 [&_svg]:size-3.5">
      <MethodIcon v-for="k in kinds" :key="k" :kind="k" />
    </div>
  </button>
</template>
