/**
 * Search that forgives accents: "pho" finds "Phở", "cafe" finds "Café", "strasse" doesn't need "ß"
 * typed as such only where Unicode folds it. Both the query and the text go through `searchText`.
 * A note's searchable text (title, text, labels, its folder and the folder's parent, and for a
 * bookmark its link, site and description) is folded once per version of the note and kept, so
 * typing stays quick with hundreds of notes.
 */
import type { Note } from './noteModel'
import type { Categories } from './categories'

/** Lowercase, without accents or other marks; đ/Đ become d. */
export function searchText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
}

/** The names of a note's folder and its parent, as search sees them. */
export function folderPath(n: Pick<Note, 'category'>, cats: Pick<Categories, 'byId' | 'parentOf'> | null): string {
  if (!n.category || !cats) return ''
  const c = cats.byId.get(n.category)
  if (!c) return ''
  const parent = cats.parentOf(c.id)
  return parent ? `${parent.title}\n${c.title}` : c.title
}

const folded = new WeakMap<Note, { folders: string; text: string }>()

/** The folded text search looks in, cached for this version of the note (a note object never changes). */
export function haystack(n: Note, cats: Pick<Categories, 'byId' | 'parentOf'> | null = null): string {
  const folders = folderPath(n, cats)
  const hit = folded.get(n)
  if (hit && hit.folders === folders) return hit.text
  const b = n.bookmark
  const parts = [n.title, n.body, n.labels.join(' '), folders]
  if (b) parts.push(b.url ?? '', b.description ?? '', b.siteName ?? '')
  const text = searchText(parts.join('\n'))
  folded.set(n, { folders, text })
  return text
}

/** A matcher for a search: true for every note when the search is empty. */
export function matcher(query: string, cats: Pick<Categories, 'byId' | 'parentOf'> | null = null): (n: Note) => boolean {
  const q = searchText(query.trim())
  if (!q) return () => true
  return (n) => haystack(n, cats).includes(q)
}
