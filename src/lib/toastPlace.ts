/**
 * Where toasts go (M-07).
 *
 * On phones a toast with Undo belongs at the bottom, in thumb reach. ONB-01's rule still holds: a toast
 * never covers a form, the editor's bar or the New note button. So on a phone toasts are at the bottom
 * only on the board itself (`data-toast-board`), stacked above whatever sits at the bottom of the screen
 * there (the New note button, the selection bar: anything marked `data-toast-clear`), and at the top
 * while an editor, a dialog, the drawer or a menu is open, or while the keyboard is up, and on the lock
 * screen. Wider screens keep bottom-left.
 */
export type ToastSpot = 'desk' | 'top' | 'bottom'

export interface ToastState {
  phone: boolean
  /** The board is on screen (`data-toast-board`); elsewhere (the lock screen) there may be a form below. */
  board: boolean
  /** A dialog (the editor, Settings, the drawer…) or a menu is open. */
  overlay: boolean
  /** An on-screen keyboard is open (html[data-keyboard=open], src/lib/viewport.ts). */
  keyboard: boolean
}

export function toastSpot({ phone, board, overlay, keyboard }: ToastState): ToastSpot {
  if (!phone) return 'desk'
  return board && !overlay && !keyboard ? 'bottom' : 'top'
}

/** Gap kept between a toast and the control under it. */
export const TOAST_GAP = 12

/**
 * How far from the bottom of the screen toasts start: above the highest of the fixed controls at the
 * bottom, each given as its CSS `bottom` (already including the home indicator's inset) and its height.
 * Null when there are none, and the toasts only clear the home indicator.
 */
export function toastClearance(controls: { bottom: number; height: number }[]): number | null {
  const tops = controls.filter((c) => c.height > 0).map((c) => c.bottom + c.height)
  return tops.length ? Math.ceil(Math.max(...tops)) + TOAST_GAP : null
}

/** What counts as an open overlay: a modal dialog, an alert dialog or a menu that isn't on its way out. */
export const OVERLAY_SELECTOR = '[role=dialog][data-state=open], [role=alertdialog][data-state=open], [role=menu][data-state=open]'
