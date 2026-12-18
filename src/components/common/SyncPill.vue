<script setup lang="ts">
import { useTimeAgo } from '@vueuse/core'
import { CloudCheck, CloudOff, CloudUpload, HardDrive, LoaderCircle, TriangleAlert } from '@lucide/vue'
import { computed } from 'vue'
import { useSync } from '@/lib/sync'
import { cn } from '@/lib/utils'

const props = withDefaults(defineProps<{ compact?: boolean, class?: string }>(), { compact: false })

const sync = useSync()
const ago = useTimeAgo(() => sync.lastSyncedAt.value ?? 0)

const view = computed(() => {
  switch (sync.status.value) {
    case 'syncing': return { icon: LoaderCircle, label: 'Syncing…', tone: 'text-sky-500', spin: true }
    case 'offline': return { icon: CloudOff, label: 'Offline · saved locally', tone: 'text-amber-500' }
    case 'error': return { icon: TriangleAlert, label: 'Sync failed', tone: 'text-rose-500' }
    case 'disabled': return { icon: CloudOff, label: 'Sync paused', tone: 'text-muted-foreground' }
    case 'local': return { icon: HardDrive, label: 'On this device', tone: 'text-muted-foreground' }
    case 'idle': return { icon: CloudUpload, label: `${sync.pending.value} change${sync.pending.value === 1 ? '' : 's'} pending`, tone: 'text-sky-500' }
    default: return { icon: CloudCheck, label: sync.lastSyncedAt.value ? `Synced ${ago.value}` : 'Synced', tone: 'text-emerald-500' }
  }
})
</script>

<template>
  <button
    type="button"
    :class="cn(
      'inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background/60 px-2.5 py-1 text-xs font-medium text-muted-foreground backdrop-blur transition hover:bg-muted active:scale-95',
      props.class,
    )"
    :title="view.label"
    @click="sync.syncNow()"
  >
    <component :is="view.icon" :class="cn('size-3.5', view.tone, view.spin && 'animate-spin')" />
    <span v-if="!compact" class="truncate">{{ view.label }}</span>
  </button>
</template>
