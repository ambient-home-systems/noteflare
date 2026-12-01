import { describe, expect, it } from 'vitest'
import { TOAST_GAP, toastClearance, toastSpot } from '../src/lib/toastPlace'

describe('toastSpot (M-07)', () => {
  const base = { phone: true, board: true, overlay: false, keyboard: false }

  it('keeps bottom-left on wider screens, whatever is open', () => {
    expect(toastSpot({ ...base, phone: false })).toBe('desk')
    expect(toastSpot({ ...base, phone: false, overlay: true, keyboard: true })).toBe('desk')
  })

  it('puts toasts at the bottom of the board on a phone, in thumb reach', () => {
    expect(toastSpot(base)).toBe('bottom')
  })

  it('goes back to the top whenever a toast could cover a form or the editor (ONB-01)', () => {
    expect(toastSpot({ ...base, overlay: true })).toBe('top') // the editor, a dialog, the drawer, a menu
    expect(toastSpot({ ...base, keyboard: true })).toBe('top') // typing in the search box
    expect(toastSpot({ ...base, board: false })).toBe('top') // the lock screen
  })
})

describe('toastClearance', () => {
  it('starts above the highest control at the bottom of the screen', () => {
    // New note button: 56px tall, 20px + a 34px home indicator from the bottom.
    expect(toastClearance([{ bottom: 54, height: 56 }])).toBe(110 + TOAST_GAP)
    // The selection bar is taller than the button.
    expect(toastClearance([{ bottom: 54, height: 56 }, { bottom: 54, height: 127.5 }])).toBe(182 + TOAST_GAP)
  })

  it('ignores controls that are not displayed, and is null with none', () => {
    expect(toastClearance([{ bottom: 54, height: 0 }])).toBeNull()
    expect(toastClearance([])).toBeNull()
  })
})
