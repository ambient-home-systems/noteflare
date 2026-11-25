/**
 * Keeps the app usable while an on-screen keyboard is open.
 *
 * On iOS the keyboard doesn't shrink the layout viewport: `100dvh` and `position: fixed`
 * still reach behind it, so a full-screen editor's toolbar, or a dialog's input, would
 * sit under the keyboard. The visual viewport does shrink, so we mirror it into CSS:
 *
 *   --vvh  visible height     --vvt  visible top (when iOS scrolls the page up)
 *   html[data-keyboard="open"] while a keyboard covers part of the screen
 *
 * Android Chrome resizes the page itself (viewport meta `interactive-widget=resizes-content`),
 * and these variables then simply match the window.
 */
const KEYBOARD_MIN_PX = 120

export function setupViewport() {
  const vv = window.visualViewport
  if (!vv) return
  const root = document.documentElement
  let frame = 0
  let wasOpen = false
  // Android shrinks the whole window for the keyboard, so compare with the tallest
  // height seen at this width (reset when the width changes, e.g. on rotation).
  let width = window.innerWidth
  let fullHeight = window.innerHeight

  const update = () => {
    frame = 0
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`)
    root.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`)
    if (window.innerWidth !== width) {
      width = window.innerWidth
      fullHeight = window.innerHeight
    }
    fullHeight = Math.max(fullHeight, window.innerHeight)
    const open = fullHeight - vv.height > KEYBOARD_MIN_PX && isTyping()
    if (open !== wasOpen) {
      wasOpen = open
      if (open) root.dataset.keyboard = 'open'
      else delete root.dataset.keyboard
      // The space just changed: bring the field being typed in back into view.
      if (open) requestAnimationFrame(revealFocused)
    }
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update)
  }

  vv.addEventListener('resize', schedule)
  vv.addEventListener('scroll', schedule)
  // Some keyboards open without a resize event arriving first.
  document.addEventListener('focusin', () => setTimeout(schedule, 350))
  document.addEventListener('focusout', () => setTimeout(schedule, 50))
  update()
}

function isTyping() {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  return el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|file|range|color)$/.test((el as HTMLInputElement).type)
}

function revealFocused() {
  const el = document.activeElement as HTMLElement | null
  if (!el || !isTyping()) return
  // Long textareas manage their own caret position; only nudge small fields into view.
  if (el.tagName === 'TEXTAREA' && el.offsetHeight > window.visualViewport!.height / 2) return
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

export const isCoarsePointer = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

/**
 * A search box at the top of a menu (labels, folders): typing goes to the box, not to the menu's
 * typeahead, while arrows, Tab and Escape still move through or close the menu.
 */
export function menuSearchKey(e: { key: string; stopPropagation: () => void; preventDefault: () => void; currentTarget: EventTarget }) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    // Into the list: the first choice (or the last, going up).
    const items = (e.currentTarget as HTMLElement).closest('[role=menu]')?.querySelectorAll<HTMLElement>('[role=menuitem]:not([data-disabled])')
    const to = items && (e.key === 'ArrowDown' ? items[0] : items[items.length - 1])
    if (to) {
      e.preventDefault()
      e.stopPropagation()
      to.focus()
    }
    return
  }
  if (e.key === 'Tab' || e.key === 'Escape') return
  e.stopPropagation()
}

/** Focus a menu's search box once the menu has finished focusing itself (it does so on opening). */
export function focusMenuSearch(input: { current: { focus: () => void } | null }) {
  if (isCoarsePointer()) return // on phones, don't pop the keyboard just for picking one
  requestAnimationFrame(() => requestAnimationFrame(() => input.current?.focus()))
}

/**
 * For the items under a menu's search box: when the list changes as you type, the menu moves under a
 * resting mouse and the browser reports a "move" that didn't happen, which would take focus from the
 * box. Only a real move (one with distance) focuses an item.
 */
export function ignoreStillPointer(e: { movementX: number; movementY: number; preventDefault: () => void }) {
  if (e.movementX === 0 && e.movementY === 0) e.preventDefault()
}
/** Spread on such an item: a pointer that didn't move neither focuses it nor, leaving it, the menu. */
export const stillPointer = { onPointerMove: ignoreStillPointer, onPointerLeave: ignoreStillPointer }
