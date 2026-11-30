/**
 * The app's addresses, on the History API (no router library).
 *
 *   /                                   → /notes (replaced)
 *   /notes /bookmarks /media /reminders /archive /trash          places in My notes
 *   /nb/<notebook id>/<place>           the same places in a shared notebook
 *   /nb/protected/<place>               Protected (asks who you are before showing anything)
 *   …/note/<note id>                    a note open in the editor
 *   /settings/<tab>                     Settings
 *   ?c=<folder id> | ?c=none            a folder, or no folder
 *   ?l=<label>                          a label (on Notes)
 *   ?q=<search>                         the search box
 *   ?tab=files                          Media's Files tab
 *   ?f=archived | ?f=unread             Bookmarks' filter
 *   ?color=sage&has=tasks,files&nolabel=1   the board's filters (src/lib/noteFilters.ts), not on Bookmarks or Media
 *
 * Ids are random and say nothing about a note. The page title is never a note's title.
 * Everything here is pure, so it's tested without a browser (tests/router.test.ts).
 */

import { hasFilters, readFilters, writeFilters, type NoteFilters } from './noteFilters'

export const PLACES = ['notes', 'bookmarks', 'media', 'reminders', 'archive', 'trash'] as const
export type RoutePlace = (typeof PLACES)[number]

export const SETTINGS_TABS = ['general', 'security', 'people', 'data', 'advanced'] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

export const PROTECTED_SEGMENT = 'protected'

/**
 * Other names for Settings' tabs, so addresses written another way still land: Appearance is in
 * General, Sharing (shared links) in Your data, and About in Advanced.
 */
const SETTINGS_ALIASES: Record<string, SettingsTab> = { appearance: 'general', sharing: 'data', about: 'advanced' }

export interface Route {
  /** null: My notes; 'protected': Protected; otherwise a shared notebook's id. */
  notebook: string | null
  place: RoutePlace
  /** A folder id, 'none' (no folder), or none chosen. */
  category?: string
  label?: string
  query?: string
  /** Media: the Files tab. */
  files?: boolean
  /** Bookmarks: a filter other than all of them. */
  filter?: 'archived' | 'unread'
  /** The board's filters (Notes, a label, Reminders, Archive, Trash). */
  filters?: NoteFilters
  /** A note open in the editor. */
  note?: string
  /** Settings is open, on this tab. */
  settings?: SettingsTab
}

const ID = /^[A-Za-z0-9-]{1,64}$/

/** The path below the app's base (`/` normally, `/demo/` in the demo build), without it. */
export function stripBase(pathname: string, base = '/'): string {
  const b = base.endsWith('/') ? base : base + '/'
  if (pathname === b.slice(0, -1)) return '/'
  return pathname.startsWith(b) ? '/' + pathname.slice(b.length) : pathname
}

/**
 * Read an address. Returns null for one that isn't the app's (a typo, an old link): the caller
 * shows Notes. `/` is Notes too; the caller replaces it with `/notes`.
 */
export function parseRoute(pathname: string, search = ''): Route | null {
  const parts = pathname.split('/').filter(Boolean).map(decodeSegment)
  if (parts.some((p) => p === null)) return null
  const seg = parts as string[]
  const params = new URLSearchParams(search)
  if (!seg.length) return { notebook: null, place: 'notes' }

  if (seg[0] === 'settings') {
    const tab = (SETTINGS_ALIASES[seg[1] ?? ''] ?? seg[1] ?? 'general') as SettingsTab
    if (seg.length > 2 || !SETTINGS_TABS.includes(tab)) return null
    return { notebook: null, place: 'notes', settings: tab }
  }

  let notebook: string | null = null
  let i = 0
  if (seg[0] === 'nb') {
    if (!seg[1] || !ID.test(seg[1])) return null
    notebook = seg[1]
    i = 2
  } else if (seg[0] === PROTECTED_SEGMENT) {
    // /protected/notes, as the review wrote it, is /nb/protected/notes.
    notebook = PROTECTED_SEGMENT
    i = 1
  }
  const place = (seg[i] ?? 'notes') as RoutePlace
  if (!PLACES.includes(place)) return null
  i += seg[i] ? 1 : 0
  let note: string | undefined
  if (seg[i] === 'note') {
    if (!seg[i + 1] || !ID.test(seg[i + 1])) return null
    note = seg[i + 1]
    i += 2
  } else if (seg[i] && seg[i].length >= 16 && ID.test(seg[i]) && i === seg.length - 1) {
    // Also read /notes/<note id> (the place, then the note; ids are UUIDs, so a short word isn't one): the same as /notes/note/<note id>.
    note = seg[i]
    i += 1
  }
  if (i !== seg.length) return null

  const route: Route = { notebook, place }
  const c = params.get('c')
  if (c && (c === 'none' || ID.test(c))) route.category = c
  const l = params.get('l')
  if (l && place === 'notes') route.label = l
  const q = params.get('q')
  if (q) route.query = q
  if (place === 'media' && (params.get('tab') === 'files' || params.get('media') === 'files')) route.files = true
  const f = params.get('f')
  if (place === 'bookmarks' && (f === 'archived' || f === 'unread')) route.filter = f
  if (boardPlace(place)) {
    const filters = readFilters(params)
    if (hasFilters(filters)) route.filters = filters
  }
  if (note) route.note = note
  return route
}

/** Places that list notes as cards, where the board's filters apply. */
const boardPlace = (p: RoutePlace) => p !== 'bookmarks' && p !== 'media'

/** Write an address for a route (below the base, which the caller adds). Settings ignores the rest. */
export function routePath(r: Route): string {
  if (r.settings) return `/settings/${r.settings}`
  let path = r.notebook ? `/nb/${encodeURIComponent(r.notebook)}/${r.place}` : `/${r.place}`
  if (r.note) path += `/note/${encodeURIComponent(r.note)}`
  const params = new URLSearchParams()
  if (r.category) params.set('c', r.category)
  if (r.label && r.place === 'notes') params.set('l', r.label)
  if (r.place === 'media' && r.files) params.set('tab', 'files')
  if (r.place === 'bookmarks' && r.filter) params.set('f', r.filter)
  if (r.filters && boardPlace(r.place)) writeFilters(r.filters, params)
  if (r.query) params.set('q', r.query)
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

/** How to record going from one route to the next: a new history entry, or the same one changed. */
export function historyMode(from: Route | null, to: Route): 'push' | 'replace' | 'none' {
  if (!from) return 'replace'
  if (routePath(from) === routePath(to)) return 'none'
  // Moving between Settings' tabs is one stop in the history: Back leaves Settings.
  if (from.settings && to.settings) return 'replace'
  // Typing in the search box changes the address without filling the history.
  const { query: _a, ...a } = from
  const { query: _b, ...b } = to
  if (routePath(a) === routePath(b)) return 'replace'
  return 'push'
}

/** The tab's title: NoteFlare and the place, never a note's title or anything from Protected. */
export function pageTitle(placeName: string | null): string {
  return placeName ? `${placeName} · NoteFlare` : 'NoteFlare'
}

function decodeSegment(s: string): string | null {
  try {
    return decodeURIComponent(s)
  } catch {
    return null
  }
}

/** Launch parameters (src/lib/launch.ts) are read once and removed; the app's own stay. */
export const LAUNCH_PARAMS = ['new', 'bookmark', 'title', 'popup', 'share_title', 'share_text', 'share_url']

/** The query string without launch parameters, `?` included when anything is left. */
export function withoutLaunchParams(search: string): string {
  const p = new URLSearchParams(search)
  for (const k of LAUNCH_PARAMS) p.delete(k)
  const s = p.toString()
  return s ? `?${s}` : ''
}
