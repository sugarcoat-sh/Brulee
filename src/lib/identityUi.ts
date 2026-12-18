import { reactive } from 'vue'

/** Identity dialogs, opened from anywhere (chips, settings, palette) and hosted once in App. */
export const identityUi = reactive({
  /** Identity id to unlock, or null. */
  unlock: null as string | null,
  add: false,
  /** Prefill for the add form (e.g. "Save as identity" from the generator). */
  addMaster: '',
})

export const identityColor = (hue: number, l = 0.68, c = 0.16) => `oklch(${l} ${c} ${hue * 45 + 15})`
