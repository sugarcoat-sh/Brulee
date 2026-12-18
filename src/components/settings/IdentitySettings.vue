<script setup lang="ts">
import { ChevronDown, Download, LoaderCircle, Lock, LockOpen, Plus, RefreshCw, ScanQrCode, Trash2, Upload } from '@lucide/vue'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import IdentityBadge from '@/components/identity/IdentityBadge.vue'
import Segmented from '@/components/common/Segmented.vue'
import SyncPill from '@/components/common/SyncPill.vue'
import ImportOtpDialog from '@/components/settings/ImportOtpDialog.vue'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { DEFAULT_SERVER, normalizeServer, serverLabel } from '@/lib/api'
import { isPopup, openInTab } from '@/lib/extension'
import { HUES, lock, removeIdentity, renameIdentity, setAutoLock, setHue, setLock, setServer, useIdentities } from '@/lib/identities'
import { identityColor, identityUi } from '@/lib/identityUi'
import type { LockKind } from '@/lib/locks'
import { LOCK_LABEL, passkeysSupported } from '@/lib/locks'
import type { IdentityMeta } from '@/lib/store'
import { isOpen, syncStates } from '@/lib/store'
import { restoreBackup, sealedRecord, syncIdentity, useSync } from '@/lib/sync'
import { useVault } from '@/lib/vault'

/**
 * Every identity on this device, each with its own name, colour, lock,
 * auto-lock and sync server. Changing the lock or server needs the identity
 * open (its secrets are re-sealed or its record re-uploaded).
 */
const { identities } = useIdentities()
const vault = useVault()
const { settings } = useSync()
const expanded = ref<string | null>(null)
const busy = ref<string | null>(null)

// Kept out of the template: a literal URL in an attribute trips vue-tsc 3.3.
const EXAMPLE_URL = 'https://vault.example.com'

const LOCKS = computed(() => [
  { value: 'none', label: 'None' },
  { value: 'pin', label: 'PIN' },
  ...(passkeysSupported() ? [{ value: 'biometric', label: 'Biometric' }] : []),
  { value: 'master', label: 'Master' },
] as { value: LockKind, label: string }[])
const AUTO_LOCK = [
  { value: '1', label: '1m' },
  { value: '5', label: '5m' },
  { value: '15', label: '15m' },
  { value: '60', label: '1h' },
  { value: '0', label: 'Never' },
] as const

/* Drafts for the lock and server editors, per identity. */
const pinDraft = ref('')
const lockDraft = ref<Record<string, LockKind>>({})
const serverMode = ref<Record<string, 'here' | 'custom' | 'local'>>({})
const serverDraft = ref<Record<string, string>>({})

function toggle(identity: IdentityMeta) {
  expanded.value = expanded.value === identity.id ? null : identity.id
  lockDraft.value[identity.id] = identity.lock
  pinDraft.value = ''
  const here = identity.serverUrl && normalizeServer(identity.serverUrl) === normalizeServer(DEFAULT_SERVER)
  serverMode.value[identity.id] = !identity.serverUrl ? 'local' : here ? 'here' : 'custom'
  serverDraft.value[identity.id] = identity.serverUrl && !here ? identity.serverUrl : 'https://'
}

async function run(id: string, action: () => Promise<{ ok: boolean, message?: string } | void>, success?: string) {
  busy.value = id
  try {
    const result = await action()
    if (result && !result.ok) toast.error(result.message ?? 'Something went wrong')
    else if (success) toast.success(success)
  }
  finally {
    busy.value = null
  }
}

function saveLock(identity: IdentityMeta) {
  const kind = lockDraft.value[identity.id]!
  void run(identity.id, () => setLock(identity.id, kind === 'pin' ? { kind, pin: pinDraft.value } : { kind } as never), `Lock set to ${LOCK_LABEL[kind]}`)
}

const targetServer = (identity: IdentityMeta) => {
  const mode = serverMode.value[identity.id]
  return mode === 'local' ? null : mode === 'here' ? normalizeServer(DEFAULT_SERVER) : normalizeServer(serverDraft.value[identity.id] ?? '')
}
const serverChanged = (identity: IdentityMeta) => targetServer(identity) !== (identity.serverUrl && normalizeServer(identity.serverUrl))

function saveServer(identity: IdentityMeta) {
  const target = targetServer(identity)
  void run(identity.id, () => setServer(identity.id, target), target ? 'Uploaded to the new server' : 'Now local only')
}

function exportBackup(identity: IdentityMeta) {
  const ciphertext = sealedRecord(identity.id)
  if (!ciphertext) return
  const backup = { format: 'brulee-identity-backup', v: 1, name: identity.name, exportedAt: new Date().toISOString(), ciphertext }
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `brulee-${identity.name.toLowerCase().replace(/\W+/g, '-')}-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  toast.success('Encrypted backup downloaded', { description: 'Only this identity’s username and master password open it.' })
}

/** 2FA import and backup restore, per identity. */
const importFor = ref<IdentityMeta | null>(null)
const importOpen = computed({ get: () => !!importFor.value, set: v => !v && (importFor.value = null) })
const restoreInput = ref<HTMLInputElement>()
let restoreTarget: IdentityMeta | null = null

/** The extension popup closes when a file picker or camera prompt opens: do these in a tab. */
function startImport(identity: IdentityMeta) {
  if (isPopup) openInTab()
  else importFor.value = identity
}

function chooseBackup(identity: IdentityMeta) {
  if (isPopup) return openInTab()
  restoreTarget = identity
  restoreInput.value?.click()
}

async function onBackupFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !restoreTarget) return
  const result = restoreBackup(restoreTarget.id, await file.text())
  if (result.ok) toast.success(`Backup restored into ${restoreTarget.name}`, { description: `${result.services} services merged; newer edits win.` })
  else toast.error('Couldn’t restore', { description: result.message })
}

function remove(identity: IdentityMeta, fromServer: boolean) {
  const what = fromServer ? `Delete “${identity.name}” from this device and its server? Its services and 2FA keys are gone for good.` : `Remove “${identity.name}” from this device? It stays on its server (if any) and can be added again.`
  if (!confirm(what)) return
  void run(identity.id, async () => {
    const result = await removeIdentity(identity.id, fromServer)
    if (result.ok) vault.forgetCaches()
    return result
  }, fromServer ? 'Identity deleted' : 'Identity removed from this device')
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between gap-3 rounded-2xl border bg-card p-4">
      <div class="min-w-0">
        <div class="flex items-center gap-2 text-sm font-semibold">Sync <SyncPill /></div>
        <p class="mt-1 text-xs text-muted-foreground">Each identity syncs on its own, encrypted on this device first. Servers only see a key and ciphertext.</p>
      </div>
      <Switch v-model="settings.enabled" aria-label="Enable sync" />
    </div>

    <div class="divide-y rounded-2xl border">
      <Collapsible v-for="identity in identities" :key="identity.id" :open="expanded === identity.id">
        <CollapsibleTrigger class="flex w-full items-center gap-3 px-4 py-3 text-left" @click="toggle(identity)">
          <div class="min-w-0 flex-1">
            <IdentityBadge :identity="identity" :locked="!isOpen(identity.id)" class="text-sm font-medium" />
            <p class="truncate text-xs text-muted-foreground">
              {{ identity.username }} · {{ identity.serverUrl ? serverLabel(identity.serverUrl) : 'Local only' }} · {{ LOCK_LABEL[identity.lock] }}
              <template v-if="syncStates[identity.id]?.failure"> · <span class="text-rose-500">{{ syncStates[identity.id]?.failure }}</span></template>
            </p>
          </div>
          <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform duration-300" :class="expanded === identity.id && 'rotate-180'" />
        </CollapsibleTrigger>
        <CollapsibleContent class="collapsible-content">
          <div class="space-y-5 border-t bg-muted/20 px-4 pt-4 pb-5">
            <div v-if="!isOpen(identity.id)" class="flex items-center justify-between gap-3">
              <p class="text-xs text-muted-foreground">Unlock to change its lock or server, export it, or delete it from its server.</p>
              <Button size="sm" @click="identityUi.unlock = identity.id"><LockOpen /> Unlock</Button>
            </div>

            <div class="space-y-1.5">
              <Label :for="`name-${identity.id}`">Name</Label>
              <Input :id="`name-${identity.id}`" :model-value="identity.name" @change="(e: Event) => renameIdentity(identity.id, (e.target as HTMLInputElement).value)" />
              <div class="flex gap-1.5 pt-1">
                <button
                  v-for="hue in HUES"
                  :key="hue"
                  type="button"
                  class="size-6 rounded-full border-2 transition"
                  :class="identity.hue === hue - 1 ? 'border-foreground' : 'border-transparent'"
                  :style="{ background: identityColor(hue - 1) }"
                  :aria-label="`Colour ${hue}`"
                  @click="setHue(identity.id, hue - 1)"
                />
              </div>
            </div>

            <template v-if="isOpen(identity.id)">
              <div class="space-y-2">
                <Label>Lock on this device</Label>
                <Segmented v-model="lockDraft[identity.id]!" :options="LOCKS" size="sm" />
                <Input
                  v-if="lockDraft[identity.id] === 'pin'"
                  v-model="pinDraft"
                  type="password"
                  inputmode="numeric"
                  placeholder="New PIN (4+ digits)"
                  class="text-center font-mono tracking-[0.3em]"
                  @input="pinDraft = pinDraft.replace(/\D/g, '').slice(0, 12)"
                />
                <Button
                  v-if="lockDraft[identity.id] !== identity.lock || lockDraft[identity.id] === 'pin'"
                  size="sm"
                  class="w-full"
                  :disabled="busy === identity.id || (lockDraft[identity.id] === 'pin' && pinDraft.length < 4)"
                  @click="saveLock(identity)"
                >
                  <LoaderCircle v-if="busy === identity.id" class="animate-spin" />
                  {{ lockDraft[identity.id] === 'pin' && identity.lock === 'pin' ? 'Change PIN' : `Use ${LOCK_LABEL[lockDraft[identity.id]!]}` }}
                </Button>
              </div>

              <div v-if="identity.lock !== 'none'" class="flex items-center justify-between gap-3">
                <Label>Lock after inactivity</Label>
                <Segmented :model-value="String(identity.autoLockMinutes)" :options="AUTO_LOCK" size="sm" class="w-56 shrink-0" @update:model-value="(v: string) => setAutoLock(identity.id, Number(v))" />
              </div>

              <div class="space-y-2">
                <Label>Sync</Label>
                <Segmented v-model="serverMode[identity.id]!" :options="[{ value: 'here', label: 'This server' }, { value: 'custom', label: 'Other' }, { value: 'local', label: 'Local only' }]" size="sm" />
                <Input v-if="serverMode[identity.id] === 'custom'" v-model="serverDraft[identity.id]" :placeholder="EXAMPLE_URL" inputmode="url" autocapitalize="off" spellcheck="false" class="font-mono text-sm" />
                <div class="flex gap-2">
                  <Button v-if="serverChanged(identity)" size="sm" class="flex-1" :disabled="busy === identity.id" @click="saveServer(identity)">
                    <LoaderCircle v-if="busy === identity.id" class="animate-spin" />
                    {{ serverMode[identity.id] === 'local' ? 'Stop syncing' : 'Move to this server' }}
                  </Button>
                  <Button v-else-if="identity.serverUrl" size="sm" variant="outline" class="flex-1" :disabled="syncStates[identity.id]?.syncing" @click="syncIdentity(identity.id)">
                    <RefreshCw :class="syncStates[identity.id]?.syncing && 'animate-spin'" /> Sync now
                  </Button>
                </div>
              </div>

              <div class="grid grid-cols-2 gap-2">
                <Button variant="outline" size="sm" @click="startImport(identity)"><ScanQrCode /> Import 2FA codes</Button>
                <Button variant="outline" size="sm" @click="exportBackup(identity)"><Download /> Export backup</Button>
                <Button variant="outline" size="sm" @click="chooseBackup(identity)"><Upload /> Restore backup</Button>
                <Button variant="outline" size="sm" @click="vault.addDemoData(identity.id); toast('Demo services added')"><Plus /> Demo data</Button>
                <Button v-if="identity.lock !== 'none'" variant="outline" size="sm" @click="lock(identity.id).then(() => vault.forgetCaches())"><Lock /> Lock now</Button>
              </div>
            </template>

            <div class="flex flex-wrap gap-2 border-t pt-4">
              <Button variant="ghost" size="sm" class="text-muted-foreground" @click="remove(identity, false)">Remove from this device</Button>
              <Button v-if="identity.serverUrl && isOpen(identity.id)" variant="ghost" size="sm" class="text-destructive" @click="remove(identity, true)">
                <Trash2 /> Delete everywhere
              </Button>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>

    <Button variant="outline" class="w-full" @click="identityUi.add = true"><Plus /> Add identity</Button>
    <input ref="restoreInput" type="file" accept=".json,application/json" class="hidden" @change="onBackupFile">
    <ImportOtpDialog v-if="importFor" v-model:open="importOpen" :identity-id="importFor.id" :identity-name="importFor.name" />
  </div>
</template>
