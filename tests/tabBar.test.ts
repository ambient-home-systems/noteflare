import { describe, expect, it } from 'vitest'
import { currentTab, TABS } from '../src/lib/tabBar'
import { PHONE_NARROW, TABBAR_QUERY } from '../src/lib/phone'

describe('tab bar (M-09)', () => {
  it('has Notes, Bookmarks, Reminders and Search', () => expect(TABS).toEqual(['notes', 'bookmarks', 'reminders', 'search']))

  it('marks the place you are in, one at a time', () => {
    expect(currentTab('notes', false)).toBe('notes')
    expect(currentTab('bookmarks', false)).toBe('bookmarks')
    expect(currentTab('reminders', false)).toBe('reminders')
  })

  it('marks none for a drawer-only place, or while the drawer (with its own current row) is open', () => {
    for (const p of ['images', 'archive', 'trash'] as const) expect(currentTab(p, false)).toBe(null)
    expect(currentTab('notes', true)).toBe(null)
  })

  it('is for a narrow phone held upright only', () => {
    expect(TABBAR_QUERY).toBe(`${PHONE_NARROW} and (orientation: portrait)`)
    if (typeof matchMedia === 'function') expect(matchMedia(TABBAR_QUERY).media).not.toBe('not all')
  })
})
