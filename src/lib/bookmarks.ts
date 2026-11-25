/**
 * Bookmarks, kept like linkding keeps them but end-to-end encrypted. A bookmark is an item of
 * kind `bookmark`: `title` and `body` (your notes), `labels` as tags, `category` and `archived`
 * work as for notes; `bookmark` holds the link, description, read-later flag, site name and the
 * id of its encrypted icon. Duplicates are found here, over decrypted links: the server can't.
 */
import { MAX_BOOKMARK_URL, type BookmarkFields } from './crypto'
import { BOOKMARK_KIND, isBookmark } from './kinds'
import { emptyNote, type Note } from './noteModel'
import { matcher } from './search'
import type { Categories } from './categories'

export { BOOKMARK_KIND, isBookmark }
export const MAX_DESCRIPTION = 2000

/**
 * The link to save, from what was typed or shared: http(s) only, the host lowercased. Without a
 * scheme, `https://` is added, but then it has to look like a web address (a dotted host), so a
 * word isn't taken for a site; with one, home-network names like `http://nas:5000` are fine.
 * Null when it isn't a usable web link.
 */
export function normalizeUrl(input: string): string | null {
  let text = input.trim()
  if (!text) return null
  const typedScheme = /^[a-z][a-z0-9+.-]*:/i.test(text)
  if (!typedScheme) text = `https://${text}`
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (!typedScheme && !url.hostname.includes('.')) return null
  if (url.username || url.password) return null // never keep credentials in a saved link
  const out = url.href
  return out.length <= MAX_BOOKMARK_URL ? out : null
}

/** Query parameters that only track where a click came from. */
const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|ref_src|_hsenc|_hsmi)$/i

/**
 * What two links have in common when they are the same page: no scheme, no `www.`, a lowercase
 * host, no trailing slash, no fragment and no tracking parameters. For duplicate detection only.
 */
export function urlKey(input: string): string {
  const normalized = normalizeUrl(input)
  if (!normalized) return input.trim().toLowerCase()
  const url = new URL(normalized)
  const params = [...url.searchParams].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const query = params.length ? `?${new URLSearchParams(params)}` : ''
  const host = url.host.replace(/^www\./, '')
  const path = url.pathname.replace(/\/+$/, '')
  return `${host}${path}${query}`
}

/**
 * The bookmarks in `incoming` (a restored backup) that aren't saved yet, judged by link against
 * the bookmarks here and earlier in the list. Two pages can share a title, so the title isn't used.
 */
export function freshBookmarks<T extends Pick<Note, 'kind' | 'bookmark'>>(incoming: T[], existing: Iterable<Note>): T[] {
  const seen = new Set<string>()
  for (const n of existing) if (isBookmark(n) && !n.trashedAt && n.bookmark) seen.add(urlKey(n.bookmark.url))
  return incoming.filter((p) => {
    if (!p.bookmark) return true
    const key = urlKey(p.bookmark.url)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** A saved bookmark (not in the trash) for the same page, other than `exceptId`. */
export function findDuplicate(url: string, items: Iterable<Note>, exceptId?: string): Note | undefined {
  const key = urlKey(url)
  for (const n of items) if (isBookmark(n) && !n.trashedAt && n.id !== exceptId && n.bookmark && urlKey(n.bookmark.url) === key) return n
  return undefined
}

/** The site, as shown in the list: "example.com" for https://www.example.com/a/b. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Whether a bookmark matches a search: title, link, site, description, notes, labels and folder, accents ignored. */
export function bookmarkMatches(n: Note, query: string, cats: Pick<Categories, 'byId' | 'parentOf'> | null = null): boolean {
  return matcher(query, cats)(n)
}

export interface BookmarkInput {
  url: string
  title?: string
  description?: string
  body?: string
  labels?: string[]
  category?: string
  unread?: boolean
  siteName?: string
  favicon?: string
  /** The preview image: the id of an encrypted file. */
  image?: string
}

/** The `bookmark` object for these fields, leaving out empty ones. */
export function bookmarkFields(f: BookmarkInput): BookmarkFields {
  return {
    url: f.url,
    ...(f.description?.trim() && { description: f.description.trim().slice(0, MAX_DESCRIPTION) }),
    ...(f.unread && { unread: true }),
    ...(f.siteName?.trim() && { siteName: f.siteName.trim().slice(0, 200) }),
    ...(f.favicon && { favicon: f.favicon }),
    ...(f.image && { image: f.image }),
  }
}

/** A new bookmark item. */
export function newBookmark(f: BookmarkInput): Note {
  return {
    ...emptyNote(),
    kind: BOOKMARK_KIND,
    title: (f.title ?? '').trim(),
    body: f.body ?? '',
    labels: f.labels ?? [],
    ...(f.category && { category: f.category }),
    bookmark: bookmarkFields(f),
  }
}

export type BookmarkFilter = 'all' | 'unread' | 'archived'

/** "Read later" on a new bookmark: off until you turn it on, then the last choice made on this device (BM-01). */
export const READ_LATER_KEY = 'noteflare:readLater'
export function readLaterDefault(store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): boolean {
  try {
    return store?.getItem(READ_LATER_KEY) === 'on'
  } catch {
    return false
  }
}
export function rememberReadLater(on: boolean, store: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage) {
  try {
    store?.setItem(READ_LATER_KEY, on ? 'on' : 'off')
  } catch {
    /* per-device preference only */
  }
}

/** The legend for the unread dot, shown under the filters until it's put away on this device. */
export const UNREAD_LEGEND_KEY = 'noteflare:unreadLegend'

/**
 * The bookmarks a list shows: by filter (all and unread leave out archived ones), tag and search, in
 * your order: by position, highest first, as notes are. A new bookmark's position is when it was
 * saved, so until you move one this is newest first.
 */
export function filterBookmarks(
  items: Iterable<Note>,
  opts: { filter: BookmarkFilter; tag?: string; site?: string; query?: string; inScope?: (n: Note) => boolean; categories?: Pick<Categories, 'byId' | 'parentOf'> },
): Note[] {
  const out: Note[] = []
  const matches = matcher(opts.query ?? '', opts.categories ?? null)
  for (const n of items) {
    if (!isBookmark(n) || n.trashedAt || !n.bookmark) continue
    if (opts.inScope && !opts.inScope(n)) continue
    if (opts.filter === 'archived' ? !n.archived : n.archived) continue
    if (opts.filter === 'unread' && !n.bookmark.unread) continue
    if (opts.tag && !n.labels.includes(opts.tag)) continue
    if (opts.site && hostOf(n.bookmark.url) !== opts.site) continue
    if (opts.query && !matches(n)) continue
    out.push(n)
  }
  return out.sort((a, b) => b.position - a.position || b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
}

/** The Wayback Machine's list of saved copies of a page (it can save a new one from there). */
export const waybackUrl = (url: string) => `https://web.archive.org/web/*/${url}`

/** The bookmarklet: opens this app (at `app`, ending in /) in a small window with the current page's link and title. */
export function bookmarkletCode(app: string) {
  return (
    'javascript:(()=>{window.open(' +
    `'${app}?popup=1&bookmark='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title),` +
    `'noteflare-bookmark','width=600,height=760')})()`
  )
}

/** The owner's ready-made iPhone Shortcut (IOS_SHORTCUT_URL from /api/me), if there is one (BM-02). */
let shortcutUrl: string | null = null
export const setIosShortcutUrl = (url: string | undefined) => void (shortcutUrl = url ?? null)
export const iosShortcutUrl = () => shortcutUrl
