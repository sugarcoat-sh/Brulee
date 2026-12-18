<script setup lang="ts">
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import SecuritySettings from '@/components/settings/SecuritySettings.vue'
import IdentitySettings from '@/components/settings/IdentitySettings.vue'

const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <Dialog v-model:open="open">
    <!-- Fixed height: tabs scroll inside instead of resizing the dialog. -->
    <DialogContent class="flex h-[min(720px,88vh)] flex-col gap-4 overflow-hidden sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>Settings</DialogTitle>
        <DialogDescription>Identities, sync and app preferences.</DialogDescription>
      </DialogHeader>
      <Tabs default-value="identities" class="min-h-0 flex-1">
        <TabsList class="w-full shrink-0">
          <TabsTrigger value="identities">Identities & sync</TabsTrigger>
          <TabsTrigger value="security">App</TabsTrigger>
        </TabsList>
        <TabsContent value="identities" class="-mx-1 min-h-0 overflow-y-auto px-1 pt-3 pb-1"><IdentitySettings /></TabsContent>
        <TabsContent value="security" class="-mx-1 min-h-0 overflow-y-auto px-1 pt-1 pb-1"><SecuritySettings /></TabsContent>
      </Tabs>
    </DialogContent>
  </Dialog>
</template>
