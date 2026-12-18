<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import NewServiceForm from '@/components/service/NewServiceForm.vue'
import type { Service } from '@/lib/types'

const open = defineModel<boolean>('open', { required: true })
defineProps<{ initialDomain?: string }>()
const emit = defineEmits<{ created: [service: Service] }>()

function created(service: Service) {
  open.value = false
  emit('created', service)
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>New service</DialogTitle>
        <DialogDescription>Only the website is required — the password is derived, not stored.</DialogDescription>
      </DialogHeader>
      <NewServiceForm :initial-domain="initialDomain" @created="created">
        <template #footer="{ valid, problems }">
          <div class="flex items-center justify-between gap-3 pt-2">
            <p class="text-xs text-muted-foreground">{{ valid ? 'Ready' : problems[0] }}</p>
            <div class="flex gap-2">
              <Button type="button" variant="ghost" @click="open = false">Cancel</Button>
              <Button type="submit" :disabled="!valid" class="bg-brand text-brand-foreground hover:bg-brand/90">
                Add service <Kbd class="bg-white/15 text-inherit">↵</Kbd>
              </Button>
            </div>
          </div>
        </template>
      </NewServiceForm>
    </DialogContent>
  </Dialog>
</template>
