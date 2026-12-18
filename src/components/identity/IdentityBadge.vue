<script setup lang="ts">
import { Lock } from '@lucide/vue'
import { identityColor } from '@/lib/identityUi'
import type { IdentityMeta } from '@/lib/store'
import { cn } from '@/lib/utils'

/** Colour dot + name, with a lock when the identity is closed. */
withDefaults(defineProps<{ identity: Pick<IdentityMeta, 'name' | 'hue'>, locked?: boolean, dot?: boolean, class?: string }>(), { locked: false, dot: false })
</script>

<template>
  <span v-if="dot" :class="cn('inline-block size-2 shrink-0 rounded-full', $props.class)" :style="{ background: identityColor(identity.hue) }" :title="identity.name" />
  <span v-else :class="cn('inline-flex min-w-0 items-center gap-1.5', $props.class)">
    <span class="inline-block size-2 shrink-0 rounded-full" :style="{ background: identityColor(identity.hue) }" />
    <span class="truncate">{{ identity.name }}</span>
    <Lock v-if="locked" class="size-3 shrink-0 opacity-60" />
  </span>
</template>
