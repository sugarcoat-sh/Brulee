<script setup lang="ts">
import { useTimeAgo } from '@vueuse/core'
import { ShieldCheck } from '@lucide/vue'
import { computed } from 'vue'
import type { PasskeyMethod, Service } from '@/lib/types'
import MethodShell from './MethodShell.vue'

/**
 * A passkey Brulee created for this site. Its key is derived, never
 * stored; removing it here only stops Brulee offering it for username-less
 * sign-in. The site keeps the public key until it's removed there too.
 */
const props = defineProps<{ service: Service, method: PasskeyMethod }>()
const emit = defineEmits<{ remove: [] }>()
const created = useTimeAgo(() => props.method.createdAt)
const used = useTimeAgo(() => props.method.lastUsedAt ?? 0)
const CLIENTS = { chrome: 'Browser extension', android: 'Android', ios: 'iPhone / iPad' } as const
const createdOn = computed(() => CLIENTS[props.method.createdOn] ?? 'Brulee')
const account = computed(() => props.method.displayName && props.method.displayName !== props.method.username
  ? `${props.method.displayName} (${props.method.username})`
  : props.method.username)
</script>

<template>
  <MethodShell kind="passkey" title="Passkey" :subtitle="account" @remove="emit('remove')">
    <div class="flex items-center gap-3 rounded-xl bg-emerald-500/8 px-3 py-2.5">
      <ShieldCheck class="size-5 shrink-0 text-emerald-500" />
      <p class="min-w-0 flex-1 text-xs text-muted-foreground">
        When <span class="font-medium text-foreground">{{ method.rpId }}</span> asks for a passkey, choose Brulee:
        the key is rebuilt from this identity, so it works on every device where the identity is open.
      </p>
    </div>
    <dl class="mt-3 grid grid-cols-3 gap-2 text-xs">
      <div class="rounded-lg bg-muted/50 px-2.5 py-2">
        <dt class="text-muted-foreground">Site</dt>
        <dd class="truncate">{{ method.rpId }}</dd>
      </div>
      <div class="rounded-lg bg-muted/50 px-2.5 py-2">
        <dt class="text-muted-foreground">Created</dt>
        <dd class="truncate" :title="createdOn">{{ created }} · {{ createdOn }}</dd>
      </div>
      <div class="rounded-lg bg-muted/50 px-2.5 py-2">
        <dt class="text-muted-foreground">Last used</dt>
        <dd class="truncate">{{ method.lastUsedAt ? used : 'Not yet' }}</dd>
      </div>
    </dl>
    <p class="mt-2 text-[11px] text-muted-foreground">
      Removing it here hides it from Brulee’s list. Also remove it in {{ service.name }}’s security settings.
    </p>
  </MethodShell>
</template>
