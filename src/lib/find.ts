/**
 * Find in a note (docs/PLAN.md section 12): every place a query is in a text, as offsets in that
 * text, forgiving case and accents as search does unless asked to match exactly. What is typed is
 * looked for as written first; only when the text doesn't have it so does each word count on its
 * own, as the board's search counts them. No DOM here: the find bar and its marks are in
 * `src/components/FindBar.tsx`.
 */
import { foldMap, searchText, type FoldMap } from './search'

/** Offsets in the text that was searched. */
export interface FindMatch {
  start: number
  end: number
}

export interface FindResult {
  /** In order, never overlapping. */
  matches: FindMatch[]
  /** Found as separate words, not as written. Replace is off when this is true. */
  words: boolean
}

/** A text prepared for finding; its fold is made once, on first use. */
export interface FindText {
  raw: string
  fold(): FoldMap
}

export function findText(raw: string): FindText {
  let map: FoldMap | null = null
  return { raw, fold: () => (map ??= foldMap(raw)) }
}

const NONE: FindResult = { matches: [], words: false }

/** Every occurrence of `needle`, one after another (none overlapping). */
function occurrences(hay: string, needle: string, out: FindMatch[]) {
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) out.push({ start: i, end: i + needle.length })
}

/** The words and "quoted phrases" of a query, as searchTerms splits them; folded unless exact. */
function terms(query: string, exact: boolean): string[] {
  const out = new Set<string>()
  const re = /"([^"]*)"?|(\S+)/g
  for (let m = re.exec(query); m; m = re.exec(query)) {
    const raw = (m[1] ?? m[2] ?? '').trim()
    const term = exact ? raw : searchText(raw).trim()
    if (term) out.add(term)
  }
  return [...out]
}

export function findMatches(text: FindText, query: string, exact: boolean): FindResult {
  if (!query.trim()) return NONE
  const hay = exact ? text.raw : text.fold().text
  // Not trimmed: "fish " with its space is a different find from "fish", and replace relies on it.
  const needle = exact ? query : searchText(query)
  if (!needle) return NONE
  let hits: FindMatch[] = []
  occurrences(hay, needle, hits)
  let words = false
  if (!hits.length) {
    const list = terms(query, exact)
    for (const t of list) occurrences(hay, t, hits)
    words = list.length > 1
  }
  if (!hits.length) return { matches: [], words }
  if (!exact) {
    const { starts, ends } = text.fold()
    hits = hits.map((h) => ({ start: starts[h.start], end: ends[h.end - 1] }))
  }
  // In order, the longer first where two start together, and none overlapping: two terms can
  // cover the same letters, and "s" finds both halves of the "ss" one "ß" folds to.
  hits.sort((a, b) => a.start - b.start || b.end - a.end)
  const matches: FindMatch[] = []
  for (const h of hits) if (!matches.length || h.start >= matches[matches.length - 1].end) matches.push(h)
  return { matches, words }
}

/** The index of the first match starting at or after `at`, wrapping to 0; -1 when there are none. */
export function matchFrom(matches: readonly FindMatch[], at: number): number {
  if (!matches.length) return -1
  let lo = 0
  let hi = matches.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (matches[mid].start < at) lo = mid + 1
    else hi = mid
  }
  return lo === matches.length ? 0 : lo
}

/** A piece of drawn text, and whether it starts a new block (a paragraph, list item, heading, cell, line break). */
export interface Piece {
  text: string
  breakBefore: boolean
}

/**
 * The pieces as one text, a "\n" wherever a block starts, and where each piece begins in it.
 * Without the break, "…end" and "Next…" in neighbouring paragraphs would read "endNext".
 */
export function joinPieces(pieces: readonly Piece[]): { text: string; offsets: number[] } {
  const parts: string[] = []
  const offsets: number[] = []
  let at = 0
  pieces.forEach((p, i) => {
    if (i > 0 && p.breakBefore) {
      parts.push('\n')
      at++
    }
    offsets.push(at)
    parts.push(p.text)
    at += p.text.length
  })
  return { text: parts.join(''), offsets }
}

/**
 * The piece and the offset inside it for a position in the joined text. `edge` says which way to
 * lean on a separator: a match's start goes to the next piece, its end to the piece before.
 */
export function pieceAt(offsets: readonly number[], lengths: readonly number[], at: number, edge: 'start' | 'end'): { piece: number; offset: number } {
  if (!offsets.length) return { piece: -1, offset: 0 }
  const pos = edge === 'start' ? at : at - 1
  // The last piece that begins at or before pos.
  let lo = 0
  let hi = offsets.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (offsets[mid] <= pos) lo = mid
    else hi = mid - 1
  }
  let piece = lo
  // Before the first piece, or on a separator (past the end of the piece found).
  if (pos < offsets[piece] || pos >= offsets[piece] + lengths[piece]) {
    if (edge === 'start') {
      if (pos >= offsets[piece]) piece = Math.min(piece + 1, offsets.length - 1)
      return { piece, offset: pos >= offsets[piece] ? Math.min(pos - offsets[piece], lengths[piece]) : 0 }
    }
    return { piece, offset: Math.min(Math.max(pos - offsets[piece] + 1, 0), lengths[piece]) }
  }
  return { piece, offset: edge === 'start' ? pos - offsets[piece] : pos - offsets[piece] + 1 }
}
