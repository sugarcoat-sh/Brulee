<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import AppMark from '@/components/common/AppMark.vue'
import QuickGenerator from '@/components/generator/QuickGenerator.vue'
import IdentitiesPanel from '@/components/identity/IdentitiesPanel.vue'
import { haptic } from '@/lib/clipboard'
import { useIdentities } from '@/lib/identities'

/**
 * Shown while no identity is open. Two panes:
 *  - Generate: derive one password from master + service + options. Nothing saved.
 *  - Identities: unlock one, or add one. Opens first once any exist.
 */
const { identities } = useIdentities()

type Tab = 'generate' | 'account'
const tab = ref<Tab>(identities.value.length ? 'account' : 'generate')
const saveMaster = ref('')

const tabs = computed(() => [
  { id: 'generate' as const, label: 'Generate' },
  { id: 'account' as const, label: identities.value.length ? 'Identities' : 'Add identity' },
])

function select(next: Tab) {
  if (next === tab.value) return
  haptic(6)
  easeHeight()
  tab.value = next
}

/** "Save as identity" from the generator: carry the master over. */
function saveAsIdentity(master: string) {
  saveMaster.value = master
  select('account')
}

/*
 * Pane switching is interruptible: both panes stay mounted in one grid cell
 * and move with plain CSS transitions toward "active" or "inactive". The
 * cell's height follows the active pane (measured live); it only eases while
 * switching, so content changes inside a pane aren't delayed.
 */
const generatePane = ref<HTMLElement>()
const accountPane = ref<HTMLElement>()
const heights = reactive({ generate: 0, account: 0 })
const switching = ref(false)
let switchTimer: ReturnType<typeof setTimeout> | undefined
const paneHeight = computed(() => (heights[tab.value] ? `${heights[tab.value]}px` : undefined))

const observer = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const id = (entry.target as HTMLElement).dataset.pane as Tab
    heights[id] = (entry.target as HTMLElement).offsetHeight
  }
})
onMounted(() => [generatePane.value, accountPane.value].forEach(el => el && observer.observe(el)))
onBeforeUnmount(() => observer.disconnect())

function easeHeight() {
  switching.value = true
  clearTimeout(switchTimer)
  switchTimer = setTimeout(() => (switching.value = false), 420)
}
</script>

<template>
  <main class="lock-bg relative h-full overflow-hidden">
    <!-- Faded out under the status bar, which iOS paints as a solid colour. -->
    <div class="aurora-fade" aria-hidden="true">
      <div class="aurora" />
    </div>

    <div class="no-scrollbar relative z-10 h-full overflow-y-auto overscroll-contain px-5 pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div class="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center">
        <div class="flex flex-col items-center">
          <AppMark class="size-16" />
          <h1 class="mt-4 text-2xl font-semibold tracking-tight">Brulee</h1>
          <p class="mt-1 text-center text-sm text-muted-foreground">Every password, derived. Nothing stored.</p>
        </div>

        <!-- Generate | Sign in -->
        <div class="segmented relative mt-7 grid grid-cols-2 rounded-2xl bg-muted/80 p-1 text-sm font-medium" role="tablist">
          <span
            class="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-xl bg-background shadow-sm transition-transform duration-300 ease-[cubic-bezier(.2,1.1,.3,1)] dark:bg-card"
            :style="{ transform: tab === 'account' ? 'translateX(100%)' : 'none' }"
            aria-hidden="true"
          />
          <button
            v-for="t in tabs"
            :key="t.id"
            type="button"
            role="tab"
            :aria-selected="tab === t.id"
            class="relative z-10 h-10 rounded-xl transition-colors"
            :class="tab === t.id ? 'text-foreground' : 'text-muted-foreground'"
            @click="select(t.id)"
          >
            {{ t.label }}
          </button>
        </div>

        <!--
          Both panes share one grid cell. See the pane notes in the script:
          switching is CSS transitions all the way, so it can be interrupted.
        -->
        <div class="pane-box mt-4 grid" :class="switching && 'is-switching'" :style="{ height: paneHeight }">
          <section
            ref="generatePane"
            data-pane="generate"
            class="pane self-start [grid-area:1/1]"
            :class="tab === 'generate' ? 'is-active' : 'is-before'"
            :inert="tab !== 'generate'"
          >
            <QuickGenerator @save="saveAsIdentity" />
            <p class="mt-5 text-center text-xs leading-relaxed text-muted-foreground/80">
              Passwords are derived on this device from your master password and the service — nothing is saved.
              <button type="button" class="font-medium text-brand" @click="select('account')">
                {{ identities.length ? 'Open an identity' : 'Add an identity' }}
              </button>
              to keep services, 2FA codes and notes.
            </p>
          </section>
          <section
            ref="accountPane"
            data-pane="account"
            class="pane self-start [grid-area:1/1]"
            :class="tab === 'account' ? 'is-active' : 'is-after'"
            :inert="tab !== 'account'"
          >
            <IdentitiesPanel :initial-master="saveMaster" />
            <p class="mt-5 text-center text-xs leading-relaxed text-muted-foreground/80">
              Each identity is a username and master password with its own services, sync and lock. Neither ever leaves this device; a server only sees a key derived from them.
            </p>
          </section>
        </div>
      </div>
    </div>
  </main>
</template>

<style scoped>
.lock-bg { background: var(--background); }

.aurora-fade {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  -webkit-mask-image: linear-gradient(to bottom, transparent env(safe-area-inset-top), #000 calc(env(safe-area-inset-top) + 120px));
  mask-image: linear-gradient(to bottom, transparent env(safe-area-inset-top), #000 calc(env(safe-area-inset-top) + 120px));
}

.aurora {
  position: absolute;
  inset: -40%;
  background:
    radial-gradient(40% 35% at 30% 30%, oklch(0.65 0.2 275 / 0.35), transparent 70%),
    radial-gradient(35% 30% at 70% 60%, oklch(0.7 0.16 200 / 0.28), transparent 70%),
    radial-gradient(30% 30% at 50% 85%, oklch(0.7 0.18 330 / 0.2), transparent 70%);
  filter: blur(40px);
  animation: drift 18s ease-in-out infinite alternate;
}

@keyframes drift {
  to { transform: rotate(25deg) scale(1.1); }
}

.pane {
  transition: transform 380ms cubic-bezier(.2,.9,.25,1), opacity 240ms ease, visibility 0s;
}
.pane.is-before { transform: translateX(-32px); }
.pane.is-after { transform: translateX(32px); }
/* Hidden once faded out, so it can't be read or reached; shown at once on return. */
.pane:not(.is-active) { opacity: 0; pointer-events: none; visibility: hidden; transition-delay: 0s, 0s, 380ms; }
.pane-box.is-switching { transition: height 380ms cubic-bezier(.2,.9,.25,1); }


@media (prefers-reduced-motion: reduce) {
  .aurora-fade {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  -webkit-mask-image: linear-gradient(to bottom, transparent env(safe-area-inset-top), #000 calc(env(safe-area-inset-top) + 120px));
  mask-image: linear-gradient(to bottom, transparent env(safe-area-inset-top), #000 calc(env(safe-area-inset-top) + 120px));
}

.aurora { animation: none; }
}
</style>
