/**
 * Fixes for apps added to the iOS home screen (iOS 27).
 *
 * `display-mode: standalone` can be false there even though the app runs
 * standalone, so detection uses `navigator.standalone` and marks <html> with
 * `ios-standalone` for the CSS (see `.ios-status-strip` in style.css).
 *
 * Viewport bug: iOS draws the page from the very top of the screen, under the
 * status bar, but sizes the viewport as if the status bar took space. The
 * layout viewport (`innerHeight`) is short by exactly the top safe-area inset,
 * which leaves an uncovered band above the home indicator. When that
 * signature matches, `--app-height` sizes the app shell to the full screen and
 * `--app-shortfall` lets other fixed layers (sheets, overlays) reach the
 * bottom edge too.
 * Any other shortfall (the keyboard, for instance) is left alone.
 */
export function installIosStandaloneFixes() {
  if ((navigator as Navigator & { standalone?: boolean }).standalone !== true) return
  const root = document.documentElement
  root.classList.add('ios-standalone')

  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top)'
  document.body.append(probe)

  function fit() {
    const portrait = matchMedia('(orientation: portrait)').matches
    const screenHeight = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height)
    const topInset = parseFloat(getComputedStyle(probe).paddingTop) || 0
    const shortfall = screenHeight - innerHeight
    if (topInset > 0 && Math.abs(shortfall - topInset) <= 2) {
      root.style.setProperty('--app-height', `${screenHeight}px`)
      root.style.setProperty('--app-shortfall', `${shortfall}px`)
    }
    else {
      root.style.removeProperty('--app-height')
      root.style.removeProperty('--app-shortfall')
    }
  }

  fit()
  addEventListener('resize', fit)
  addEventListener('orientationchange', () => requestAnimationFrame(fit))
}

