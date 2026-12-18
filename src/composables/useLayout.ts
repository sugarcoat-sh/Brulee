import { useMediaQuery } from '@vueuse/core'

/** Desktop gets the three-pane keyboard-first layout; below it, the gesture app. */
export const isDesktop = useMediaQuery('(min-width: 900px)')
