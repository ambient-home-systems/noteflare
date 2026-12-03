import { afterEach, describe, expect, it } from 'vitest'
import {
  clampSidebarWidth,
  readEditFont,
  readEditorWide,
  readSidebarWidth,
  saveEditFont,
  saveEditorWide,
  saveSidebarWidth,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  sidebarWidthForKey,
} from '../src/lib/desktopPrefs'

const saved = globalThis.localStorage
afterEach(() => {
  globalThis.localStorage = saved
})
const memory = () => {
  const m = new Map<string, string>()
  globalThis.localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  } as Storage
  return m
}
const broken = () => {
  const fail = () => {
    throw new Error('storage is blocked')
  }
  globalThis.localStorage = { getItem: fail, setItem: fail, removeItem: fail } as unknown as Storage
}

describe('the expanded editor, kept on the device', () => {
  it('is off until chosen, and only the choice to expand is stored', () => {
    const m = memory()
    expect(readEditorWide()).toBe(false)
    expect(saveEditorWide(true)).toBe(true)
    expect(m.get('noteflare:editorWide')).toBe('1')
    expect(readEditorWide()).toBe(true)
    saveEditorWide(false)
    expect(m.size).toBe(0)
    expect(readEditorWide()).toBe(false)
  })

  it('ignores a value it doesn’t understand, and storage that can’t be used', () => {
    const m = memory()
    m.set('noteflare:editorWide', 'true')
    expect(readEditorWide()).toBe(false)
    broken()
    expect(readEditorWide()).toBe(false)
    expect(() => saveEditorWide(true)).not.toThrow()
  })
})

describe('the editing font, kept on the device', () => {
  it('is proportional by default; only monospace is stored', () => {
    const m = memory()
    expect(readEditFont()).toBe('sans')
    saveEditFont('mono')
    expect(m.get('noteflare:editFont')).toBe('mono')
    expect(readEditFont()).toBe('mono')
    saveEditFont('sans')
    expect(m.size).toBe(0)
  })

  it('falls back to proportional for anything else', () => {
    const m = memory()
    m.set('noteflare:editFont', 'comic')
    expect(readEditFont()).toBe('sans')
    broken()
    expect(readEditFont()).toBe('sans')
    expect(() => saveEditFont('mono')).not.toThrow()
  })
})

describe('the sidebar’s width', () => {
  it('stays between 12 and 26 rem, to a quarter rem', () => {
    expect(clampSidebarWidth(4)).toBe(SIDEBAR_MIN)
    expect(clampSidebarWidth(40)).toBe(SIDEBAR_MAX)
    expect(clampSidebarWidth(17.1)).toBe(17)
    expect(clampSidebarWidth(17.4)).toBe(17.5)
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT)
    expect(clampSidebarWidth(Number.POSITIVE_INFINITY)).toBe(SIDEBAR_DEFAULT)
  })

  it('is clamped when read, so a value edited by hand can’t hide the sidebar', () => {
    const m = memory()
    expect(readSidebarWidth()).toBe(SIDEBAR_DEFAULT)
    m.set('noteflare:sidebarWidth', '3')
    expect(readSidebarWidth()).toBe(SIDEBAR_MIN)
    m.set('noteflare:sidebarWidth', '900')
    expect(readSidebarWidth()).toBe(SIDEBAR_MAX)
    m.set('noteflare:sidebarWidth', 'wide')
    expect(readSidebarWidth()).toBe(SIDEBAR_DEFAULT)
    m.set('noteflare:sidebarWidth', '')
    expect(readSidebarWidth()).toBe(SIDEBAR_DEFAULT)
    m.set('noteflare:sidebarWidth', '20.5')
    expect(readSidebarWidth()).toBe(20.5)
  })

  it('stores only a width other than the default, clamped', () => {
    const m = memory()
    expect(saveSidebarWidth(30)).toBe(SIDEBAR_MAX)
    expect(m.get('noteflare:sidebarWidth')).toBe(String(SIDEBAR_MAX))
    saveSidebarWidth(SIDEBAR_DEFAULT)
    expect(m.size).toBe(0)
    broken()
    expect(readSidebarWidth()).toBe(SIDEBAR_DEFAULT)
    expect(saveSidebarWidth(18)).toBe(18)
  })

  it('moves a rem per arrow key, and Home and End go to the limits', () => {
    expect(sidebarWidthForKey(14, 'ArrowRight')).toBe(15)
    expect(sidebarWidthForKey(14, 'ArrowLeft')).toBe(13)
    expect(sidebarWidthForKey(12, 'ArrowLeft')).toBe(SIDEBAR_MIN)
    expect(sidebarWidthForKey(25.5, 'ArrowRight')).toBe(SIDEBAR_MAX)
    expect(sidebarWidthForKey(14, 'Home')).toBe(SIDEBAR_MIN)
    expect(sidebarWidthForKey(14, 'End')).toBe(SIDEBAR_MAX)
    expect(sidebarWidthForKey(14, 'ArrowUp')).toBeNull()
    expect(sidebarWidthForKey(14, 'a')).toBeNull()
  })
})
