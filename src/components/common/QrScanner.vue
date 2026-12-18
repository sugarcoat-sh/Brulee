<script setup lang="ts">
import { CameraOff, ImageUp, LoaderCircle } from '@lucide/vue'
import { onBeforeUnmount, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { haptic } from '@/lib/clipboard'
import { decodeImageFile, decodeVideoFrame } from '@/lib/qr'

/**
 * Scans QR codes with the camera, or from a screenshot. With `multiple`,
 * keeps scanning and emits each new code (Google Authenticator exports come
 * as several QR codes); otherwise closes after the first.
 */
const open = defineModel<boolean>('open', { required: true })
const props = withDefaults(defineProps<{ title?: string, description?: string, multiple?: boolean }>(), {
  title: 'Scan QR code',
  description: 'Point the camera at the code, or choose a screenshot of it.',
  multiple: false,
})
const emit = defineEmits<{ result: [text: string] }>()

const video = ref<HTMLVideoElement>()
const fileInput = ref<HTMLInputElement>()
const starting = ref(false)
const cameraError = ref('')
const fileError = ref('')
const seen = ref<string[]>([])
let stream: MediaStream | null = null
let frame = 0
const scratch = document.createElement('canvas')

function found(text: string) {
  if (seen.value.includes(text)) return
  seen.value = [...seen.value, text]
  haptic(12)
  emit('result', text)
  if (!props.multiple) open.value = false
}

function loop() {
  if (!stream || !video.value) return
  const text = decodeVideoFrame(video.value, scratch)
  if (text) found(text)
  frame = requestAnimationFrame(loop)
}

async function start() {
  cameraError.value = ''
  fileError.value = ''
  seen.value = []
  if (!navigator.mediaDevices?.getUserMedia) {
    cameraError.value = 'This browser can’t use the camera here. Choose a screenshot instead.'
    return
  }
  starting.value = true
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
    if (!open.value) return stop()
    video.value!.srcObject = stream
    await video.value!.play()
    loop()
  }
  catch (error) {
    const name = (error as DOMException).name
    cameraError.value = name === 'NotAllowedError'
      ? 'Camera access was denied. Allow it in settings, or choose a screenshot.'
      : 'No camera available. Choose a screenshot of the QR code instead.'
  }
  finally {
    starting.value = false
  }
}

function stop() {
  cancelAnimationFrame(frame)
  stream?.getTracks().forEach(t => t.stop())
  stream = null
}

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  fileError.value = ''
  for (const file of files) {
    const text = await decodeImageFile(file).catch(() => null)
    if (text) found(text)
    else fileError.value = `No QR code found in ${file.name}.`
  }
}

watch(open, isOpen => (isOpen ? void start() : stop()))
onBeforeUnmount(stop)
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription>{{ description }}</DialogDescription>
      </DialogHeader>
      <div class="relative aspect-square overflow-hidden rounded-2xl bg-black">
        <video ref="video" class="size-full object-cover" playsinline muted />
        <div v-if="!cameraError" class="pointer-events-none absolute inset-[18%] rounded-3xl border-2 border-white/70 shadow-[0_0_0_999px_rgba(0,0,0,.35)]" />
        <div v-if="starting" class="absolute inset-0 grid place-items-center text-white/80"><LoaderCircle class="size-6 animate-spin" /></div>
        <div v-if="cameraError" class="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white/80">
          <div class="space-y-2"><CameraOff class="mx-auto size-6" /><p>{{ cameraError }}</p></div>
        </div>
      </div>
      <p v-if="multiple && seen.length" class="text-sm text-muted-foreground">{{ seen.length }} code{{ seen.length === 1 ? '' : 's' }} scanned. Keep going, or finish.</p>
      <p v-if="fileError" class="text-sm text-destructive">{{ fileError }}</p>
      <DialogFooter class="gap-2 sm:justify-between">
        <input ref="fileInput" type="file" accept="image/*" :multiple="multiple" class="hidden" @change="onFile">
        <Button variant="outline" @click="fileInput?.click()"><ImageUp /> Choose image</Button>
        <Button v-if="multiple" @click="open = false">Done</Button>
        <Button v-else variant="ghost" @click="open = false">Cancel</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
