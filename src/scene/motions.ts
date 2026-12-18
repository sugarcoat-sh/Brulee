import type { OriginChoreographyContext, OriginRect } from '@native-vue-router/core-v2'
import { defineOriginChoreography } from '@native-vue-router/core-v2'

/*
 * Rules every choreography here follows:
 *
 * 1. Compositor-only properties per frame: `transform` and `opacity`. No
 *    `filter`, `clip-path` or animated `box-shadow` — those repaint the whole
 *    page every frame and stutter on phones.
 * 2. "Dimming" is opacity over the scene backdrop (see style.css), which
 *    looks like brightness() but costs nothing. The backdrop is black in dark
 *    mode and light grey in light mode, where pages dim only slightly: black
 *    around a white page clashes with iOS's solid white status bar.
 * 3. Every effect is identity at the progress where its operation comes to
 *    rest, and each reciprocal pair (open/close) starts exactly where the
 *    other ended. Any mismatch shows up as a one-frame "pop" when the library
 *    drops the effect at commit or starts the next one.
 */

const pct = (v: number) => `${(v * 100).toFixed(3)}%`
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** How far the page behind a pushed view recedes. Shared so pairs match. */
const RECEDE_SCALE = 0.94

const isDark = () => document.documentElement.classList.contains('dark')
/** How far a page fades into the backdrop when it falls behind another. */
const dimFor = (darkDim: number) => (isDark() ? darkDim : 0.1)

/** Corner radius of a page shrunk back into a card. */
const CARD_RADIUS = 24

function recede(p: number) {
  return {
    transform: `scale(${mix(1, RECEDE_SCALE, p)})`,
    opacity: 1 - p * dimFor(0.45),
    style: { borderRadius: `${p * CARD_RADIUS}px` },
  }
}

/* ------------------------------------------------------------------ */
/* Zoom: a list row grows into the full service page and shrinks back. */
/* ------------------------------------------------------------------ */

/** Last on-screen rect of each row, so collapse can return to it. */
export const rowRects = new Map<string, OriginRect>()

/** Uniform scale + translate that maps the full page onto the row. */
function rowFrame(serviceId: string, viewport: OriginRect) {
  const rect = rowRects.get(serviceId)
  if (!rect) return { x: viewport.width * 0.05, y: viewport.height * 0.3, s: 0.9 }
  return { x: rect.left - viewport.left, y: rect.top - viewport.top, s: rect.width / viewport.width }
}

/** `t` = 0 → page sits on the row; `t` = 1 → full screen. */
function zoomedPage(serviceId: string, viewport: OriginRect, t: number) {
  const { x, y, s } = rowFrame(serviceId, viewport)
  const q = 1 - t
  const scale = mix(s, 1, t)
  return {
    transform: `translate3d(${x * q}px, ${y * q}px, 0) scale(${scale})`,
    opacity: Math.min(1, t * 1.8),
    // Radius in the page's own pixels, so it reads ~18px on the small card.
    style: { transformOrigin: '0 0', borderRadius: `${(18 / scale) * q}px` },
  }
}

export function cardExpand(serviceId: string) {
  return defineOriginChoreography({
    name: 'card-expand',
    effects: ({ progress, viewport }: OriginChoreographyContext) => {
      const p = clamp01(progress)
      return { source: recede(p), target: zoomedPage(serviceId, viewport, p) }
    },
  })
}

export function cardCollapse(serviceId: string) {
  return defineOriginChoreography({
    name: 'card-collapse',
    effects: ({ progress, viewport }: OriginChoreographyContext) => {
      const p = clamp01(progress)
      return { source: zoomedPage(serviceId, viewport, 1 - p), target: recede(1 - p) }
    },
  })
}

/** Push: a page slides in from the right over the receding one. Reciprocal of slideBack. */
export const slideIn = defineOriginChoreography({
  name: 'slide-in',
  effects: ({ progress }) => {
    const p = clamp01(progress)
    return {
      source: recede(p),
      target: {
        transform: `translate3d(${pct(1 - p)}, 0, 0)`,
        style: { boxShadow: '-24px 0 48px rgb(0 0 0 / 0.35)', borderRadius: `${Math.min(1, (1 - p) * 8) * 28}px` },
      },
    }
  },
})

/** Swipe-right Back: the page slides off 1:1 with the finger. */
export const slideBack = defineOriginChoreography({
  name: 'slide-back',
  effects: ({ progress }) => ({
    source: {
      transform: `translate3d(${pct(progress)}, 0, 0)`,
      // Constant shadow: it sits off-screen at rest and never repaints. The
      // corners round as soon as the page moves, like the drag-down dismiss.
      style: { boxShadow: '-24px 0 48px rgb(0 0 0 / 0.35)', borderRadius: `${Math.min(1, progress * 8) * 28}px` },
    },
    target: recede(1 - progress),
  }),
})

/**
 * Shadow cast upward by a page sliding down over another. No negative spread
 * and a wide blur, so it fades out evenly instead of ending in a visible band.
 * Constant per operation, so it never repaints while the page moves.
 */
const liftShadow = () => (isDark()
  ? '0 -1px 0 rgb(255 255 255 / 0.08), 0 -12px 40px rgb(0 0 0 / 0.6)'
  : '0 -1px 0 rgb(0 0 0 / 0.04), 0 -12px 40px rgb(0 0 0 / 0.16)')

/** Drag the hero down: the page follows the finger down and away. */
export const dragDismiss = defineOriginChoreography({
  name: 'drag-dismiss',
  effects: ({ progress }) => ({
    source: {
      transform: `translate3d(0, ${pct(progress)}, 0) scale(${1 - progress * 0.08})`,
      style: { transformOrigin: '50% 0%', borderRadius: `${Math.min(1, progress * 8) * 28}px`, boxShadow: liftShadow() },
    },
    target: recede(1 - progress),
  }),
})

/* ------------------------------------------------------------------ */
/* Page sheet: the vault recedes into a card behind a rising sheet.   */
/* ------------------------------------------------------------------ */

/** The vault behind an open sheet, shrunk into a card. */
function sheetBacking(p: number) {
  return {
    transform: `translate3d(0, ${p * 10}px, 0) scale(${1 - p * 0.07})`,
    opacity: 1 - p * dimFor(0.4),
    style: { transformOrigin: '50% 0%', borderRadius: `${p * CARD_RADIUS}px` },
  }
}

export const sheetOpen = defineOriginChoreography({
  name: 'sheet-open',
  persistAtRest: true,
  effects: ({ progress }) => ({
    source: sheetBacking(progress),
    target: { transform: `translate3d(0, ${pct(1 - progress)}, 0)` },
  }),
})

export const sheetClose = defineOriginChoreography({
  name: 'sheet-close',
  effects: ({ progress }) => ({
    source: { transform: `translate3d(0, ${pct(progress)}, 0)` },
    target: sheetBacking(1 - progress),
  }),
})

/* ------------------------------------------------------------------ */
/* Settings drawer: the vault and drawer move as one strip.           */
/* ------------------------------------------------------------------ */

export const DRAWER_WIDTH = 0.84
/** Left margin (px) that starts the drawer gesture instead of a row swipe. */
export const DRAWER_ZONE = 56
/** Full drawer travel, so the drawer stays under the finger. */
export const DRAWER_DISTANCE = `${DRAWER_WIDTH * 100}%`

/*
 * The drawer panel's right edge is always glued to the vault's left edge, so
 * nothing overlaps or drifts relative to the finger.
 */
export const drawerOpen = defineOriginChoreography({
  name: 'drawer-open',
  persistAtRest: true,
  effects: ({ progress }) => ({
    source: {
      transform: `translate3d(${pct(progress * DRAWER_WIDTH)}, 0, 0)`,
    },
    target: { transform: `translate3d(${pct((progress - 1) * DRAWER_WIDTH)}, 0, 0)` },
  }),
})

export const drawerClose = defineOriginChoreography({
  name: 'drawer-close',
  effects: ({ progress }) => ({
    source: { transform: `translate3d(${pct(-progress * DRAWER_WIDTH)}, 0, 0)` },
    target: {
      transform: `translate3d(${pct((1 - progress) * DRAWER_WIDTH)}, 0, 0)`,
    },
  }),
})

/* ------------------------------------------------------------------ */
/* Unlock: the lock screen scales away as the vault settles in.       */
/* ------------------------------------------------------------------ */

export const unlockReveal = defineOriginChoreography({
  name: 'unlock-reveal',
  effects: ({ progress }) => ({
    source: { transform: `scale(${1 + progress * 0.08})`, opacity: 1 - progress },
    target: { transform: `scale(${0.94 + progress * 0.06})`, opacity: progress },
  }),
})
