/*
 * iOS 27 shrinks the page when the keyboard opens, but it scrolls the focused
 * field into view a frame before that, by scrolling the whole page. This app's
 * page can't scroll (each view scrolls inside itself), so once the page has
 * shrunk that scroll snaps back to 0 and the field drops behind the keyboard.
 *
 * When that happens, hand the lost distance to the field's own scroll area:
 * the field stays exactly where iOS put it, in one movement.
 */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p)
    if (overflowY === 'auto' || overflowY === 'scroll') return p
  }
  return null
}

export function installKeyboardReveal() {
  let lastY = scrollY
  addEventListener('scroll', () => {
    const lost = lastY - scrollY
    lastY = scrollY
    const field = document.activeElement
    if (lost <= 0 || !(field instanceof HTMLElement) || !field.matches('input, textarea')) return
    const scroller = scrollParent(field)
    if (scroller) scroller.scrollTop += lost
    // If the scroll area ran out of room, at least bring the field into view.
    field.scrollIntoView({ block: 'nearest' })
  })
}
