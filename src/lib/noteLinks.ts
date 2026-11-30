/**
 * Links between notes (docs/PLAN.md section 10).
 *
 * A link to a note is an ordinary Markdown link to the note's own address in the app, so an export
 * still reads in any Markdown app and a link is a real one:
 *
 *   [Trip plan](/notes/note/3f2c…)                 a note in My notes
 *   [Trip plan](/nb/8a41…/notes/note/3f2c…)        a note in a shared notebook
 *   [Trip plan](/nb/protected/notes/note/3f2c…)    a note in Protected
 *
 * Links are stored without the app's base (`/demo/` in the demo) and in one canonical form, whatever
 * was pasted. Everything here is pure, so it's tested without a browser (tests/noteLinks.test.ts).
 * The links a note holds are found once per version of the note and kept, as search keeps its
 * folded text, so "Linked from" stays quick with hundreds of notes.
 */
import { createContext } from 'react'
import { noteDates } from './crypto'
import { isNote } from './kinds'
import type { Note } from './noteModel'
import { parseRoute, routePath, stripBase } from './router'
import { searchTerms, searchText } from './search'

/** Where a note lives, in the router's notation: null (My notes), 'protected', or a shared notebook's id. */
export interface NoteRef {
  notebook: string | null
  id: string
}

/** This deployment's origin and base, for reading absolute addresses. Absent in tests and on the share page. */
export interface Here {
  origin: string
  base: string
}

/** The running app's origin and base; undefined outside a browser. */
export const HERE: Here | undefined = typeof location === 'undefined' ? undefined : { origin: location.origin, base: import.meta.env.BASE_URL }

/** A note's address, as it is written in a link (without the app's base). */
export function noteHref(ref: NoteRef): string {
  return routePath({ notebook: ref.notebook, place: 'notes', note: ref.id })
}

/**
 * The note an address names, or null for anything else: attachments (`/api/blobs/…`), Settings,
 * other sites, `mailto:`, relative paths. Any place, filter or fragment is ignored. An absolute
 * address is read only when it is this deployment's (`here`).
 */
export function parseNoteHref(href: string, here?: Here): NoteRef | null {
  let path = href.trim().replace(/#.*$/s, '').replace(/\?.*$/s, '')
  if (!path) return null
  if (!(path.startsWith('/') && !path.startsWith('//'))) {
    if (!here || !/^https?:\/\//i.test(path)) return null
    let url: URL
    try {
      url = new URL(path)
    } catch {
      return null
    }
    if (url.origin !== here.origin) return null
    const base = here.base.endsWith('/') ? here.base : here.base + '/'
    if (base !== '/' && url.pathname !== base.slice(0, -1) && !url.pathname.startsWith(base)) return null
    path = stripBase(url.pathname, base)
  }
  const route = parseRoute(path)
  if (!route || route.settings || !route.note) return null
  return { notebook: route.notebook, id: route.note }
}

// ------------------------------------------------------------ code, where links aren't

const FENCE = /^\s{0,3}(`{3,}|~{3,})/

/** The ranges [start, end) of fenced blocks (their fence lines included) and inline code spans. */
function codeRanges(body: string): { fences: [number, number][]; spans: [number, number][] } {
  const fences: [number, number][] = []
  const spans: [number, number][] = []
  let fence: string | null = null
  let fenceStart = 0
  let at = 0
  for (const line of body.split('\n')) {
    const end = at + line.length
    const m = line.match(FENCE)
    // The same rule as toggleTask: a fence closes on a fence line of the same character.
    if (m && !fence) {
      fence = m[1][0]
      fenceStart = at
    } else if (m && m[1][0] === fence) {
      fences.push([fenceStart, end])
      fence = null
    } else if (!fence) {
      // An inline code span: a run of backticks closed by a run of the same length on the line.
      const re = /`+/g
      for (let r = re.exec(line); r; r = re.exec(line)) {
        const run = r[0]
        let close = -1
        for (let c = line.indexOf(run, r.index + run.length); c !== -1; c = line.indexOf(run, c + 1)) {
          if (line[c - 1] !== '`' && line[c + run.length] !== '`') {
            close = c
            break
          }
        }
        if (close === -1) continue
        spans.push([at + r.index, at + close + run.length])
        re.lastIndex = close + run.length
      }
    }
    at = end + 1
  }
  if (fence) fences.push([fenceStart, body.length])
  return { fences, spans }
}

/**
 * The body with everything inside code (fenced blocks and inline code spans) replaced by spaces,
 * newlines kept and the length unchanged, so an offset found in it is an offset in the body.
 */
export function maskCode(body: string): string {
  const { fences, spans } = codeRanges(body)
  if (!fences.length && !spans.length) return body
  const out = body.split('')
  for (const [s, e] of [...fences, ...spans]) for (let i = s; i < e; i++) if (out[i] !== '\n') out[i] = ' '
  return out.join('')
}

/**
 * True when the caret at `offset` is in code: a fenced block, or an inline code span. An odd number
 * of backticks before the caret on its line counts as inside, so a span not yet closed does too.
 */
export function inCode(body: string, offset: number): boolean {
  const { fences } = codeRanges(body)
  for (const [s, e] of fences) if (offset > s && offset <= e) return true
  const lineStart = body.lastIndexOf('\n', offset - 1) + 1
  const before = body.slice(lineStart, offset)
  return (before.match(/`/g)?.length ?? 0) % 2 === 1
}

// ------------------------------------------------------------ finding and writing links

/** A link to a note in a body. `start`/`end` span the whole `[text](dest)`; `hrefStart`/`hrefEnd` the dest. */
export interface FoundLink {
  ref: NoteRef
  /** The link's text as written (escapes kept). */
  text: string
  start: number
  end: number
  hrefStart: number
  hrefEnd: number
}

/** `[text](dest "title")`: the same shape the share page's renderer reads. */
const LINK = /\[((?:[^\]\n\\]|\\.)*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"]*")?\)/g

/** Every `[text](dest)` outside code and not an image, whatever its destination. */
export function markdownLinks(body: string): { text: string; dest: string; start: number; end: number; hrefStart: number; hrefEnd: number }[] {
  const masked = maskCode(body)
  const found: { text: string; dest: string; start: number; end: number; hrefStart: number; hrefEnd: number }[] = []
  LINK.lastIndex = 0
  for (let m = LINK.exec(masked); m; m = LINK.exec(masked)) {
    const start = m.index
    // An image (`![alt](src)`) isn't a link, unless the `!` is itself escaped.
    if (masked[start - 1] === '!' && masked[start - 2] !== '\\') continue
    // An escaped `\[` isn't the start of a link.
    if (masked[start - 1] === '\\') continue
    const hrefStart = start + 1 + m[1].length + 2
    found.push({ text: body.slice(start + 1, start + 1 + m[1].length), dest: m[2], start, end: start + m[0].length, hrefStart, hrefEnd: hrefStart + m[2].length })
  }
  return found
}

/** The links to notes in a body, outside code, images left out. */
export function noteLinks(body: string, here?: Here): FoundLink[] {
  if (!body.includes('](')) return []
  const out: FoundLink[] = []
  for (const l of markdownLinks(body)) {
    const ref = parseNoteHref(l.dest, here)
    if (ref) out.push({ ref, text: l.text, start: l.start, end: l.end, hrefStart: l.hrefStart, hrefEnd: l.hrefEnd })
  }
  return out
}

/** Replace the destination of each link to a note for which `to` gives one; every other byte stays. */
export function rewriteNoteLinks(body: string, to: (link: FoundLink) => string | null, here?: Here): string {
  const links = noteLinks(body, here)
  if (!links.length) return body
  let out = ''
  let at = 0
  for (const l of links) {
    const dest = to(l)
    if (dest === null) continue
    out += body.slice(at, l.hrefStart) + dest
    at = l.hrefEnd
  }
  return at ? out + body.slice(at) : body
}

/** A title as a link's text: `\`, `[` and `]` escaped, on one line, trimmed. */
export function escapeLinkText(title: string): string {
  return title
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\[\]]/g, (c) => `\\${c}`)
}

/** `[title](href)`, the title escaped. */
export function noteLinkMarkdown(title: string, href: string): string {
  return `[${escapeLinkText(title)}](${href})`
}

// ------------------------------------------------------------ what notes link to

const linkCache = new WeakMap<Note, readonly NoteRef[]>()

/** The notes a note links to, found once for this version of the note (a note object never changes). */
export function linksOf(note: Note): readonly NoteRef[] {
  const hit = linkCache.get(note)
  if (hit) return hit
  const refs = noteLinks(note.body, HERE).map((l) => l.ref)
  linkCache.set(note, refs)
  return refs
}

const recent = (a: Note, b: Note) => noteDates(b).updatedAt - noteDates(a).updatedAt

/**
 * The notes among `notes` (a notebook's, `here` in the router's notation) that link to the note
 * `id` in that same notebook, most recently edited first. A link written with another notebook's
 * address isn't one, even to the same id: that keeps a Protected note out of "Linked from" elsewhere.
 */
export function backlinks(notes: Iterable<Note>, here: string | null, id: string): Note[] {
  const out: Note[] = []
  for (const n of notes) {
    if (!isNote(n) || n.trashedAt || n.id === id) continue
    if (linksOf(n).some((r) => r.id === id && r.notebook === here)) out.push(n)
  }
  return out.sort(recent)
}

/**
 * The notes to offer when linking: notes only, not in the trash, not `exclude`. With no query the
 * most recently edited; otherwise those whose name holds every word of it (accents forgiven), names
 * that start with it first, each group by recency.
 */
export function linkCandidates(notes: Iterable<Note>, query: string, exclude: string, name: (n: Note) => string, limit = 8): Note[] {
  const pool: Note[] = []
  for (const n of notes) if (isNote(n) && !n.trashedAt && n.id !== exclude) pool.push(n)
  const terms = searchTerms(query)
  if (!terms.length) return pool.sort(recent).slice(0, limit)
  const whole = searchText(query).trim()
  const first: Note[] = []
  const rest: Note[] = []
  for (const n of pool) {
    const folded = searchText(name(n))
    if (!terms.every((t) => folded.includes(t))) continue
    ;(folded.startsWith(whole) ? first : rest).push(n)
  }
  return [...first.sort(recent), ...rest.sort(recent)].slice(0, limit)
}

/** Point links to notes moved together at their copies: any link whose id is a key of `ids`. */
export function relinkMoved(body: string, ids: ReadonlyMap<string, string>, href: (id: string) => string): string {
  if (!ids.size) return body
  return rewriteNoteLinks(body, (l) => {
    const to = ids.get(l.ref.id)
    return to === undefined ? null : href(to)
  }, HERE)
}

// ------------------------------------------------------------ the app's side

/** What a link's target is: there, in the trash, gone, or not known yet. */
export type LinkState = 'ok' | 'trash' | 'gone' | 'unknown'

export interface NoteLinking {
  /** What the link's target is right now. 'unknown': can't be told (still loading, or Protected is closed). */
  state(ref: NoteRef): LinkState
  /** The target itself when it can be read now, for its title. Never looks into a closed Protected. */
  find(ref: NoteRef): Note | null
  /** Open the target in the app. */
  open(ref: NoteRef): void
}

export const NoteLinksContext = createContext<NoteLinking | null>(null)
