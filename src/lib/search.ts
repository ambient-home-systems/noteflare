/**
 * Search that forgives accents: "pho" finds "Phở", "cafe" finds "Café", "strasse" doesn't need "ß"
 * typed as such only where Unicode folds it. Both the query and the text go through `searchText`.
 * A note's searchable text (title, text, labels, its folder and the folder's parent, and for a
 * bookmark its link, site and description) is folded once per version of the note and kept, so
 * typing stays quick with hundreds of notes.
 */
import type { Note } from './noteModel'
import type { Categories } from './categories'

/** Letters Unicode doesn't take apart into a base letter and a mark. */
const FOLD: Record<string, string> = { đ: 'd', ð: 'd', ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', ł: 'l', ħ: 'h', ı: 'i' }
const FOLD_RE = new RegExp(`[${Object.keys(FOLD).join('')}]`, 'g')

/**
 * Lowercase, without accents or any other combining mark (NFKD, so the Vietnamese horn in "ở" goes
 * too), with đ→d, ø→o, ß→ss and the like, and runs of white space as one space.
 */
export function searchText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(FOLD_RE, (c) => FOLD[c])
    .replace(/\s+/g, ' ')
}

/**
 * The words of a search, each folded: "onion ginger" is two words to find anywhere, in any order;
 * "fish sauce" in quotes is one phrase to find as written.
 */
export function searchTerms(query: string): string[] {
  const terms: string[] = []
  const re = /"([^"]*)"?|(\S+)/g
  for (let m = re.exec(query); m; m = re.exec(query)) {
    const term = searchText((m[1] ?? m[2] ?? '').trim()).trim()
    if (term) terms.push(term)
  }
  return terms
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
  const terms = searchTerms(query)
  if (!terms.length) return () => true
  return (n) => matchesTerms(haystack(n, cats), terms)
}

/** True when every term is somewhere in the (folded) text. */
export function matchesTerms(text: string, terms: readonly string[]): boolean {
  for (const t of terms) if (!text.includes(t)) return false
  return true
}
