<script setup lang="ts">
import { anyOf, forward, gesture, nearEdge, originView, startedIn, useOrigin } from '@native-vue-router/core-v2'
import GestureSurface from '@/components/common/GestureSurface.vue'
import GetAppHint from '@/components/common/GetAppHint.vue'
import { Hash, Menu, Plus, RefreshCw, Search, X } from '@lucide/vue'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import AppMark from '@/components/common/AppMark.vue'
import IdentityChips from '@/components/identity/IdentityChips.vue'
import SyncPill from '@/components/common/SyncPill.vue'
import { armHaptic, haptic, navHaptic } from '@/lib/clipboard'
import { useSync } from '@/lib/sync'
import type { VaultFilter } from '@/lib/types'
import { useVault } from '@/lib/vault'
import { DRAWER_DISTANCE, DRAWER_ZONE, cardExpand, drawerOpen, rowRects, sheetOpen, slideIn } from '@/scene/motions'
import AddServiceView from '@/views/mobile/AddServiceView.vue'
import ServiceView from '@/views/mobile/ServiceView.vue'
import SettingsDrawerView from '@/views/mobile/SettingsDrawerView.vue'
import CategoriesView from '@/views/mobile/CategoriesView.vue'
import ServiceRow from './ServiceRow.vue'

const origin = useOrigin()
const vault = useVault()
const sync = useSync()

/* ---------------- navigation targets ---------------- */

const serviceView = (id: string) => originView(ServiceView, { serviceId: id }, { key: `service-${id}`, name: 'Service' })
const addView = (domain = '') => originView(AddServiceView, { initialDomain: domain }, { key: 'add', name: 'Add service' })
const settingsView = () => originView(SettingsDrawerView, undefined, { key: 'settings', name: 'Settings' })

function open(id: string, el: HTMLElement) {
  rowRects.set(id, el.getBoundingClientRect())
  navHaptic()
  void origin.perform(forward(serviceView(id), cardExpand(id)))
}
function openAdd(domain = '') {
  navHaptic()
  void origin.perform(forward(addView(domain), sheetOpen))
}
function openCategories() {
  navHaptic()
  void origin.perform(forward(originView(CategoriesView, { backLabel: 'Vault' }, { key: 'categories', name: 'Categories' }), slideIn))
}
function openSettings() {
  navHaptic()
  void origin.perform(forward(settingsView(), drawerOpen))
}

/* ---------------- page-owned gestures ---------------- */

const gestures = [
  // Drag right from the left margin or the header to pull the drawer across.
  // The margin is wider than the OS back-gesture strip (~24px on Android), so
  // a drag that starts just inside it still reaches us.
  gesture.from
    .when(anyOf(nearEdge('left', DRAWER_ZONE), startedIn('[data-drawer-zone]')))
    .to.right({ distance: DRAWER_DISTANCE })
    .navigate(() => forward(settingsView()))
    .onArm(armHaptic)
    .onCommit(navHaptic)
    .animate(drawerOpen),
  // Drag the dock upward to pull the add sheet up interactively.
  gesture.from
    .when(startedIn('[data-dock]'))
    .to.up()
    .navigate(() => forward(addView(vault.query.value)))
    .onArm(armHaptic)
    .onCommit(navHaptic)
    .animate(sheetOpen),
]

/* ---------------- list, filters, search ---------------- */

const filters: { id: VaultFilter, label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'favorites', label: 'Favourites' },
  { id: 'password', label: 'Passwords' },
  { id: 'otp', label: '2FA' },
  { id: 'passkey', label: 'Passkeys' },
]
const chipEls = ref<HTMLElement[]>([])
const indicator = ref({ left: 0, width: 0 })

function moveIndicator() {
  const i = filters.findIndex(f => f.id === vault.filter.value)
  const chip = chipEls.value[i]
  if (chip) indicator.value = { left: chip.offsetLeft, width: chip.offsetWidth }
}
watch(vault.filter, () => nextTick(moveIndicator))
onMounted(() => requestAnimationFrame(moveIndicator))

function toggleCategory(key: string) {
  vault.categoryFilter.value = vault.categoryFilter.value === key ? null : key
  haptic(4)
}
const activeCategory = computed(() => (vault.categoryFilter.value ? vault.groupOf(vault.categoryFilter.value) : undefined))

const favorites = computed(() => vault.filter.value === 'all' && !vault.query.value ? vault.visible.value.filter(s => s.favorite) : [])
const rest = computed(() => favorites.value.length ? vault.visible.value.filter(s => !s.favorite) : vault.visible.value)

/* ---------------- large title + pull to sync ---------------- */

const scroller = ref<HTMLElement>()
const scrollY = ref(0)
const titleProgress = computed(() => Math.min(1, Math.max(0, scrollY.value / 56)))

/*
 * The search card sticks FLOAT_GAP below the header. The gap is intentional:
 * once stuck, the card lifts (border + shadow) and the list scrolls around it.
 * It sticks when the title above it has scrolled by its height minus the gap.
 */
const FLOAT_GAP = 8
const titleEl = ref<HTMLElement>()
const titleHeight = ref(56)
onMounted(() => (titleHeight.value = titleEl.value?.offsetHeight ?? 56))
const floating = computed(() => scrollY.value >= titleHeight.value - FLOAT_GAP - 1)

const PULL_TRIGGER = 72
const pull = ref(0)
const pulling = ref(false)
/*
 * Pull-to-sync is direction-locked: it only engages if the touch starts with
 * the list at the top AND its first few pixels are clearly downward. Sideways
 * drags (drawer, row swipes, the filter chips) never move the list.
 */
let pullStart: { x: number, y: number, axis: 'x' | 'y' | null } | null = null

function onTouchStart(e: TouchEvent) {
  const t = e.touches[0]!
  pullStart = e.touches.length === 1 && (scroller.value?.scrollTop ?? 1) <= 0 ? { x: t.clientX, y: t.clientY, axis: null } : null
}
function onTouchMove(e: TouchEvent) {
  if (!pullStart) return
  const t = e.touches[0]!
  const dx = t.clientX - pullStart.x
  const dy = t.clientY - pullStart.y
  if (!pullStart.axis) {
    if (Math.hypot(dx, dy) < 6) return
    pullStart.axis = dy > 0 && dy > Math.abs(dx) * 1.5 ? 'y' : 'x'
  }
  if (pullStart.axis !== 'y') return
  if (dy <= 0) {
    pull.value = 0
    return
  }
  if (e.cancelable) e.preventDefault()
  pulling.value = true
  const next = dy * 0.5
  if (pull.value < PULL_TRIGGER && next >= PULL_TRIGGER) haptic(8)
  pull.value = next
}
function onTouchEnd() {
  if (pull.value >= PULL_TRIGGER) void sync.syncNow()
  pullStart = null
  pulling.value = false
  pull.value = 0
}
const syncing = computed(() => sync.status.value === 'syncing')
const pullOffset = computed(() => (pulling.value ? Math.min(pull.value, 110) : syncing.value ? 52 : 0))
</script>

<template>
  <GestureSurface
    as="main"
    :gestures="gestures"
    class="relative flex h-full flex-col overflow-hidden bg-background select-none"
  >
    <!-- Compact header that fades in as the large title scrolls away -->
    <header
      data-drawer-zone
      class="absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-4 pt-[env(safe-area-inset-top)] transition-[background-color,border-color]"
      :class="titleProgress >= 1 ? 'border-b border-border/60 bg-background' : 'border-b border-transparent'"
    >
      <button type="button" class="-ml-2 grid size-11 place-items-center rounded-full active:bg-muted" aria-label="Open settings" @click="openSettings">
        <Menu class="size-5" />
      </button>
      <span class="text-[17px] font-semibold" :style="{ opacity: titleProgress, transform: `translateY(${(1 - titleProgress) * 6}px)` }">Vault</span>
      <SyncPill compact class="size-9 justify-center p-0" />
    </header>

    <!-- Pull-to-sync indicator -->
    <div
      class="pointer-events-none absolute inset-x-0 z-20 flex justify-center"
      :style="{ top: `calc(env(safe-area-inset-top) + 52px)`, transform: `translateY(${pullOffset - 40}px)`, opacity: Math.min(1, pullOffset / 50), transition: pulling ? 'none' : 'transform 400ms cubic-bezier(.2,1.2,.3,1), opacity 300ms' }"
    >
      <div class="flex items-center gap-2 rounded-full border bg-background px-3 py-1.5 text-xs font-medium shadow-lg">
        <RefreshCw
          class="size-3.5 text-brand"
          :class="syncing && 'animate-spin'"
          :style="!syncing ? { transform: `rotate(${pull * 4}deg)` } : undefined"
        />
        {{ syncing ? 'Syncing encrypted vault…' : pull >= PULL_TRIGGER ? 'Release to sync' : 'Pull to sync' }}
      </div>
    </div>

    <!--
      The host has a horizontal (drawer) and a vertical (dock) gesture, so the
      library gives it touch-action: none. The dock gesture only starts on the
      dock, which sets its own touch-action, so the list keeps vertical
      panning: --nvo-touch-action is what the library applies to descendants.
    -->
    <div
      ref="scroller"
      class="no-scrollbar relative z-10 flex-1 overflow-y-auto overscroll-contain"
      :style="{ '--nvo-touch-action': 'pan-y', 'transform': `translateY(${pullOffset}px)`, 'transition': pulling ? 'none' : 'transform 450ms cubic-bezier(.2,1.2,.3,1)' }"
      @scroll.passive="scrollY = ($event.target as HTMLElement).scrollTop"
      @touchstart.passive="onTouchStart"
      @touchmove="onTouchMove"
      @touchend="onTouchEnd"
      @touchcancel="onTouchEnd"
    >
      <div class="px-4 pt-[calc(env(safe-area-inset-top)+3.25rem)] pb-40">
        <!-- Large title -->
        <div
          ref="titleEl"
          class="flex origin-left items-end justify-between pb-3"
          :style="{ opacity: 1 - titleProgress, transform: `scale(${1 - titleProgress * 0.08})` }"
        >
          <div class="flex items-center gap-3">
            <AppMark class="size-9" />
            <h1 class="text-[34px] leading-none font-bold tracking-tight">Vault</h1>
          </div>
          <SyncPill />
        </div>

        <!-- Identities: filter, unlock, add -->
        <IdentityChips class="-mx-4 mb-3 px-4" data-origin-gesture="ignore" />

        <!-- Search + filters: a card that floats under the header once stuck -->
        <div
          class="search-card sticky top-[calc(env(safe-area-inset-top)+3.25rem+8px)] z-10 -mx-1.5 overflow-hidden rounded-[1.25rem] border bg-background p-1.5"
          :class="floating ? 'is-floating' : 'border-transparent'"
        >
          <label class="flex h-11 items-center gap-2 rounded-[0.875rem] bg-muted/80 px-3 transition focus-within:bg-muted focus-within:ring-2 focus-within:ring-brand/30">
            <Search class="size-4 text-muted-foreground" />
            <input
              v-model="vault.query.value"
              type="search"
              placeholder="Search services, categories, tags"
              class="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted-foreground"
              autocomplete="off"
              autocapitalize="off"
            >
            <button v-if="vault.query.value" type="button" class="text-muted-foreground" aria-label="Clear search" @click="vault.query.value = ''">
              <X class="size-4" />
            </button>
          </label>

          <!-- Filter chips with a sliding indicator -->
          <div class="no-scrollbar relative mt-1.5 flex gap-1 overflow-x-auto" data-origin-gesture="ignore">
            <div
              class="absolute top-0 h-8 rounded-full bg-foreground transition-all duration-300 ease-[cubic-bezier(.2,1.1,.3,1)]"
              :style="{ left: `${indicator.left}px`, width: `${indicator.width}px` }"
            />
            <button
              v-for="f in filters"
              :key="f.id"
              ref="chipEls"
              type="button"
              class="relative h-8 shrink-0 rounded-full px-3.5 text-sm font-medium transition-colors duration-300"
              :class="vault.filter.value === f.id ? 'text-background' : 'text-muted-foreground'"
              @click="vault.filter.value = f.id; haptic(4)"
            >
              {{ f.label }}
              <span class="ml-0.5 text-xs opacity-60">{{ vault.counts.value[f.id] }}</span>
            </button>
          </div>

          <!-- Categories: tap to show one, tap again to clear -->
          <div v-if="vault.categoryGroups.value.length" class="no-scrollbar mt-1.5 flex gap-1 overflow-x-auto" data-origin-gesture="ignore">
            <button
              v-for="g in vault.categoryGroups.value"
              :key="g.key"
              type="button"
              :aria-pressed="vault.categoryFilter.value === g.key"
              class="flex h-7 shrink-0 items-center gap-1 rounded-full border px-3 text-[13px] font-medium transition-colors duration-200"
              :class="vault.categoryFilter.value === g.key ? 'border-brand bg-brand text-brand-foreground' : 'text-muted-foreground'"
              @click="toggleCategory(g.key)"
            >
              <Hash class="size-3 opacity-70" />{{ g.name }}
              <span class="text-xs opacity-60">{{ vault.categoryCounts.value[g.key] ?? 0 }}</span>
            </button>
            <button type="button" class="h-7 shrink-0 rounded-full px-3 text-[13px] font-medium text-brand" @click="openCategories">Edit</button>
          </div>
        </div>

        <!-- Favourites -->
        <section v-if="favorites.length" class="mt-4">
          <h2 class="mb-2 px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Favourites</h2>
          <TransitionGroup name="row" tag="div" class="relative space-y-2">
            <ServiceRow
              v-for="(s, i) in favorites"
              :key="s.id"
              :service="s"
              :style="{ '--i': i }"
              @open="el => open(s.id, el)"
            />
          </TransitionGroup>
        </section>

        <section class="mt-5">
          <h2 v-if="favorites.length" class="mb-2 px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">All services</h2>
          <TransitionGroup name="row" tag="div" class="relative space-y-2">
            <ServiceRow
              v-for="(s, i) in rest"
              :key="s.id"
              :service="s"
              :style="{ '--i': i + favorites.length }"
              @open="el => open(s.id, el)"
            />
          </TransitionGroup>

          <!-- Empty / no results -->
          <Transition name="fade">
            <div v-if="!vault.visible.value.length" class="mt-10 flex flex-col items-center text-center">
              <div class="grid size-16 place-items-center rounded-3xl bg-muted"><Search class="size-6 text-muted-foreground" /></div>
              <p class="mt-4 font-medium">{{ vault.query.value ? `No match for “${vault.query.value}”` : activeCategory ? `Nothing in ${activeCategory.name} yet` : 'Nothing here yet' }}</p>
              <button type="button" class="mt-4 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-brand-foreground active:scale-95" @click="openAdd(vault.query.value)">
                Add {{ vault.query.value || 'a service' }}
              </button>
            </div>
          </Transition>
        </section>

        <p v-if="vault.visible.value.length" class="mt-8 text-center text-[11px] text-muted-foreground/70">
          Swipe → to copy a password · ← to favourite · hold a code to copy it
        </p>

        <GetAppHint variant="vault" />
      </div>
    </div>

    <!-- Dock: tap or drag upward to add -->
    <div class="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center pb-[max(1rem,calc(env(safe-area-inset-bottom)-0.25rem))]">
      <div class="dock-fade absolute inset-x-0 bottom-0 h-32" />
      <button
        type="button"
        data-dock
        class="dock pointer-events-auto relative flex flex-col items-center gap-1.5 rounded-[1.4rem] bg-foreground px-6 pt-2 pb-3 text-background shadow-2xl shadow-black/30 active:scale-95"
        style="touch-action: none"
        @click="openAdd(vault.query.value)"
      >
        <span class="h-1 w-8 rounded-full bg-background/30" />
        <span class="flex items-center gap-2 text-[15px] font-semibold">
          <Plus class="size-5" /> Add service
        </span>
      </button>
    </div>
  </GestureSurface>
</template>

<style scoped>
.row-enter-active {
  transition: opacity 360ms, transform 420ms cubic-bezier(.2,.9,.3,1.15);
  transition-delay: calc(min(var(--i, 0), 10) * 28ms);
}
.row-leave-active { transition: opacity 200ms, transform 220ms; position: absolute; left: 0; right: 0; }
.row-enter-from { opacity: 0; transform: translateY(14px) scale(.98); }
.row-leave-to { opacity: 0; transform: scale(.96); }
.row-move { transition: transform 360ms cubic-bezier(.2,.9,.3,1); }

.fade-enter-active { transition: opacity 300ms 150ms, transform 300ms 150ms; }
.fade-enter-from { opacity: 0; transform: translateY(8px); }

.search-card {
  transition: border-color 200ms ease, box-shadow 250ms ease, background-color 200ms ease;
}
.search-card.is-floating {
  border-color: color-mix(in oklab, var(--border) 70%, transparent);
  box-shadow: 0 10px 30px -12px rgb(0 0 0 / 0.28), 0 2px 6px -2px rgb(0 0 0 / 0.08);
}
/* Shadows barely read on a dark page; lift the surface instead. */
.dark .search-card.is-floating {
  background: color-mix(in oklab, var(--background) 94%, white);
  box-shadow: 0 10px 30px -10px rgb(0 0 0 / 0.7);
}
.dock-fade { background: linear-gradient(to top, var(--background) 30%, transparent); }
</style>
