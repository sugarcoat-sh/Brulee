<script setup lang="ts">
import { Plus, X } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { isDesktop } from '@/composables/useLayout'
import { cn } from '@/lib/utils'

/**
 * Chips plus a text field. Enter or comma adds what's typed (or the
 * highlighted suggestion), Backspace on an empty field removes the last chip.
 * Values are compared case-insensitively.
 */
const props = withDefaults(defineProps<{
  suggestions?: string[]
  placeholder?: string
  /** Applied to typed values before adding; '' drops them. */
  normalize?: (value: string) => string
  /** Prefix shown on chips, e.g. "#". */
  prefix?: string
  ariaLabel?: string
  /** false: only suggestions can be added. */
  allowCreate?: boolean
  class?: string
}>(), {
  allowCreate: true,
  suggestions: () => [],
  placeholder: 'Add…',
  normalize: (v: string) => v.trim().replace(/\s+/g, ' '),
  prefix: '',
})
const model = defineModel<string[]>({ required: true })

const draft = ref('')
const focused = ref(false)
const highlighted = ref(0)
/** Arrow keys were used, so Enter on an empty field picks the highlighted suggestion. */
const navigated = ref(false)
const inputEl = ref<HTMLInputElement>()

const lower = (v: string) => v.toLowerCase()
const has = (v: string) => model.value.some(m => lower(m) === lower(v))

const options = computed(() => {
  const typed = props.normalize(draft.value)
  const needle = lower(draft.value.trim())
  const matching = props.suggestions.filter(s => !has(s) && lower(s).includes(needle)).slice(0, 8)
  const exact = matching.some(s => lower(s) === lower(typed))
  return [
    ...matching.map(value => ({ value, create: false })),
    ...(props.allowCreate && typed && !exact && !has(typed) ? [{ value: typed, create: true }] : []),
  ]
})
watch(draft, () => {
  highlighted.value = 0
  navigated.value = false
})
const showMenu = computed(() => focused.value && options.value.length > 0 && (draft.value.trim() !== '' || props.suggestions.length > 0))

function add(raw: string) {
  const typed = props.normalize(raw)
  draft.value = ''
  navigated.value = false
  // Without create, typed text only counts if it names a suggestion.
  const value = props.allowCreate ? typed : props.suggestions.find(s => lower(s) === lower(typed))
  if (!value || has(value)) return
  model.value = [...model.value, value]
}
function remove(value: string) {
  model.value = model.value.filter(v => v !== value)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' || (e.key === ',' && draft.value.trim())) {
    if (!draft.value.trim() && !(navigated.value && showMenu.value)) return
    e.preventDefault()
    const option = showMenu.value ? options.value[highlighted.value] : undefined
    add(option && e.key === 'Enter' ? option.value : draft.value)
  }
  else if (e.key === 'Backspace' && !draft.value && model.value.length) {
    model.value = model.value.slice(0, -1)
  }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!options.value.length) return
    e.preventDefault()
    navigated.value = true
    const n = options.value.length
    highlighted.value = (highlighted.value + (e.key === 'ArrowDown' ? 1 : -1) + n) % n
  }
  else if (e.key === 'Escape' && (draft.value || focused.value)) {
    e.stopPropagation()
    draft.value = ''
    inputEl.value?.blur()
  }
}
function onBlur() {
  focused.value = false
  if (draft.value.trim()) add(draft.value)
}
</script>

<template>
  <!-- On phones the menu opens upwards: below the field is where the keyboard is. -->
  <div class="relative">
    <div
      :class="cn('flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border bg-transparent px-1.5 py-1 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30', props.class)"
      @click="inputEl?.focus()"
    >
      <span
        v-for="value in model"
        :key="value"
        class="inline-flex h-6 max-w-full items-center gap-1 rounded-full bg-muted pr-1 pl-2.5 text-xs font-medium"
      >
        <span class="truncate">{{ prefix }}{{ value }}</span>
        <button
          type="button"
          class="grid size-4 place-items-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
          :aria-label="`Remove ${value}`"
          @click.stop="remove(value)"
        >
          <X class="size-3" />
        </button>
      </span>
      <input
        ref="inputEl"
        v-model="draft"
        :placeholder="model.length ? '' : placeholder"
        :aria-label="ariaLabel ?? placeholder"
        class="h-7 min-w-24 flex-1 bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground md:text-sm"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="done"
        @focus="focused = true"
        @blur="onBlur"
        @keydown="onKeydown"
      >
    </div>
    <div
      v-if="showMenu"
      role="listbox"
      :class="isDesktop ? 'top-full mt-1' : 'bottom-full mb-1'"
      class="absolute inset-x-0 z-50 max-h-60 overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg"
    >
      <button
        v-for="(option, i) in options"
        :key="`${option.create}:${option.value}`"
        type="button"
        role="option"
        :aria-selected="i === highlighted"
        class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm"
        :class="i === highlighted ? 'bg-accent text-accent-foreground' : ''"
        @mousedown.prevent="add(option.value)"
        @mouseenter="highlighted = i"
      >
        <Plus v-if="option.create" class="size-3.5 text-muted-foreground" />
        <span v-if="option.create" class="text-muted-foreground">Create</span>
        <span class="truncate font-medium">{{ prefix }}{{ option.value }}</span>
      </button>
    </div>
  </div>
</template>
