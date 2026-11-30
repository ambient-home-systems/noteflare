/**
 * A note's headings, for Contents in the editor (docs/PLAN.md section 11). Pure text work: no DOM,
 * no React, nothing kept outside memory.
 *
 * Only top-level headings count: `#` to `######` on a line of their own, not in fenced code, not
 * inside a quote or a list item. That is exactly what NoteMarkdown draws as a direct child of its
 * `.md` box, so the n-th heading here is the n-th `.md > h1…h6` on screen (tests/outline.test.ts
 * holds the two together, against the renderer's own parser).
 */

export interface Heading {
  /** 1 to 6: the number of `#`. */
  level: number
  /** The heading as it reads, Markdown marks taken out. Empty for a bare `#`. */
  text: string
  /** Where its line starts in the body, and where the line ends (before the line break). */
  offset: number
  end: number
  /** Its place among the note's top-level headings, empty ones included: the same place the drawn heading has. */
  index: number
}

/** A note gets Contents from this many headings with text. */
export const MIN_HEADINGS = 3

/** Whether a note's headings make a Contents list: at least MIN_HEADINGS with text. */
export const hasOutline = (headings: readonly Heading[]) => headings.filter((h) => h.text).length >= MIN_HEADINGS

const BOM = '﻿'
/** Stands in for text kept as written while emphasis marks are taken out (a private-use character). */
const HOLD = ''

// The renderer's own rules (@tanstack/markdown's block parser), kept in step with it.
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/
const FENCE_CLOSE = /^ {0,3}(?:`+|~+)\s*$/
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*)$/
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const MARKER = /^(\s{0,8})([-+*]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/
const BLOCK_START = /^ {0,3}(?:`{3,}|~{3,}|#{1,6}(?:\s|$)|([-*_])(?:\s*\1){2,}\s*$|>)/

interface Marker {
  indent: number
  /** How far a line must be indented to belong to the item. */
  content: number
  /** A bullet, or number 1: the only markers that can cut into running text. */
  first: boolean
}

function listMarker(line: string): Marker | null {
  const m = MARKER.exec(line)
  if (!m) return null
  const ordered = /\d/.test(m[2][0])
  return { indent: m[1].length, content: m[1].length + m[2].length + (m[3]?.length ?? 1), first: !ordered || parseInt(m[2], 10) === 1 }
}

function tableRow(value: string): string[] {
  const row = value.trim()
  const cells: string[] = []
  let cell = ''
  for (let i = row.startsWith('|') ? 1 : 0; i < row.length; i++) {
    if (row[i] === '\\' && row[i + 1] === '|') {
      cell += '|'
      i++
    } else if (row[i] === '|') {
      cells.push(cell.trim())
      cell = ''
    } else cell += row[i]
  }
  if (cell || !row.endsWith('|') || !cells.length) cells.push(cell.trim())
  return cells
}

const startsTable = (line: string, next: string | undefined) => {
  if (next === undefined || !line.includes('|')) return false
  const cells = tableRow(next)
  return cells.length === tableRow(line).length && cells.every((c) => /^:?-+:?$/.test(c.trim()))
}

export function parseOutline(body: string): Heading[] {
  const out: Heading[] = []
  if (!body.includes('#')) return out
  const raw = body.split('\n')
  const lines = raw.map((l, i) => {
    const line = l.endsWith('\r') ? l.slice(0, -1) : l
    return i === 0 && line.startsWith(BOM) ? line.slice(1) : line
  })
  let i = 0
  let offset = 0
  // A first line of `---` with another further down: the renderer takes everything between as front
  // matter and draws none of it. Mirrored on purpose (a known renderer bug, reported separately), so
  // Contents lists what is on screen.
  if (lines[0] === '---') {
    const close = lines.indexOf('---', 1)
    if (close > 0) for (; i <= close; i++) offset += raw[i].length + 1
  }
  let fence: string | null = null
  let list: Marker | null = null
  let blank = false
  for (; i < lines.length; offset += raw[i].length + 1, i++) {
    const line = lines[i]
    if (fence) {
      if (line.includes(fence) && FENCE_CLOSE.test(line)) fence = null
      continue
    }
    if (!line.trim()) {
      blank = true
      continue
    }
    const afterBlank = blank
    blank = false
    if (list) {
      // Indented far enough: part of the list item, whatever it is.
      if (/^ */.exec(line)![0].length >= list.content) continue
      const next = listMarker(line)
      if (next && next.indent === list.indent) {
        list = next
        continue
      }
      // Right under the item and not the start of something else: still its paragraph.
      if (!afterBlank && !BLOCK_START.test(line) && !next?.first && !startsTable(line, lines[i + 1])) continue
      list = null
    }
    const open = FENCE_OPEN.exec(line)
    if (open) {
      fence = open[1]
      continue
    }
    const h = HEADING.exec(line)
    if (h) {
      const rest = h[2] ?? ''
      const text = /^#+[ \t]*$/.test(rest) ? '' : rest.replace(/[ \t]+#+[ \t]*$/, '').trim()
      out.push({ level: h[1].length, text: headingText(text), offset, end: offset + line.length + (i === 0 && raw[0].startsWith(BOM) ? 1 : 0), index: out.length })
      continue
    }
    if (RULE.test(line) || /^ {0,3}>/.test(line)) continue
    list = listMarker(line)
  }
  return out
}

/** A heading's words without its Markdown: emphasis marks, code ticks, a link's address, a picture's (its description stays). */
export function headingText(source: string): string {
  // Text that must stay as written (code, escaped characters) waits in `kept` behind HOLD, so taking
  // out emphasis marks can't touch it.
  const kept: string[] = []
  const keep = (text: string) => (kept.push(text), HOLD)
  const pass = (s: string): string => {
    let out = ''
    let i = 0
    while (i < s.length) {
      const c = s[i]
      if (c === HOLD) {
        i++
        continue
      }
      if (c === '\\' && i + 1 < s.length && /[!-/:-@[-`{-~]/.test(s[i + 1])) {
        out += keep(s[i + 1])
        i += 2
        continue
      }
      if (c === '`') {
        const run = /^`+/.exec(s.slice(i))![0]
        let j = s.indexOf(run, i + run.length)
        while (j !== -1 && (s[j + run.length] === '`' || s[j - 1] === '`')) j = s.indexOf(run, j + 1)
        if (j !== -1) {
          let code = s.slice(i + run.length, j)
          if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1)
          out += keep(code)
          i = j + run.length
          continue
        }
      }
      if (c === '!' && s[i + 1] === '[') {
        const m = /^!\[([^\]\n]*)\]\([^)\n]*\)/.exec(s.slice(i))
        if (m) {
          out += keep(m[1])
          i += m[0].length
          continue
        }
      }
      if (c === '[') {
        const m = /^\[((?:[^\]\n\\]|\\.)*)\]\((?:[^()\n]|\([^()\n]*\))*\)/.exec(s.slice(i))
        if (m) {
          out += pass(m[1])
          i += m[0].length
          continue
        }
      }
      out += c
      i++
    }
    return out
  }
  let out = pass(source)
  // Emphasis marks that pair up around words; an underscore inside a word stays.
  for (let n = 0; n < 4; n++) {
    const next = out
      .replace(/(\*\*|~~)(?=\S)(.*?\S)\1/g, '$2')
      .replace(/(^|[^\w])__(?=\S)(.*?\S)__(?!\w)/g, '$1$2')
      .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, '$1')
      .replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, '$1$2')
    if (next === out) break
    out = next
  }
  let k = 0
  return out
    .replace(new RegExp(HOLD, 'g'), () => kept[k++] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

// ------------------------------------------------------------ the list: depth and folding

export interface OutlineRow {
  heading: Heading
  /** 0 for a heading under none, 1 under one, and so on: by nesting, so `#` then `###` is one step in. */
  depth: number
  /** Names the heading for folding, without holding its words. */
  key: string
  /** Has headings under it. */
  parent: boolean
  folded: boolean
}

/** A short, steady number for a text (FNV-1a), so what's folded is remembered without keeping headings' words. */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

/** The rows Contents shows: headings with text, without those under a folded one. */
export function outlineRows(headings: readonly Heading[], folded: ReadonlySet<string>): OutlineRow[] {
  const items = headings.filter((h) => h.text)
  const rows: OutlineRow[] = []
  const above: number[] = []
  const seen = new Map<string, number>()
  let hidden: number | null = null
  items.forEach((heading, i) => {
    while (above.length && above[above.length - 1] >= heading.level) above.pop()
    const depth = above.length
    above.push(heading.level)
    const base = `${heading.level}:${hash(heading.text)}`
    const nth = seen.get(base) ?? 0
    seen.set(base, nth + 1)
    if (hidden !== null && heading.level > hidden) return
    hidden = null
    const key = `${base}:${nth}`
    const parent = (items[i + 1]?.level ?? 0) > heading.level
    const isFolded = parent && folded.has(key)
    if (isFolded) hidden = heading.level
    rows.push({ heading, depth, key, parent, folded: isFolded })
  })
  return rows
}

/** The row to mark for the heading in view (`active` is a Heading's index): itself, or the folded heading it sits under. */
export function markedRow(rows: readonly OutlineRow[], active: number | null): OutlineRow | null {
  if (active === null) return null
  let marked: OutlineRow | null = null
  for (const row of rows) {
    if (row.heading.index > active) break
    marked = row
  }
  return marked
}

/**
 * Which drawn heading each parsed heading is: by order. Should the two ever disagree on how many
 * there are, by level and words instead, in order, and -1 for one that can't be found.
 */
export function alignHeadings(parsed: readonly Pick<Heading, 'level' | 'text'>[], drawn: readonly Pick<Heading, 'level' | 'text'>[]): number[] {
  if (parsed.length === drawn.length) return parsed.map((_, i) => i)
  const words = (s: string) => s.replace(/\s+/g, ' ').trim()
  let from = 0
  return parsed.map((p) => {
    for (let j = from; j < drawn.length; j++) {
      if (drawn[j].level === p.level && words(drawn[j].text) === words(p.text)) {
        from = j + 1
        return j
      }
    }
    return -1
  })
}
