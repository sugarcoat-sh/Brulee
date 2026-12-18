<script setup lang="ts">
import { back, gesture, useOrigin } from '@native-vue-router/core-v2'
import GestureSurface from '@/components/common/GestureSurface.vue'
import { ChevronLeft, Copy, ExternalLink, EllipsisVertical, Pencil, Plus, Star, Trash2 } from '@lucide/vue'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import ServiceAvatar from '@/components/common/ServiceAvatar.vue'
import ServiceDetail from '@/components/service/ServiceDetail.vue'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useNow } from '@/composables/useNow'
import { armHaptic, copySecret, haptic, navHaptic } from '@/lib/clipboard'
import { siteUrl } from '@/lib/brand'
import { useVault } from '@/lib/vault'
import { cardCollapse, dragDismiss, slideBack } from '@/scene/motions'

const props = defineProps<{ serviceId: string }>()

const origin = useOrigin()
const vault = useVault()
const now = useNow()
const service = computed(() => vault.byId(props.serviceId))
const detail = ref<InstanceType<typeof ServiceDetail>>()

const scroller = ref<HTMLElement>()

const gestures = [
  // Swipe right anywhere to go back. Edge-only Back fights the OS gestures
  // (Android back strip, iOS Safari history swipe); nothing on this page
  // scrolls horizontally, and the slider opts out with data-origin-gesture.
  gesture.to
    .right()
    .navigate(ctx => (ctx.canGoBack ? back() : null))
    .onArm(armHaptic)
    .onCommit(navHaptic)
    .animate(slideBack),
  // With the page scrolled to the top, drag down anywhere to dismiss it.
  gesture.from
    .scrollEdge(scroller, 'top')
    .to.down()
    .navigate(ctx => (ctx.canGoBack ? back() : null))
    .onArm(armHaptic)
    .onCommit(navHaptic)
    .animate(dragDismiss),
]

function close() {
  navHaptic()
  void origin.perform(back(cardCollapse(props.serviceId)))
}

const password = computed(() => service.value && vault.firstOf(service.value, 'password'))
const otp = computed(() => service.value && vault.firstOf(service.value, 'otp'))
const scrollY = ref(0)
const heroProgress = computed(() => Math.min(1, scrollY.value / 140))

function copyPassword() {
  if (!service.value || !password.value) return
  vault.markUsed(service.value.id)
  void copySecret(vault.passwordAsync(service.value), 'Password')
}
function copyCode() {
  if (!otp.value) return
  void copySecret(vault.codeFor(otp.value, now.value), 'Code')
}

const renaming = ref(false)
const nameDraft = ref('')
const nameInput = ref<HTMLInputElement>()

function rename() {
  nameDraft.value = service.value?.name ?? ''
  renaming.value = true
  // Wait for the dropdown to release focus before grabbing it.
  setTimeout(() => nameInput.value?.select(), 120)
}

function saveName() {
  if (nameDraft.value.trim()) vault.updateService(props.serviceId, { name: nameDraft.value.trim() })
  renaming.value = false
}

async function remove() {
  const removed = vault.removeService(props.serviceId)
  if (!removed) return
  navHaptic()
  await origin.perform(back(slideBack))
  toast(`${removed.service.name} deleted`, {
    action: { label: 'Undo', onClick: () => vault.restoreService(removed) },
  })
}
</script>

<template>
  <GestureSurface as="main" :gestures="gestures" class="relative flex h-full flex-col overflow-hidden bg-background select-none">
    <template v-if="service">
      <!-- Floating nav bar -->
      <header
        class="absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-2 pt-[env(safe-area-inset-top)] transition-colors"
        :class="heroProgress >= 1 ? 'border-b border-border/60 bg-background' : ''"
      >
        <button type="button" class="flex h-11 items-center gap-0.5 rounded-full pr-3 pl-1 text-brand active:opacity-60" @click="close">
          <ChevronLeft class="size-6" /> Vault
        </button>
        <span class="flex-1 truncate text-center font-semibold" :style="{ opacity: heroProgress }">{{ service.name }}</span>
        <button type="button" class="grid size-11 place-items-center rounded-full active:bg-muted" :aria-label="service.favorite ? 'Unfavourite' : 'Favourite'" @click="vault.toggleFavorite(service.id); haptic(6)">
          <Star class="size-5 transition-all duration-300" :class="service.favorite ? 'scale-110 fill-amber-400 text-amber-400' : 'text-muted-foreground'" />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <button type="button" class="grid size-11 place-items-center rounded-full active:bg-muted" aria-label="More">
              <EllipsisVertical class="size-5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-52">
            <DropdownMenuItem @select="rename"><Pencil /> Rename</DropdownMenuItem>
            <DropdownMenuItem @select="detail?.openAddMethod()"><Plus /> Add sign-in method</DropdownMenuItem>
            <DropdownMenuItem as="a" :href="siteUrl(service.domain)" target="_blank" rel="noopener">
              <ExternalLink /> Open {{ service.domain }}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" @select="remove"><Trash2 /> Delete service</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div ref="scroller" class="no-scrollbar flex-1 overflow-y-auto" @scroll.passive="scrollY = ($event.target as HTMLElement).scrollTop">
        <section
          class="hero relative flex flex-col items-center px-6 pt-[calc(env(safe-area-inset-top)+3.5rem)] pb-6 text-center"
          :style="{ opacity: 1 - heroProgress * 0.6, transform: `translateY(${heroProgress * 20}px) scale(${1 - heroProgress * 0.06})` }"
        >
          <ServiceAvatar :name="service.name" :domain="service.domain" size="xl" />
          <form v-if="renaming" class="mt-4 w-full max-w-xs" @submit.prevent="saveName">
            <input
              ref="nameInput"
              v-model="nameDraft"
              class="w-full rounded-xl bg-muted px-3 py-1 text-center text-2xl font-bold tracking-tight outline-none focus:ring-2 focus:ring-brand/40"
              @blur="saveName"
              @keydown.esc="renaming = false"
            >
          </form>
          <h1 v-else class="mt-4 text-2xl font-bold tracking-tight" @dblclick="rename">{{ service.name }}</h1>
          <a :href="siteUrl(service.domain)" target="_blank" rel="noopener" class="mt-0.5 text-sm text-muted-foreground">{{ service.domain }}</a>

          <div class="mt-5 grid w-full max-w-sm gap-2" :class="password && otp ? 'grid-cols-2' : 'grid-cols-1'">
            <button
              v-if="password"
              type="button"
              class="flex h-12 items-center justify-center gap-2 rounded-2xl bg-brand font-semibold text-brand-foreground shadow-lg shadow-brand/30 active:scale-95"
              @click="copyPassword"
            >
              <Copy class="size-4" /> Password
            </button>
            <button
              v-if="otp"
              type="button"
              class="flex h-12 items-center justify-center gap-2 rounded-2xl bg-muted font-semibold active:scale-95"
              @click="copyCode"
            >
              <Copy class="size-4" /> 2FA code
            </button>
          </div>
          <span class="mt-4 h-1 w-9 rounded-full bg-muted-foreground/25" aria-hidden="true" />
        </section>

        <div class="px-4 pb-[calc(env(safe-area-inset-bottom)+2rem)]">
          <ServiceDetail ref="detail" :service="service" />
        </div>
      </div>
    </template>
  </GestureSurface>
</template>

