<script setup lang="ts">
import { Check, Copy, KeyRound, Star } from '@lucide/vue'
import { computed, ref } from 'vue'
import MethodIcon from '@/components/common/MethodIcon.vue'
import OtpRing from '@/components/common/OtpRing.vue'
import ServiceAvatar from '@/components/common/ServiceAvatar.vue'
import { useNow } from '@/composables/useNow'
import { copySecret, haptic } from '@/lib/clipboard'
import type { Service } from '@/lib/types'
import { useVault } from '@/lib/vault'
import { DRAWER_ZONE } from '@/scene/motions'

/**
 * Vault row actions, the same on every row:
 *   swipe → copy password    swipe ← toggle favourite    hold the code → copy it
 * A drag only claims the pointer once it is clearly horizontal, so vertical
 * list scrolling and the scene's left-edge drawer gesture keep working.
 */
const props = defineProps<{ service: Service }>()
const emit = defineEmits<{ open: [el: HTMLElement] }>()

const vault = useVault()
const now = useNow()
const el = ref<HTMLElement>()

const password = computed(() => vault.firstOf(props.service, 'password'))
const otp = computed(() => vault.firstOf(props.service, 'otp'))
const code = computed(() => (otp.value ? vault.codeFor(otp.value, now.value) : ''))
const subtitle = computed(() => {
  const m = props.service.methods[0]
  if (!m) return props.service.domain
  return m.kind === 'otp' ? m.account : m.username || props.service.domain
})
const kinds = computed(() => [...new Set(props.service.methods.map(m => m.kind))])

const leftAction = computed(() => password.value
  ? { label: 'Copy password', icon: KeyRound, bg: 'bg-violet-500' }
  : null)
const rightAction = computed(() => (
  { label: props.service.favorite ? 'Unfavourite' : 'Favourite', icon: Star, bg: 'bg-amber-500' }
))

/* ---- swipe physics ---- */
const THRESHOLD = 84
const EDGE = DRAWER_ZONE
const dx = ref(0)
const dragging = ref(false)
const armed = ref(false)
let start: { x: number, y: number, id: number } | null = null
let claimed = false
let suppressClick = false

function resist(raw: number) {
  const sign = Math.sign(raw)
  const abs = Math.abs(raw)
  if (sign > 0 && !leftAction.value) return raw * 0.15
  return abs <= THRESHOLD ? raw : sign * (THRESHOLD + (abs - THRESHOLD) * 0.35)
}

function onDown(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0) return
  // Leave the screen margin to the scene's drawer gesture.
  if (e.clientX < EDGE) return
  start = { x: e.clientX, y: e.clientY, id: e.pointerId }
  claimed = false
}

function onMove(e: PointerEvent) {
  if (!start || e.pointerId !== start.id) return
  const mx = e.clientX - start.x
  const my = e.clientY - start.y
  if (!claimed) {
    // Same 6px direction lock as the gesture host: vertical → let it scroll.
    if (Math.hypot(mx, my) < 6) return
    if (Math.abs(my) >= Math.abs(mx)) {
      start = null
      return
    }
    claimed = true
    dragging.value = true
    el.value!.setPointerCapture(e.pointerId)
  }
  e.preventDefault()
  dx.value = resist(mx)
  const nowArmed = Math.abs(dx.value) >= THRESHOLD && (dx.value < 0 || !!leftAction.value)
  if (nowArmed !== armed.value) {
    armed.value = nowArmed
    if (nowArmed) haptic(12)
  }
}

function onUp() {
  if (!start) return
  start = null
  if (!claimed) return
  suppressClick = true
  if (armed.value) commit(dx.value > 0 ? 'right' : 'left')
  dragging.value = false
  armed.value = false
  dx.value = 0
}

function commit(direction: 'left' | 'right') {
  if (direction === 'right' && password.value) {
    vault.markUsed(props.service.id)
    void copySecret(vault.passwordAsync(props.service), 'Password', props.service.name)
  }
  else if (direction === 'left') {
    haptic(10)
    vault.toggleFavorite(props.service.id)
  }
}

/* ---- hold the code to copy it (a tap still opens the service) ---- */
const HOLD_MS = 450
const holding = ref(false)
const copied = ref(false)
let hold: { x: number, y: number, timer: ReturnType<typeof setTimeout> } | null = null
let copiedTimer: ReturnType<typeof setTimeout> | undefined

function holdStart(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0) return
  holding.value = true
  hold = { x: e.clientX, y: e.clientY, timer: setTimeout(copyCode, HOLD_MS) }
}

function holdMove(e: PointerEvent) {
  if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 8) holdEnd()
}

function holdEnd() {
  if (hold) clearTimeout(hold.timer)
  hold = null
  holding.value = false
}

function copyCode() {
  holdEnd()
  if (!otp.value || claimed) return
  suppressClick = true
  vault.markUsed(props.service.id)
  void copySecret(code.value, 'Code', `${props.service.name} · ${code.value}`)
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = false), 1200)
}

function onClick() {
  if (suppressClick) {
    suppressClick = false
    return
  }
  emit('open', el.value!)
}
</script>

<template>
  <div class="relative overflow-hidden rounded-2xl">
    <!-- Action backdrops -->
    <div
      v-if="leftAction && dx > 0"
      class="absolute inset-0 flex items-center gap-2 pl-5 text-sm font-medium text-white transition-colors"
      :class="armed ? leftAction.bg : 'bg-muted-foreground/40'"
    >
      <component :is="leftAction.icon" class="size-5 transition-transform duration-200" :class="armed && 'scale-125'" />
      <span :class="armed ? 'opacity-100' : 'opacity-70'">{{ leftAction.label }}</span>
    </div>
    <div
      v-if="dx < 0"
      class="absolute inset-0 flex items-center justify-end gap-2 pr-5 text-sm font-medium text-white transition-colors"
      :class="armed ? rightAction.bg : 'bg-muted-foreground/40'"
    >
      <span :class="armed ? 'opacity-100' : 'opacity-70'">{{ rightAction.label }}</span>
      <component :is="rightAction.icon" class="size-5 transition-transform duration-200" :class="armed && 'scale-125'" />
    </div>

    <!-- Row -->
    <div
      ref="el"
      role="button"
      tabindex="0"
      class="relative flex items-center gap-3 rounded-2xl bg-card px-3 py-3 select-none active:bg-accent"
      :class="dragging ? '' : 'transition-transform duration-500 ease-[cubic-bezier(.2,1.3,.3,1)]'"
      :style="{ transform: `translate3d(${dx}px,0,0)`, touchAction: 'pan-y' }"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
      @click="onClick"
      @keydown.enter="emit('open', el!)"
    >
      <ServiceAvatar :name="service.name" :domain="service.domain" />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <span class="truncate font-semibold">{{ service.name }}</span>
          <Star v-if="service.favorite" class="size-3 shrink-0 fill-amber-400 text-amber-400" />
        </div>
        <div class="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span class="truncate">{{ subtitle }}</span>
          <span class="flex shrink-0 gap-1 [&_svg]:size-3 opacity-70">
            <MethodIcon v-for="k in kinds" :key="k" :kind="k" />
          </span>
        </div>
      </div>
      <div
        v-if="otp"
        class="code -my-2 -mr-1 flex shrink-0 items-center gap-2 rounded-xl py-2 pr-1 pl-2 transition-[transform,background-color] duration-300"
        :class="holding ? 'scale-95 bg-brand/10' : copied ? 'bg-emerald-500/10' : ''"
        aria-label="Hold to copy code"
        @pointerdown="holdStart"
        @pointermove="holdMove"
        @pointerup="holdEnd"
        @pointercancel="holdEnd"
        @pointerleave="holdEnd"
        @contextmenu.prevent
      >
        <Transition name="tick" mode="out-in">
          <span v-if="copied" key="copied" class="flex items-center gap-1 text-[15px] font-semibold text-emerald-600 dark:text-emerald-400">
            <Check class="size-4" /> Copied
          </span>
          <span v-else :key="code" class="font-mono text-[15px] font-semibold tracking-wider tabular-nums">{{ code.slice(0, 3) }} {{ code.slice(3) }}</span>
        </Transition>
        <OtpRing :period="otp.period" :size="20" />
      </div>
      <Copy v-else-if="password" class="size-4 shrink-0 text-muted-foreground/50" />
    </div>
  </div>
</template>

<style scoped>
.tick-enter-active, .tick-leave-active { transition: transform 220ms cubic-bezier(.2,.8,.2,1), opacity 180ms; }
.tick-enter-from { transform: translateY(70%); opacity: 0; }
.tick-leave-to { transform: translateY(-70%); opacity: 0; }
/* No iOS callout or text-selection loupe while holding the code. */
.code { -webkit-touch-callout: none; }
</style>
