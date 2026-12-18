<script setup lang="ts">
import { ChevronDown, ClipboardPaste, FileUp, LoaderCircle, ScanQrCode, TriangleAlert } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import QrScanner from '@/components/common/QrScanner.vue'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { nameFromDomain, normalizeDomain } from '@/lib/brand'
import { randomId } from '@/lib/derive'
import { faqUrl } from '@/lib/faq'
import type { ImportEntry, ImportResult } from '@/lib/importers'
import { PasswordRequired, readExport, UnknownFormat, WrongPassword } from '@/lib/importers'
import type { SkippedEntry } from '@/lib/otpauth'
import { records } from '@/lib/store'
import type { OtpMethod, Service } from '@/lib/types'
import { useVault } from '@/lib/vault'

/**
 * Imports 2FA codes into one identity from another authenticator's export
 * (file, pasted text, or QR codes). Only 2FA keys: password-manager exports
 * give up their 2FA keys and nothing else.
 */
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ identityId: string, identityName: string }>()

const vault = useVault()
type Step = 'choose' | 'password' | 'review'
const step = ref<Step>('choose')
const busy = ref(false)
const error = ref('')
const pasted = ref('')
const pasting = ref(false)
const scanning = ref(false)
const fileInput = ref<HTMLInputElement>()
const pending = ref<{ text: string, source: string } | null>(null)
const password = ref('')

interface Row extends ImportEntry { key: string, selected: boolean, duplicate: boolean }
const rows = ref<Row[]>([])
const skipped = ref<SkippedEntry[]>([])
const sources = ref<string[]>([])
const passwordsIgnored = ref(0)

watch(open, (isOpen) => {
  if (!isOpen) return
  step.value = 'choose'
  error.value = ''
  pasted.value = ''
  pasting.value = false
  password.value = ''
  pending.value = null
  rows.value = []
  skipped.value = []
  sources.value = []
  passwordsIgnored.value = 0
})

const services = computed(() => Object.values(records[props.identityId]?.items ?? {}) as Service[])

/** Secrets already in this identity (opened locally to spot duplicates). */
function existingSecrets() {
  const set = new Set<string>()
  for (const s of services.value) {
    for (const m of s.methods) if (m.kind === 'otp') set.add(vault.otpSecret(s.id, m))
  }
  return set
}

function addResult(result: ImportResult) {
  const known = existingSecrets()
  const seen = new Set(rows.value.map(r => r.secret))
  for (const e of result.entries) {
    if (seen.has(e.secret)) continue
    seen.add(e.secret)
    const duplicate = known.has(e.secret)
    rows.value.push({ ...e, key: randomId('row'), selected: !duplicate, duplicate })
  }
  skipped.value.push(...result.skipped)
  passwordsIgnored.value += result.passwordsIgnored
  if (!sources.value.includes(result.source)) sources.value.push(result.source)
  step.value = 'review'
}

async function read(text: string, source = 'file') {
  error.value = ''
  busy.value = true
  try {
    addResult(await readExport(text, pending.value ? password.value : undefined))
    pending.value = null
    password.value = ''
  }
  catch (e) {
    if (e instanceof PasswordRequired) {
      pending.value = { text, source: e.source }
      step.value = 'password'
    }
    else if (e instanceof WrongPassword || e instanceof UnknownFormat) error.value = e.message
    else error.value = `Couldn’t read that ${source}: ${(e as Error).message}`
  }
  finally {
    busy.value = false
  }
}

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) await read(await file.text(), 'file')
}

function onScan(text: string) {
  if (!text.startsWith('otpauth')) {
    toast.error('That QR code isn’t a 2FA code or an authenticator export')
    return
  }
  void read(text, 'QR code')
}

const chosen = computed(() => rows.value.filter(r => r.selected && normalizeDomain(r.domain)))

function importSelected() {
  let added = 0
  for (const row of chosen.value) {
    const domain = normalizeDomain(row.domain)
    const method = {
      id: randomId('m'),
      kind: 'otp' as const,
      account: row.account || 'default',
      secret: row.secret,
      digits: row.digits,
      period: row.period,
      algorithm: row.algorithm,
      createdAt: Date.now(),
    } satisfies Omit<OtpMethod, 'secret'> & { secret: string }
    const service = services.value.find(s => s.domain === domain)
    if (service && !service.methods.some(m => m.kind === 'otp')) vault.addMethod(service.id, method)
    else {
      const name = row.issuer || nameFromDomain(domain)
      vault.addService({ domain, name: service ? `${name} (${row.account || 'second'})` : name, methods: [method] }, props.identityId)
    }
    added++
  }
  toast.success(`${added} 2FA code${added === 1 ? '' : 's'} imported into ${props.identityName}`)
  open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="flex max-h-[90dvh] flex-col gap-4 sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Import 2FA codes</DialogTitle>
        <DialogDescription>
          Into {{ identityName }}. From Google Authenticator, Aegis, 2FAS, Proton Authenticator, Ente, andOTP, or any 2FA QR code.
          <a :href="faqUrl('import')" target="_blank" rel="noopener" class="underline underline-offset-2">How to export from each app</a>
        </DialogDescription>
      </DialogHeader>

      <div v-if="step === 'choose'" class="space-y-3">
        <div class="grid gap-2 sm:grid-cols-3">
          <Button variant="outline" class="h-auto flex-col gap-1.5 py-4" @click="scanning = true"><ScanQrCode class="size-5" /> Scan QR codes</Button>
          <Button variant="outline" class="h-auto flex-col gap-1.5 py-4" @click="fileInput?.click()"><FileUp class="size-5" /> Choose file</Button>
          <Button variant="outline" class="h-auto flex-col gap-1.5 py-4" @click="pasting = !pasting"><ClipboardPaste class="size-5" /> Paste text</Button>
        </div>
        <input ref="fileInput" type="file" accept=".json,.2fas,.txt,.csv,application/json,text/plain,text/csv" class="hidden" @change="onFile">
        <div v-if="pasting" class="space-y-2">
          <Textarea v-model="pasted" placeholder="otpauth://totp/… (one per line), or the contents of an export file" class="min-h-28 font-mono text-xs" />
          <Button class="w-full" :disabled="!pasted.trim() || busy" @click="read(pasted, 'text')">Read</Button>
        </div>
        <p class="text-xs text-muted-foreground">
          Google Authenticator: <em>Transfer accounts → Export accounts</em>, then scan each QR code here (or screenshot them and choose the images).
          Exports are read on this device only.
        </p>
      </div>

      <form v-else-if="step === 'password'" class="space-y-3" @submit.prevent="pending && read(pending.text)">
        <Label for="import-password">{{ pending?.source }} export password</Label>
        <Input id="import-password" v-model="password" type="password" autocomplete="off" autofocus />
        <p class="text-xs text-muted-foreground">The password you chose when exporting from {{ pending?.source }}. Decryption happens on this device.</p>
        <Button type="submit" class="w-full" :disabled="!password || busy">
          <LoaderCircle v-if="busy" class="animate-spin" /> Unlock export
        </Button>
      </form>

      <div v-else class="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1">
        <p class="text-xs text-muted-foreground">From {{ sources.join(', ') }}. Check each service’s website: it decides which Brulee service the code joins.</p>
        <div class="divide-y rounded-2xl border">
          <label v-for="row in rows" :key="row.key" class="flex items-center gap-3 px-3 py-2.5">
            <input v-model="row.selected" type="checkbox" class="size-4 accent-current">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium">{{ row.issuer || 'Unnamed' }} <span class="font-normal text-muted-foreground">{{ row.account }}</span></p>
              <p v-if="row.duplicate" class="text-xs text-amber-600 dark:text-amber-400">Already in {{ identityName }}</p>
              <p v-else-if="row.digits !== 6 || row.period !== 30 || row.algorithm !== 'SHA1'" class="text-xs text-muted-foreground">{{ row.digits }} digits · {{ row.period }}s · {{ row.algorithm }}</p>
            </div>
            <Input v-model="row.domain" class="h-8 w-40 shrink-0 text-xs" placeholder="website.com" aria-label="Website" />
          </label>
          <p v-if="!rows.length" class="px-3 py-4 text-sm text-muted-foreground">No 2FA codes Brulee can use were found.</p>
        </div>

        <Collapsible v-if="skipped.length" class="rounded-2xl border">
          <CollapsibleTrigger class="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm">
            <TriangleAlert class="size-4 text-amber-500" /> <span class="flex-1">{{ skipped.length }} not imported</span>
            <ChevronDown class="size-4 text-muted-foreground" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul class="space-y-1 border-t px-3 py-2 text-xs text-muted-foreground">
              <li v-for="(s, i) in skipped" :key="i"><span class="text-foreground">{{ s.label }}</span> — {{ s.reason }}</li>
            </ul>
          </CollapsibleContent>
        </Collapsible>

        <p v-if="passwordsIgnored" class="rounded-2xl bg-muted/50 p-3 text-xs text-muted-foreground">
          This file also had {{ passwordsIgnored }} saved password{{ passwordsIgnored === 1 ? '' : 's' }}. Brulee doesn’t import passwords: it derives
          a new one for each site, which you set when you next sign in. <a :href="faqUrl('passwords')" target="_blank" rel="noopener" class="underline underline-offset-2">Why?</a>
        </p>
        <Button variant="ghost" size="sm" @click="step = 'choose'">Add more from another file or QR code</Button>
      </div>

      <p v-if="error" class="text-sm text-destructive">{{ error }}</p>

      <DialogFooter v-if="step === 'review'">
        <Button variant="ghost" @click="open = false">Cancel</Button>
        <Button :disabled="!chosen.length" @click="importSelected">Import {{ chosen.length }} code{{ chosen.length === 1 ? '' : 's' }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
  <QrScanner v-model:open="scanning" multiple title="Scan 2FA QR codes" description="Scan each QR code: single 2FA codes or Google Authenticator export codes." @result="onScan" />
</template>
