/**
 * Choices about the desktop layout, kept on this device like the theme and the lock time: how wide the
 * open note is, the font its text is edited in, and how wide the sidebar is. Each is a small read/save
 * pair that falls back to the default when storage can't be used (private mode, blocked storage).
 */

export const EDITOR_WIDE_KEY = 'noteflare:editorWide'
export const EDIT_FONT_KEY = 'noteflare:editFont'
export const SIDEBAR_WIDTH_KEY = 'noteflare:sidebarWidth'

function get(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Keep `value`, or forget the key when it's the default (null), so a default device stores nothing. */
function put(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* per-device preference only: for now only */
  }
}

// ------------------------------------------------------------ the expanded editor

/** Whether the open note fills most of a desktop screen. Phones ignore it: their editor is full-screen already. */
export function readEditorWide(): boolean {
  return get(EDITOR_WIDE_KEY) === '1'
}

export function saveEditorWide(wide: boolean): boolean {
  put(EDITOR_WIDE_KEY, wide ? '1' : null)
  return wide
}

// ------------------------------------------------------------ the editing font

/**
 * The font a note's text is edited in. Proportional reads like the note does in Preview; monospace
 * lines up Markdown tables and code. Touch screens always edit in the proportional font.
 */
export type EditFont = 'sans' | 'mono'

export function readEditFont(): EditFont {
  return get(EDIT_FONT_KEY) === 'mono' ? 'mono' : 'sans'
}

const fontListeners = new Set<() => void>()
let fontNow: EditFont | null = null

export function saveEditFont(font: EditFont): EditFont {
  put(EDIT_FONT_KEY, font === 'mono' ? 'mono' : null)
  fontNow = font
  for (const fn of fontListeners) fn()
  return font
}

/** For useSyncExternalStore: an open note follows a change made in Settings straight away. */
export function subscribeEditFont(fn: () => void) {
  fontListeners.add(fn)
  return () => void fontListeners.delete(fn)
}
export const editFontNow = (): EditFont => (fontNow ??= readEditFont())

// ------------------------------------------------------------ the sidebar's width

/** The sidebar's width in rem: dragged between these, 14 by default (double-click on the handle goes back to it). */
export const SIDEBAR_MIN = 12
export const SIDEBAR_MAX = 26
export const SIDEBAR_DEFAULT = 14

/** A width within the limits, to a quarter rem; anything that isn't a number is the default. */
export function clampSidebarWidth(rem: number): number {
  if (!Number.isFinite(rem)) return SIDEBAR_DEFAULT
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(rem * 4) / 4))
}

export function readSidebarWidth(): number {
  const raw = get(SIDEBAR_WIDTH_KEY)
  return raw === null || raw.trim() === '' ? SIDEBAR_DEFAULT : clampSidebarWidth(Number(raw))
}

/** The width a key on the sidebar's handle sets: ←/→ a rem narrower or wider, Home/End the limits; null for other keys. */
export function sidebarWidthForKey(width: number, key: string): number | null {
  if (key === 'ArrowLeft') return clampSidebarWidth(width - 1)
  if (key === 'ArrowRight') return clampSidebarWidth(width + 1)
  if (key === 'Home') return SIDEBAR_MIN
  if (key === 'End') return SIDEBAR_MAX
  return null
}

export function saveSidebarWidth(rem: number): number {
  const width = clampSidebarWidth(rem)
  put(SIDEBAR_WIDTH_KEY, width === SIDEBAR_DEFAULT ? null : String(width))
  return width
}
