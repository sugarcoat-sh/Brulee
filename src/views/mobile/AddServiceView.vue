<script setup lang="ts">
import type { OriginGestureFromSelection, OriginGestureStartContext } from '@native-vue-router/core-v2'
import { atScrollEdge, back, gesture, startedIn, useOrigin } from '@native-vue-router/core-v2'
import GestureSurface from '@/components/common/GestureSurface.vue'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import NewServiceForm from '@/components/service/NewServiceForm.vue'
import { armHaptic, navHaptic } from '@/lib/clipboard'
import type { Service } from '@/lib/types'
import { sheetClose } from '@/scene/motions'

/**
 * A page sheet over the (exposed, inert) vault. Dismiss by dragging down from
 * the header, the peeking vault, or anywhere in the form while it is scrolled
 * to the top — or tap the peeking vault.
 */
const props = withDefaults(defineProps<{ initialDomain?: string }>(), { initialDomain: '' })

const origin = useOrigin()
const form = ref<InstanceType<typeof NewServiceForm>>()

/*
 * Focus the first field only once the sheet has fully opened. The sheet
 * mounts as soon as a drag up from the dock starts, so focusing on a timer
 * would open the keyboard mid-drag and shove the half-open sheet upward.
 * A cancelled drag unmounts the sheet before it ever becomes active.
 */
const nodeState = computed(() => origin.scene.nodes.value.find(n => n.key === origin.nodeKey)?.state)
const stopFocus = watch(nodeState, (state) => {
  if (state !== 'active') return
  form.value?.focus()
  queueMicrotask(() => stopFocus())
}, { immediate: true, flush: 'post' })

const scroller = ref<HTMLElement>()
const atTop = ref(true)

const dismissGesture = (from: OriginGestureFromSelection) => from
  .to.down()
  .navigate(ctx => (ctx.canGoBack ? back() : null))
  .onArm(armHaptic)
  .onCommit(navHaptic)
  .animate(sheetClose)

const formAtTop = atScrollEdge(scroller, 'top')
const onGrab = startedIn('[data-grab]')

const gestures = [
  // Anywhere while the form is at the top: the library reserves only the
  // downward pan there, so scrolling the form up stays native.
  dismissGesture(gesture.from.scrollEdge(scroller, 'top')),
  // The header and peeking strip, once the form has scrolled. Never both at
  // once, so a single drag only ever has one gesture.
  dismissGesture(gesture.from.when((ctx: OriginGestureStartContext) => onGrab(ctx) && !formAtTop(ctx))),
]

/*
 * The grab gesture is vertical, so the library gives the host pan-x, which
 * the form would inherit. The form gets what the scroll-edge gesture alone
 * would give it: no downward pan at the top where direction-specific values
 * exist (Safari lacks them and claims the touch from a touchmove instead).
 */
const directionalPan = typeof CSS !== 'undefined' && CSS.supports('touch-action', 'pan-down')
const formTouchAction = computed(() => (atTop.value && directionalPan ? 'pan-x pan-down' : 'manipulation'))

function dismiss() {
  navHaptic()
  return origin.perform(back(sheetClose))
}

async function created(service: Service) {
  await dismiss()
  toast.success(`${service.name} added`, { description: 'Encrypted and queued for sync.' })
}
</script>

<template>
  <GestureSurface as="main" :gestures="gestures" class="sheet-host flex h-full flex-col select-none">
    <!-- Transparent strip: the receding vault shows through; tap to dismiss -->
    <button type="button" data-grab class="h-[calc(env(safe-area-inset-top)+1.75rem)] w-full shrink-0" aria-label="Close" @click="dismiss" />

    <section class="sheet-surface flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-[1.75rem] bg-background">
      <header data-grab class="shrink-0 px-4 pt-2 pb-3">
        <div class="mx-auto mb-2 h-1.5 w-10 rounded-full bg-muted-foreground/30" />
        <div class="flex items-center justify-between">
          <button type="button" class="h-10 px-1 text-[15px] text-brand active:opacity-60" @click="dismiss">Cancel</button>
          <h1 class="text-[17px] font-semibold">New service</h1>
          <button
            type="button"
            class="h-10 px-1 text-[15px] font-semibold text-brand transition active:opacity-60 disabled:text-muted-foreground"
            :disabled="!form?.valid"
            @click="form?.submit()"
          >
            Add
          </button>
        </div>
      </header>

      <div
        ref="scroller"
        class="no-scrollbar flex-1 overflow-y-auto px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+2rem)]"
        :style="{ '--nvo-touch-action': formTouchAction }"
        @scroll.passive="atTop = ($event.target as HTMLElement).scrollTop <= 0"
      >
        <NewServiceForm ref="form" :autofocus="false" :initial-domain="props.initialDomain" @created="created">
          <template #footer="{ valid, problems }">
            <button
              type="submit"
              class="h-13 w-full rounded-2xl bg-brand text-[16px] font-semibold text-brand-foreground shadow-lg shadow-brand/30 transition active:scale-[0.98] disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none"
              :disabled="!valid"
            >
              {{ valid ? 'Add service' : problems[0] }}
            </button>
          </template>
        </NewServiceForm>
      </div>
    </section>
  </GestureSurface>
</template>

<style scoped>
/* Same lift as a page dragged down (liftShadow in scene/motions.ts): a
   hairline plus a wide blur with no negative spread, so it fades out evenly. */
.sheet-surface {
  box-shadow: 0 -1px 0 rgb(0 0 0 / 0.04), 0 -12px 40px rgb(0 0 0 / 0.16);
}
.dark .sheet-surface {
  box-shadow: 0 -1px 0 rgb(255 255 255 / 0.08), 0 -12px 40px rgb(0 0 0 / 0.6);
}
</style>
