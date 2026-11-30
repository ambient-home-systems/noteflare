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
// ς is σ, so a word-final sigma needs no context and the fold can be done a code point at a time (foldMap).
const FOLD: Record<string, string> = { đ: 'd', ð: 'd', ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', ł: 'l', ħ: 'h', ı: 'i', ς: 'σ' }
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

/** Folded text, and for each of its UTF-16 units the source range it came from: source.slice(starts[i], ends[i]). */
export interface FoldMap {
  text: string
  starts: number[]
  ends: number[]
}

const foldCache = new Map<string, string>()
/** One code point folded as searchText folds it, white space aside. */
function foldChar(ch: string): string {
  let f = foldCache.get(ch)
  if (f === undefined) foldCache.set(ch, (f = ch.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(FOLD_RE, (c) => FOLD[c])))
  return f
}
const SPACE_RE = /\s/

/**
 * The same text as `searchText(source)`, with a map back to the source, so a match found in the
 * folded text can be marked where it is ("ß" folds to two units that both point at the one "ß").
 * Folding one code point at a time equals folding the whole: NFKD only reorders marks, which go
 * anyway, and the one context rule in toLowerCase (final sigma) is in FOLD.
 */
export function foldMap(source: string): FoldMap {
  // One folded unit each, joined at the end: appending to a string and reading its last character
  // makes V8 flatten it every time, and a long note takes minutes.
  const out: string[] = []
  const starts: number[] = []
  const ends: number[] = []
  let space = false // the last unit written is the single space a run of white space folds to
  for (let i = 0; i < source.length; ) {
    const code = source.codePointAt(i)!
    const len = code > 0xffff ? 2 : 1
    const f = code < 128 ? (code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : source[i]) : foldChar(len === 1 ? source[i] : source.slice(i, i + 2))
    // A mark that folds to nothing belongs to the letter before it, so a match never splits "e" from its accent.
    if (!f.length && ends.length) ends[ends.length - 1] = i + len
    for (let k = 0; k < f.length; k++) {
      const c = f[k]
      if (c === ' ' || (c >= '\t' && c <= '\r') || (c > '\x7f' && SPACE_RE.test(c))) {
        if (space) {
          ends[ends.length - 1] = i + len
          continue
        }
        space = true
        out.push(' ')
      } else {
        space = false
        out.push(c)
      }
      starts.push(i)
      ends.push(i + len)
    }
    i += len
  }
  return { text: out.join(''), starts, ends }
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
