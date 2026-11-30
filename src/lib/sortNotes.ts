/**
 * The order notes and bookmarks are listed in (docs/PLAN.md section 14). One comparator for the board,
 * the list view, Bookmarks, search results and the quick switcher, so a note never jumps after a save
 * because two lists sorted it differently.
 *
 *   manual    Your order: pinned first, then by position (dragging, Alt+↑/↓). The default.
 *   edited    Last edited: when the title, text or labels last changed, newest first.
 *   created   Date created, newest first.
 *   title     Title, A to Z in the language's collation, numbers in order; untitled last, by first line.
 *
 * Pinned notes come first in every sort. Ties fall back to position, then id, so the order is total
 * and the same on every render. The choice is kept on the device, per place (`noteflare:sort`).
 */
import type { Note } from './noteModel'

export const SORTS = ['manual', 'edited', 'created', 'title'] as const
export type NoteSort = (typeof SORTS)[number]
/** Places with a Sort menu. A label is in Notes; Trash and Reminders keep their own order. */
export type SortPlace = 'notes' | 'archive' | 'bookmarks'

type Sortable = Pick<Note, 'id' | 'pinned' | 'position' | 'createdAt' | 'updatedAt' | 'title' | 'body'> &
  Partial<Pick<Note, 'editedAt' | 'importedCreatedAt' | 'importedUpdatedAt' | 'bookmark'>>

/** When a note was last edited: its own time if it has one, else the times it has (an import's, then the server's). */
export const editedTime = (n: Sortable) => n.editedAt ?? n.importedUpdatedAt ?? n.updatedAt
/** When a note was made: an imported note's original date. */
export const createdTime = (n: Sortable) => n.importedCreatedAt ?? n.createdAt

const collators = new Map<string, Intl.Collator>()
function collator(lang?: string): Intl.Collator {
  const key = lang ?? ''
  let c = collators.get(key)
  if (!c) {
    try {
      c = new Intl.Collator(lang || undefined, { numeric: true, sensitivity: 'base' })
    } catch {
      c = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    }
    collators.set(key, c)
  }
  return c
}

/** The first line with text in it, without Markdown's leading marks (for untitled notes). */
function firstLine(body: string): string {
  for (const line of body.split('\n')) {
    const s = line.replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/, '').trim()
    if (s) return s
  }
  return ''
}

/** What Title sorts by: the title; a bookmark without one by its link. Empty for an untitled note. */
const titleOf = (n: Sortable) => n.title.trim() || (n.bookmark?.url ?? '')

/** Pinned first, then by `key`, then position (highest first), then id. */
export function noteComparator(sort: NoteSort, lang?: string): (a: Sortable, b: Sortable) => number {
  const tie = (a: Sortable, b: Sortable) => b.position - a.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const pin = (a: Sortable, b: Sortable) => Number(b.pinned) - Number(a.pinned)
  switch (sort) {
    case 'edited':
      return (a, b) => pin(a, b) || editedTime(b) - editedTime(a) || tie(a, b)
    case 'created':
      return (a, b) => pin(a, b) || createdTime(b) - createdTime(a) || tie(a, b)
    case 'title': {
      const c = collator(lang)
      return (a, b) => {
        const p = pin(a, b)
        if (p) return p
        const ta = titleOf(a)
        const tb = titleOf(b)
        // Untitled notes go last, among themselves by their first line.
        if (!ta !== !tb) return ta ? -1 : 1
        return (ta ? c.compare(ta, tb) : c.compare(firstLine(a.body), firstLine(b.body))) || tie(a, b)
      }
    }
    default:
      return (a, b) => pin(a, b) || tie(a, b)
  }
}

/** Most recently edited first, with no pinned-first rule (the quick switcher's order). */
export const byLastEdited = (a: Sortable, b: Sortable) =>
  editedTime(b) - editedTime(a) || b.position - a.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** A sorted copy. */
export function sortNotes<T extends Sortable>(notes: readonly T[], sort: NoteSort, lang?: string): T[] {
  return [...notes].sort(noteComparator(sort, lang))
}

// ------------------------------------------------------------ the choice, per place, on this device

const KEY = 'noteflare:sort'
export type SortChoices = Partial<Record<SortPlace, NoteSort>>

/** The sorts chosen on this device; a malformed value is ignored. */
export function readSorts(): SortChoices {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: SortChoices = {}
    for (const place of ['notes', 'archive', 'bookmarks'] as const) {
      const v = (raw as Record<string, unknown>)[place]
      if (typeof v === 'string' && (SORTS as readonly string[]).includes(v)) out[place] = v as NoteSort
    }
    return out
  } catch {
    return {}
  }
}

/** Keep a place's sort; Your order is the default and isn't stored. */
export function writeSort(choices: SortChoices, place: SortPlace, sort: NoteSort): SortChoices {
  const next = { ...choices }
  if (sort === 'manual') delete next[place]
  else next[place] = sort
  try {
    if (Object.keys(next).length) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode: for now only */
  }
  return next
}
