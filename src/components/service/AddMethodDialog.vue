<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { isDesktop } from '@/composables/useLayout'
import { useSheetDrag } from '@/composables/useSheetDrag'
import { buildMethods, draftProblems, emptyDraft } from '@/lib/draft'
import type { ManualMethodKind, Service } from '@/lib/types'
import { METHOD_LABEL } from '@/lib/types'
import { useVault } from '@/lib/vault'
import MethodFields from './MethodFields.vue'
import MethodPicker from './MethodPicker.vue'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ service: Service }>()

const vault = useVault()
const kinds = ref<ManualMethodKind[]>([])
const draft = ref(emptyDraft())
const drag = useSheetDrag(open)

/** OTP is one-per-service; passwords may repeat for alt accounts. */
const taken = computed(() => props.service.methods.map(m => m.kind).filter((k): k is 'otp' => k === 'otp'))

watch(open, (isOpen) => {
  if (!isOpen) return
  const missing = (['password', 'otp'] as const).find(k => !props.service.methods.some(m => m.kind === k))
  kinds.value = [missing ?? 'password']
  draft.value = emptyDraft()
  const existing = props.service.methods.find(m => m.kind === 'password')
  if (existing && 'username' in existing) draft.value.username = existing.username
})

const problems = computed(() => draftProblems(kinds.value, draft.value))

function submit() {
  if (problems.value.length) return
  for (const method of buildMethods(kinds.value, draft.value)) vault.addMethod(props.service.id, method)
  toast.success(`${METHOD_LABEL[kinds.value[0]!]} added to ${props.service.name}`)
  open.value = false
}
</script>

<template>
  <Dialog v-if="isDesktop" v-model:open="open">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Add sign-in method</DialogTitle>
        <DialogDescription>Another way to sign in to {{ service.name }}.</DialogDescription>
      </DialogHeader>
      <form id="add-method" class="space-y-4" @submit.prevent="submit">
        <MethodPicker v-model="kinds" :multiple="false" :disabled="taken" />
        <MethodFields v-model="draft" :kinds="kinds" :domain="service.domain" />
      </form>
      <DialogFooter>
        <Button variant="ghost" @click="open = false">Cancel</Button>
        <Button form="add-method" type="submit" :disabled="problems.length > 0">Add method</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Sheet v-else v-model:open="open">
    <SheetContent side="bottom" class="max-h-[90dvh] overflow-y-auto rounded-t-3xl pb-[env(safe-area-inset-bottom)]" :style="drag.style.value">
      <!-- Grab area: the handle and header. -->
      <div class="flex touch-none flex-col gap-4 pt-2 select-none" v-on="drag.handlers">
        <div class="mx-auto h-1.5 w-10 rounded-full bg-muted-foreground/30" />
        <SheetHeader>
          <SheetTitle>Add sign-in method</SheetTitle>
          <SheetDescription>Another way to sign in to {{ service.name }}.</SheetDescription>
        </SheetHeader>
      </div>
      <form class="space-y-4 px-4" @submit.prevent="submit">
        <MethodPicker v-model="kinds" :multiple="false" :disabled="taken" />
        <MethodFields v-model="draft" :kinds="kinds" :domain="service.domain" />
        <SheetFooter class="px-0">
          <Button type="submit" size="lg" class="h-12 rounded-xl" :disabled="problems.length > 0">Add method</Button>
        </SheetFooter>
      </form>
    </SheetContent>
  </Sheet>
</template>
