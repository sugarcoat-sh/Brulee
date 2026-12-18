<script setup lang="ts">
import { EllipsisVertical, Trash2 } from '@lucide/vue'
import MethodIcon from '@/components/common/MethodIcon.vue'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { MethodKind } from '@/lib/types'

defineProps<{ kind: MethodKind, title: string, subtitle?: string }>()
defineEmits<{ remove: [] }>()

const tint: Record<MethodKind, string> = {
  password: 'bg-violet-500/12 text-violet-500',
  otp: 'bg-sky-500/12 text-sky-500',
  passkey: 'bg-emerald-500/12 text-emerald-500',
}
</script>

<template>
  <section class="method-card group/card rounded-2xl border border-border/70 bg-card p-4 shadow-[0_1px_0_rgb(0_0_0/0.02)] transition-shadow hover:shadow-md">
    <header class="mb-3 flex items-center gap-3">
      <div class="grid size-8 place-items-center rounded-lg [&_svg]:size-4" :class="tint[kind]">
        <MethodIcon :kind="kind" />
      </div>
      <div class="min-w-0 flex-1">
        <h3 class="text-sm leading-tight font-semibold">{{ title }}</h3>
        <p v-if="subtitle" class="truncate text-xs text-muted-foreground">{{ subtitle }}</p>
      </div>
      <slot name="actions" />
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon-sm" class="text-muted-foreground" aria-label="Method options" data-origin-gesture="ignore">
            <EllipsisVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-48">
          <slot name="menu" />
          <DropdownMenuSeparator v-if="$slots.menu" />
          <DropdownMenuItem variant="destructive" @select="$emit('remove')">
            <Trash2 /> Remove {{ title.toLowerCase() }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
    <slot />
  </section>
</template>
