/**
 * What the quick switcher (Ctrl/⌘+K, docs/PLAN.md section 13) lists, and in what order. Everything
 * here is pure: the notebook hands it what it has decrypted, and tests/switcher.test.ts checks it.
 *
 * - Empty, it lists the notes opened last on this device (ids only, in localStorage; Protected's in
 *   memory only, so nothing about them outlives locking it).
 * - As you type: notes and bookmarks, then folders, labels, notebooks, places and commands.
 * - Notes are ranked by title first (starts with what's typed, then holds every word), then by
 *   text, the most recently edited first within each. The open notebook comes before the others.
 * - Protected is looked in only from inside Protected, and then nowhere else (the caller passes
 *   only its books).
 */
import type { Note } from './noteModel'
import type { Categories } from './categories'
import { isBookmark, isCategory, isFiled } from './kinds'
import { haystack, matchesTerms, searchTerms, searchText } from './search'
import { byLastEdited } from './sortNotes'

/** A notebook the switcher looks in. `id` is as in addresses: null for My notes, 'protected', or a shared notebook's id. */
export interface SwitcherBook {
  id: string | null
  name: string
  /** Its notes, bookmarks and folders, as decrypted here. */
  items: Iterable<Note>
  cats: Categories
}

export type CommandId = 'newNote' | 'newChecklist' | 'newBookmark' | 'templates' | 'sync' | 'lock' | 'theme' | 'shortcuts'

/** A place to go: one of the board's places, or a Settings tab ("settings:general"). */
export interface SwitcherEntry<Id extends string = string> {
  id: Id
  name: string
}

export type SwitcherHit =
  | { kind: 'item'; item: Note; book: SwitcherBook; folder: string; line: string; byText: boolean }
  | { kind: 'folder'; id: string; title: string; parent: string; book: SwitcherBook }
  | { kind: 'label'; label: string; book: SwitcherBook }
  | { kind: 'notebook'; id: string | null; name: string }
  | { kind: 'place'; id: string; name: string }
  | { kind: 'command'; id: CommandId; name: string }

export type SwitcherSection = 'recent' | 'edited' | 'items' | 'folders' | 'labels' | 'notebooks' | 'places' | 'commands'

/** At most this many notes and bookmarks are listed for a search. */
export const MAX_ITEMS = 50
/** At most this many folders, labels, notebooks, places and commands each. */
export const MAX_OTHERS = 8
/** Notes remembered as opened on this device. */
export const MAX_RECENT = 20
/** Shown when the box is empty. */
export const SHOW_RECENT = 10

/** The commands someone may run: a viewer of a shared notebook makes nothing in it. */
export function switcherCommands(canWrite: boolean): CommandId[] {
  return [...(canWrite ? (['newNote', 'newChecklist', 'newBookmark', 'templates'] as const) : []), 'sync', 'lock', 'theme', 'shortcuts']
}

/** A note's name in the switcher: its title, else its first line, else a bookmark's link. */
export type NameOf = (n: Note) => string

/** Most recently edited first, as Sort's Last edited (src/lib/sortNotes.ts): a pin or a move doesn't count. */
const recent = byLastEdited

/** Markdown taken off a line, for showing it as plain text. */
const plainLine = (l: string) =>
  l
    .replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|#{1,6}\s+|>\s*)/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .trim()

/**
 * A line of a note's text to show under its name: the first that holds a word searched for (when
 * the note was found by its text), else the first line that isn't its name. A bookmark shows its
 * description.
 */
export function switcherLine(n: Note, name: string, terms: readonly string[] = []): string {
  const text = isBookmark(n) ? (n.bookmark?.description ?? '') : n.body
  const lines = text.split('\n').map(plainLine).filter(Boolean)
  const hit = terms.length ? lines.find((l) => terms.some((t) => searchText(l).includes(t))) : undefined
  const line = hit ?? lines.find((l) => l !== name) ?? ''
  return line.length > 140 ? `${line.slice(0, 139).trimEnd()}…` : line
}

const folderOf = (n: Note, cats: Categories): string => {
  const c = n.category ? cats.byId.get(n.category) : undefined
  return c?.title ?? ''
}

const itemHit = (item: Note, book: SwitcherBook, name: NameOf, terms: readonly string[], byText: boolean): SwitcherHit => ({
  kind: 'item',
  item,
  book,
  folder: folderOf(item, book.cats),
  line: switcherLine(item, name(item), byText ? terms : []),
  byText,
})

/** Notes and bookmarks a search looks at: not folders, not in the trash. */
const listed = (n: Note) => isFiled(n) && !n.trashedAt

/**
 * Notes and bookmarks for a search, best first: the first book's (the open notebook) before the
 * others'; within a book, names that start with what's typed, then names that hold every word, then
 * notes whose text, labels or folder do; the most recently edited first within each.
 */
export function rankItems(query: string, books: readonly SwitcherBook[], name: NameOf, limit = MAX_ITEMS): SwitcherHit[] {
  const terms = searchTerms(query)
  if (!terms.length) return []
  const whole = searchText(query).trim()
  const out: SwitcherHit[] = []
  for (const book of books) {
    const tiers: Note[][] = [[], [], []]
    for (const n of book.items) {
      if (!listed(n)) continue
      const title = searchText(name(n))
      if (title.startsWith(whole)) tiers[0].push(n)
      else if (matchesTerms(title, terms)) tiers[1].push(n)
      else if (matchesTerms(haystack(n, book.cats), terms)) tiers[2].push(n)
    }
    for (let i = 0; i < tiers.length; i++) {
      for (const n of tiers[i].sort(recent)) {
        out.push(itemHit(n, book, name, terms, i === 2))
        if (out.length >= limit) return out
      }
    }
  }
  return out
}

const matchesName = (s: string, terms: readonly string[]) => matchesTerms(searchText(s), terms)

/** Folders whose name holds every word, the open notebook's first. */
export function rankFolders(query: string, books: readonly SwitcherBook[], limit = MAX_OTHERS): SwitcherHit[] {
  const terms = searchTerms(query)
  if (!terms.length) return []
  const out: SwitcherHit[] = []
  for (const book of books) {
    const ordered = book.cats.tree.flatMap((node) => [node.category, ...node.children])
    for (const c of ordered) {
      if (!matchesName(c.title, terms)) continue
      out.push({ kind: 'folder', id: c.id, title: c.title, parent: book.cats.parentOf(c.id)?.title ?? '', book })
      if (out.length >= limit) return out
    }
  }
  return out
}

/** Labels in use on notes and bookmarks (not in the trash) whose name holds every word, the open notebook's first. */
export function rankLabels(query: string, books: readonly SwitcherBook[], limit = MAX_OTHERS): SwitcherHit[] {
  const terms = searchTerms(query)
  if (!terms.length) return []
  const out: SwitcherHit[] = []
  for (const book of books) {
    const labels = new Set<string>()
    for (const n of book.items) if (listed(n)) for (const l of n.labels) labels.add(l)
    for (const label of [...labels].sort((a, b) => a.localeCompare(b))) {
      if (!matchesName(label, terms)) continue
      out.push({ kind: 'label', label, book })
      if (out.length >= limit) return out
    }
  }
  return out
}

/** Entries (notebooks, places, commands) whose name holds every word typed, in the order given. */
export function matchEntries<T extends { name: string }>(query: string, entries: readonly T[], limit = MAX_OTHERS): T[] {
  const terms = searchTerms(query)
  if (!terms.length) return []
  return entries.filter((e) => matchesName(e.name, terms)).slice(0, limit)
}

export interface SwitcherInput {
  query: string
  /** The notebooks to look in, the open one first. Inside Protected, Protected alone. */
  books: readonly SwitcherBook[]
  /** Notes opened last, newest first. */
  recent: readonly RecentRef[]
  notebooks: readonly { id: string | null; name: string }[]
  places: readonly SwitcherEntry[]
  commands: readonly SwitcherEntry<CommandId>[]
  name: NameOf
}

/** What the switcher shows, section by section, empty sections left out. */
export function switcherResults(input: SwitcherInput): { section: SwitcherSection; hits: SwitcherHit[] }[] {
  const { query, books, name } = input
  if (!searchTerms(query).length) {
    const opened = recentHits(input.recent, books, name)
    if (opened.length) return [{ section: 'recent', hits: opened }]
    const edited = latestHits(books, name)
    return edited.length ? [{ section: 'edited', hits: edited }] : []
  }
  const sections: { section: SwitcherSection; hits: SwitcherHit[] }[] = [
    { section: 'items', hits: rankItems(query, books, name) },
    { section: 'folders', hits: rankFolders(query, books) },
    { section: 'labels', hits: rankLabels(query, books) },
    { section: 'notebooks', hits: matchEntries(query, input.notebooks).map((b) => ({ kind: 'notebook' as const, id: b.id, name: b.name })) },
    { section: 'places', hits: matchEntries(query, input.places).map((p) => ({ kind: 'place' as const, id: p.id, name: p.name })) },
    { section: 'commands', hits: matchEntries(query, input.commands).map((c) => ({ kind: 'command' as const, id: c.id, name: c.name })) },
  ]
  return sections.filter((s) => s.hits.length)
}

// ------------------------------------------------------------ notes opened last on this device

/** A note opened here: its notebook (as in addresses) and its id. Both are random and say nothing about it. */
export interface RecentRef {
  notebook: string | null
  id: string
}

export const RECENT_KEY = 'noteflare:recent'

const ID = /^[A-Za-z0-9-]{1,64}$/

/** The list as kept: only well-formed refs, and never Protected's. */
export function parseRecent(raw: string | null): RecentRef[] {
  if (!raw) return []
  try {
    const list: unknown = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    const out: RecentRef[] = []
    for (const r of list) {
      if (!r || typeof r !== 'object') continue
      const { notebook, id } = r as Record<string, unknown>
      if (typeof id !== 'string' || !ID.test(id)) continue
      if (notebook !== null && (typeof notebook !== 'string' || !ID.test(notebook) || notebook === 'protected')) continue
      out.push({ notebook, id })
      if (out.length >= MAX_RECENT) break
    }
    return out
  } catch {
    return []
  }
}

/** The list with `ref` first, once, and no longer than MAX_RECENT. */
export function withRecent(list: readonly RecentRef[], ref: RecentRef): RecentRef[] {
  return [ref, ...list.filter((r) => r.id !== ref.id || r.notebook !== ref.notebook)].slice(0, MAX_RECENT)
}

export function readRecent(): RecentRef[] {
  try {
    return parseRecent(localStorage.getItem(RECENT_KEY))
  } catch {
    return []
  }
}

/** Remember a note opened on this device (not one in Protected: the caller keeps those in memory). */
export function rememberRecent(ref: RecentRef): void {
  if (ref.notebook === 'protected') return
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(withRecent(readRecent(), ref)))
  } catch {
    /* a per-device convenience only */
  }
}

/** The recent notes still there (not deleted, not in the trash), from the books given. */
export function recentHits(refs: readonly RecentRef[], books: readonly SwitcherBook[], name: NameOf, limit = SHOW_RECENT): SwitcherHit[] {
  const out: SwitcherHit[] = []
  const byBook = new Map<string | null, { book: SwitcherBook; byId: Map<string, Note> }>()
  const lookup = (id: string | null) => {
    let hit = byBook.get(id)
    if (hit) return hit
    const book = books.find((b) => b.id === id)
    if (!book) return undefined
    const byId = new Map<string, Note>()
    for (const n of book.items) byId.set(n.id, n)
    byBook.set(id, (hit = { book, byId }))
    return hit
  }
  for (const r of refs) {
    const found = lookup(r.notebook)
    const n = found?.byId.get(r.id)
    if (!found || !n || !listed(n) || isCategory(n)) continue
    out.push(itemHit(n, found.book, name, [], false))
    if (out.length >= limit) return out
  }
  return out
}

/** The open notebook's most recently edited notes and bookmarks: what an empty box shows before any note was opened here. */
export function latestHits(books: readonly SwitcherBook[], name: NameOf, limit = SHOW_RECENT): SwitcherHit[] {
  if (!books[0]) return []
  const pool: Note[] = []
  for (const n of books[0].items) if (listed(n)) pool.push(n)
  return pool.sort(recent).slice(0, limit).map((n) => itemHit(n, books[0], name, [], false))
}
