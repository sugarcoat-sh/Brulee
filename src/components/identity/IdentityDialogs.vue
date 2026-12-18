<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { isDesktop } from '@/composables/useLayout'
import { useSheetDrag } from '@/composables/useSheetDrag'
import { identityUi } from '@/lib/identityUi'
import { metaOf } from '@/lib/store'
import AddIdentityForm from './AddIdentityForm.vue'
import UnlockIdentityForm from './UnlockIdentityForm.vue'

/** Unlock / add-identity dialogs (sheets on phones), opened via identityUi. */
const unlocking = computed(() => (identityUi.unlock ? metaOf(identityUi.unlock) : undefined))
const unlockOpen = computed({
  get: () => !!unlocking.value,
  set: v => !v && (identityUi.unlock = null),
})
const addOpen = computed({
  get: () => identityUi.add,
  set: (v) => {
    identityUi.add = v
    if (!v) identityUi.addMaster = ''
  },
})
const unlockDrag = useSheetDrag(unlockOpen)
const addDrag = useSheetDrag(addOpen)

function added(_id: string, imported: boolean) {
  addOpen.value = false
  toast.success(imported ? 'Identity imported' : 'Identity added', { description: imported ? 'Its services synced to this device.' : undefined })
}
</script>

<template>
  <!-- Unlock -->
  <Dialog v-if="isDesktop" v-model:open="unlockOpen">
    <DialogContent class="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>Unlock {{ unlocking?.name }}</DialogTitle>
        <DialogDescription>{{ unlocking?.username }}</DialogDescription>
      </DialogHeader>
      <UnlockIdentityForm v-if="unlocking" :key="unlocking.id" :identity="unlocking" @unlocked="unlockOpen = false" />
    </DialogContent>
  </Dialog>
  <Sheet v-else v-model:open="unlockOpen">
    <SheetContent side="bottom" class="rounded-t-3xl pb-[max(1rem,env(safe-area-inset-bottom))]" :style="unlockDrag.style.value">
      <div class="flex touch-none flex-col gap-4 pt-2 select-none" v-on="unlockDrag.handlers">
        <div class="mx-auto h-1.5 w-10 rounded-full bg-muted-foreground/30" />
        <SheetHeader>
          <SheetTitle>Unlock {{ unlocking?.name }}</SheetTitle>
          <SheetDescription>{{ unlocking?.username }}</SheetDescription>
        </SheetHeader>
      </div>
      <div class="px-4">
        <UnlockIdentityForm v-if="unlocking" :key="unlocking.id" :identity="unlocking" @unlocked="unlockOpen = false" />
      </div>
    </SheetContent>
  </Sheet>

  <!-- Add -->
  <Dialog v-if="isDesktop" v-model:open="addOpen">
    <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Add identity</DialogTitle>
        <DialogDescription>A username and master password with their own services, sync and lock.</DialogDescription>
      </DialogHeader>
      <AddIdentityForm v-if="addOpen" :initial-master="identityUi.addMaster" @added="added" />
    </DialogContent>
  </Dialog>
  <Sheet v-else v-model:open="addOpen">
    <SheetContent side="bottom" class="max-h-[92dvh] overflow-y-auto rounded-t-3xl pb-[max(1rem,env(safe-area-inset-bottom))]" :style="addDrag.style.value">
      <div class="flex touch-none flex-col gap-4 pt-2 select-none" v-on="addDrag.handlers">
        <div class="mx-auto h-1.5 w-10 rounded-full bg-muted-foreground/30" />
        <SheetHeader>
          <SheetTitle>Add identity</SheetTitle>
          <SheetDescription>A username and master password with their own services, sync and lock.</SheetDescription>
        </SheetHeader>
      </div>
      <div class="px-4">
        <AddIdentityForm v-if="addOpen" :initial-master="identityUi.addMaster" @added="added" />
      </div>
    </SheetContent>
  </Sheet>
</template>
