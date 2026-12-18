<script setup lang="ts">
import { ScanQrCode } from '@lucide/vue'
import { ref } from 'vue'
import { toast } from 'vue-sonner'
import QrScanner from '@/components/common/QrScanner.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { MethodDraft } from '@/lib/draft'
import { cleanSecret, parseOtpauth } from '@/lib/otpauth'
import type { ManualMethodKind } from '@/lib/types'

const draft = defineModel<MethodDraft>({ required: true })
defineProps<{ kinds: ManualMethodKind[], domain: string }>()
const scanning = ref(false)

/** A pasted or scanned otpauth:// link fills every field it carries. */
function applyLink(value: string) {
  if (value.startsWith('otpauth-migration://')) {
    toast.info('That’s a Google Authenticator export', { description: 'Use Settings → Import 2FA codes to bring them all in at once.' })
    return true
  }
  const parsed = parseOtpauth(value)
  if (!parsed) return false
  if (!parsed.ok) {
    toast.error('Can’t use that code', { description: parsed.skipped.reason })
    return true
  }
  const e = parsed.entry
  draft.value.otpSecret = e.secret
  draft.value.otpDigits = String(e.digits)
  draft.value.otpPeriod = String(e.period)
  draft.value.otpAlgorithm = e.algorithm
  if (e.account && !draft.value.username) draft.value.username = e.account
  toast.success('2FA setup imported', { description: [e.issuer, e.account].filter(Boolean).join(' · ') || undefined })
  return true
}

function onSecretInput(value: string | number) {
  const v = String(value).trim()
  if (!applyLink(v)) draft.value.otpSecret = cleanSecret(v)
}

function onScan(text: string) {
  if (!applyLink(text.trim())) toast.error('That QR code isn’t a 2FA setup code')
}
</script>

<template>
  <div class="space-y-4">
    <div v-if="kinds.includes('password')" class="space-y-1.5">
      <Label for="method-username">Username or email</Label>
      <Input
        id="method-username"
        v-model="draft.username"
        placeholder="you@example.com"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
      />
    </div>

    <TransitionGroup name="field" tag="div" class="space-y-4">
      <div v-if="kinds.includes('otp')" key="otp" class="space-y-3 rounded-2xl border border-dashed p-3">
        <div class="space-y-1.5">
          <Label for="otp-secret">2FA setup key</Label>
          <div class="flex gap-2">
            <Input
              id="otp-secret"
              :model-value="draft.otpSecret"
              placeholder="Paste key or otpauth:// link"
              class="font-mono placeholder:font-sans"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              @update:model-value="onSecretInput"
            />
            <Button type="button" variant="outline" size="icon" aria-label="Scan QR code" @click="scanning = true">
              <ScanQrCode />
            </Button>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div class="space-y-1.5">
            <Label>Digits</Label>
            <Select v-model="draft.otpDigits">
              <SelectTrigger class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="6">6 digits</SelectItem>
                <SelectItem value="7">7 digits</SelectItem>
                <SelectItem value="8">8 digits</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div class="space-y-1.5">
            <Label>Period</Label>
            <Select v-model="draft.otpPeriod">
              <SelectTrigger class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="30">30 seconds</SelectItem>
                <SelectItem value="60">60 seconds</SelectItem>
                <SelectItem v-if="!['30', '60'].includes(draft.otpPeriod)" :value="draft.otpPeriod">{{ draft.otpPeriod }} seconds</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

    </TransitionGroup>
    <QrScanner v-model:open="scanning" title="Scan 2FA QR code" @result="onScan" />
  </div>
</template>

<style scoped>
.field-enter-active, .field-leave-active { transition: opacity 220ms, transform 260ms cubic-bezier(.2,.8,.2,1); }
.field-enter-from, .field-leave-to { opacity: 0; transform: translateY(-8px) scale(.98); }
</style>
