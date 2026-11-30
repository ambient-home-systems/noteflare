/**
 * Plain-text editing helpers for the Markdown note editor. Each returns the
 * slice of text to replace and where the selection should land afterwards, so
 * the editor can apply it as one native edit (keeping the browser's undo).
 */

import { inCode, noteLinkMarkdown } from './noteLinks'

export interface Edit {
  /** Replace value.slice(from, to) with `text`. */
  from: number
  to: number
  text: string
  /** Selection after the edit, in the new value. */
  selStart: number
  selEnd: number
}

const LIST_RE = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?/

const lineStart = (v: string, i: number) => v.lastIndexOf('\n', i - 1) + 1
const lineEnd = (v: string, i: number) => {
  const e = v.indexOf('\n', i)
  return e === -1 ? v.length : e
}

/**
 * Enter inside a list item: start the next item ("- ", "- [ ] ", "3. ").
 * Enter on an empty item: an indented one moves out one level, as in most editors; one at the
 * top level ends the list, leaving a blank line, so what's typed next is a paragraph of its own
 * and not part of the last item. Returns null when the cursor isn't in a list item, so the
 * editor inserts a plain newline.
 */
export function continueList(value: string, start: number, end: number): Edit | null {
  if (start !== end) return null
  const ls = lineStart(value, start)
  const line = value.slice(ls, lineEnd(value, start))
  const m = LIST_RE.exec(line)
  if (!m || start < ls + m[0].length) return null

  const [prefix, indent, , num, delim, gap, task] = m
  if (line.slice(prefix.length).trim() === '') {
    if (indent) {
      // Nested: out one level (a tab, or up to two spaces), keeping the marker.
      const out = indent.startsWith('\t') ? indent.slice(1) : indent.slice(Math.min(2, indent.length))
      const text = out + line.slice(indent.length)
      const caret = ls + text.length
      return { from: ls, to: ls + line.length, text, selStart: caret, selEnd: caret }
    }
    // Top level: the marker goes, and a blank line separates the list from what comes next.
    const afterList = ls > 0 && value[ls - 2] !== undefined && value[ls - 2] !== '\n'
    const text = afterList ? '\n' : ''
    const caret = ls + text.length
    return { from: ls, to: ls + line.length, text, selStart: caret, selEnd: caret }
  }
  const marker = num ? `${Number(num) + 1}${delim}` : m[2]
  const next = `\n${indent}${marker}${gap}${task ? '[ ] ' : ''}`
  return { from: start, to: end, text: next, selStart: start + next.length, selEnd: start + next.length }
}

/** Tab / Shift+Tab: indent or outdent every line the selection touches by two spaces. */
export function indentLines(value: string, start: number, end: number, outdent: boolean): Edit {
  const from = lineStart(value, start)
  const to = lineEnd(value, end > start && value[end - 1] === '\n' ? end - 1 : end)
  const lines = value.slice(from, to).split('\n')
  let firstDelta = 0
  let total = 0
  const out = lines.map((l, i) => {
    let d: number
    let next: string
    if (outdent) {
      const n = l.startsWith('  ') ? 2 : l.startsWith(' ') || l.startsWith('\t') ? 1 : 0
      next = l.slice(n)
      d = -n
    } else {
      next = '  ' + l
      d = 2
    }
    if (i === 0) firstDelta = d
    total += d
    return next
  })
  const text = out.join('\n')
  const selStart = Math.max(from, start + firstDelta)
  return { from, to, text, selStart, selEnd: start === end ? selStart : end + total }
}

/**
 * Turns the selected lines into a checklist, or back into plain lines when
 * they all are checklist items already. Bullets become checklist items.
 */
export function toggleChecklist(value: string, start: number, end: number): Edit {
  const from = lineStart(value, start)
  const to = lineEnd(value, end > start && value[end - 1] === '\n' ? end - 1 : end)
  const lines = value.slice(from, to).split('\n')
  const isTask = (l: string) => {
    const m = LIST_RE.exec(l)
    return !!m && !!m[6]
  }
  const content = lines.filter((l) => l.trim())
  const remove = content.length > 0 && content.every(isTask)

  const out = lines.map((l) => {
    if (!l.trim() && lines.length > 1) return l
    const m = LIST_RE.exec(l)
    if (remove) return m ? m[1] + l.slice(m[0].length) : l
    if (m && m[6]) return l
    if (m) return `${m[1]}${m[3] ? '-' : m[2]} [ ] ${l.slice(m[0].length)}`
    const indent = /^\s*/.exec(l)![0]
    return `${indent}- [ ] ${l.slice(indent.length)}`
  })
  const text = out.join('\n')
  // A collapsed cursor stays at the end of its line's text; a selection covers the edited lines.
  if (start === end) {
    const delta = text.length - (to - from)
    const pos = lines.length === 1 ? Math.max(from, start + delta) : from + text.length
    return { from, to, text, selStart: pos, selEnd: pos }
  }
  return { from, to, text, selStart: from, selEnd: from + text.length }
}

/** Applies an edit to a string (used by tests and as a fallback). */
export function applyEdit(value: string, e: Edit) {
  return value.slice(0, e.from) + e.text + value.slice(e.to)
}

/**
 * Where in the Markdown source a click on its rendered text lands. `texts` are the rendered text
 * pieces (DOM text nodes) in order, and the click is `offset` characters into `texts[index]`. Each
 * piece is looked for in the source after the one before it, so repeated words map to the right
 * place; pieces the source doesn't hold as written (escaped characters, list numbers) are skipped.
 * Null when the clicked piece isn't in the source.
 */
export function sourceOffset(source: string, texts: readonly string[], index: number, offset: number): number | null {
  let from = 0
  for (let i = 0; i <= index && i < texts.length; i++) {
    const text = texts[i]
    if (!text.trim()) {
      if (i === index) return null
      continue
    }
    const at = source.indexOf(text, from)
    if (i === index) return at === -1 ? null : at + Math.min(Math.max(offset, 0), text.length)
    if (at !== -1) from = at + text.length
  }
  return null
}

/**
 * A Markdown table at the cursor (replacing any selection), on lines of its own with a blank line
 * before and after so it never runs into a paragraph. `rows` counts the header row. Columns are
 * padded to their header's width so the source reads as a table too. The first header cell ends
 * up selected, so typing names it; Tab then moves on (see tableCellJump).
 */
export function insertTable(value: string, start: number, end: number, cols: number, rows: number, header: (n: number) => string): Edit {
  const names = Array.from({ length: Math.max(1, cols) }, (_, i) => header(i + 1))
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  const table = [
    line(names),
    line(names.map((n) => '-'.repeat(Math.max(3, n.length)))),
    ...Array.from({ length: Math.max(1, rows - 1) }, () => line(names.map((n) => ' '.repeat(n.length)))),
  ].join('\n')
  const before = value.slice(0, start)
  const after = value.slice(end)
  // Blank lines around it, but no more than needed.
  const lead = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const trail = after === '' ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
  const text = lead + table + trail
  const first = start + lead.length + 2 // after "| "
  return { from: start, to: end, text, selStart: first, selEnd: first + names[0].length }
}

const isRow = (line: string) => /^\s*\|/.test(line)
const isDelimiter = (line: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line)
/** Where the unescaped pipes of a table row are, as offsets in the line. */
const pipes = (line: string) => {
  const at: number[] = []
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++
    else if (line[i] === '|') at.push(i)
  }
  return at
}

/**
 * Tab (or Shift+Tab, `back`) inside a Markdown table: select the next (previous) cell's text, so
 * typing replaces it, moving across the row and then to the next (previous) row, over the
 * |---| line. Tab in the last cell adds a new empty row. Null when the cursor isn't in a table
 * row, or Shift+Tab is in the first cell, so Tab keeps its usual meaning there.
 */
export function tableCellJump(value: string, caret: number, back: boolean): Edit | null {
  const lines = value.split('\n')
  const starts: number[] = []
  let offset = 0
  for (const l of lines) {
    starts.push(offset)
    offset += l.length + 1
  }
  let row = starts.findLastIndex((s) => s <= caret)
  if (!isRow(lines[row]) || isDelimiter(lines[row])) return null
  const cellsOf = (r: number) => {
    const p = pipes(lines[r])
    return p.slice(0, -1).map((from, i) => ({ from: starts[r] + from + 1, to: starts[r] + p[i + 1] }))
  }
  const select = (cell: { from: number; to: number }): Edit => {
    const raw = value.slice(cell.from, cell.to)
    const lead = raw.length - raw.trimStart().length
    const content = raw.trim()
    const at = content ? cell.from + lead : Math.min(cell.to, cell.from + 1)
    return { from: caret, to: caret, text: '', selStart: at, selEnd: content ? at + content.length : at }
  }
  let cells = cellsOf(row)
  if (!cells.length) return null
  let i = cells.findIndex((c) => caret <= c.to)
  if (i === -1) i = cells.length - 1
  i += back ? -1 : 1
  while (i < 0 || i >= cells.length) {
    // Off this row's end: on to the next table row, skipping the |---| line.
    let next = row + (back ? -1 : 1)
    while (next >= 0 && next < lines.length && isRow(lines[next]) && isDelimiter(lines[next])) next += back ? -1 : 1
    if (next < 0 || next >= lines.length || !isRow(lines[next])) {
      if (back) return null
      // Past the last cell: a new empty row like this one, with the cursor in its first cell.
      const end = starts[row] + lines[row].length
      const p = pipes(lines[row])
      const blank = p.slice(0, -1).map((from, k) => ' '.repeat(Math.max(1, p[k + 1] - from - 1)))
      const added = `\n${lines[row].slice(0, p[0])}|${blank.join('|')}|`
      const first = end + 1 + p[0] + 1 + Math.min(1, blank[0].length - 1)
      return { from: end, to: end, text: added, selStart: first, selEnd: first }
    }
    row = next
    cells = cellsOf(row)
    i = back ? cells.length - 1 : 0
  }
  return select(cells[i])
}

// ------------------------------------------------------------ the format bar (ED-02)

/**
 * Bold (`**`), italic (`_`) or inline code (`` ` ``) around the selection, or off again when it's
 * already there (inside or just outside the selection). With nothing selected, an empty pair with
 * the cursor between, or the pair around the cursor removed. A selection over several lines wraps
 * each non-empty line on its own (Markdown's inline marks don't cross lines); code over several
 * lines becomes a fenced block.
 */
export function toggleWrap(value: string, start: number, end: number, mark: string): Edit {
  const n = mark.length
  const sel = value.slice(start, end)
  // Already marked just outside the selection (or around an empty cursor): take the marks off.
  if (value.slice(start - n, start) === mark && value.slice(end, end + n) === mark) {
    return { from: start - n, to: end + n, text: sel, selStart: start - n, selEnd: end - n }
  }
  if (start === end) return { from: start, to: end, text: mark + mark, selStart: start + n, selEnd: start + n }
  // The selection holds the marks itself.
  if (!sel.includes('\n') && sel.length >= 2 * n && sel.startsWith(mark) && sel.endsWith(mark)) {
    const inner = sel.slice(n, sel.length - n)
    return { from: start, to: end, text: inner, selStart: start, selEnd: start + inner.length }
  }
  if (sel.includes('\n')) {
    if (mark === '`') {
      const from = lineStart(value, start)
      const to = lineEnd(value, end > start && value[end - 1] === '\n' ? end - 1 : end)
      const block = value.slice(from, to)
      const fenced = /^```[^\n]*\n[\s\S]*\n```$/.test(block)
      const text = fenced ? block.replace(/^```[^\n]*\n/, '').replace(/\n```$/, '') : '```\n' + block + '\n```'
      return { from, to, text, selStart: from, selEnd: from + text.length }
    }
    const lines = sel.split('\n')
    const marked = lines.filter((l) => l.trim()).every((l) => {
      const t = l.trim()
      return t.length >= 2 * n && t.startsWith(mark) && t.endsWith(mark)
    })
    const text = lines
      .map((l) => {
        if (!l.trim()) return l
        const lead = /^\s*/.exec(l)![0]
        const trail = /\s*$/.exec(l)![0]
        const core = l.slice(lead.length, l.length - trail.length)
        return lead + (marked ? core.slice(n, core.length - n) : mark + core + mark) + trail
      })
      .join('\n')
    return { from: start, to: end, text, selStart: start, selEnd: start + text.length }
  }
  // Spaces at the selection's edges stay outside the marks ("**word** " not "**word **").
  const lead = /^\s*/.exec(sel)![0]
  const trail = /\s*$/.exec(sel)![0]
  const core = sel.slice(lead.length, sel.length - trail.length)
  const text = lead + mark + core + mark + trail
  return { from: start, to: end, text, selStart: start + lead.length + n, selEnd: start + lead.length + n + core.length }
}

export type LinePrefix = 'heading' | 'bullet' | 'numbered' | 'quote'

const PREFIX_RE: Record<LinePrefix, RegExp> = {
  heading: /^(\s*)#{1,6}\s+/,
  bullet: /^(\s*)[-*+]\s+(?!\[[ xX]\])/,
  numbered: /^(\s*)\d+[.)]\s+/,
  quote: /^(\s*)>\s?/,
}

/**
 * A heading, bulleted or numbered list, or quote on the selected lines, or off again when every
 * selected line already is one. A bulleted line becomes numbered (and back), keeping its text.
 */
export function toggleLinePrefix(value: string, start: number, end: number, kind: LinePrefix): Edit {
  const from = lineStart(value, start)
  const to = lineEnd(value, end > start && value[end - 1] === '\n' ? end - 1 : end)
  const lines = value.slice(from, to).split('\n')
  const content = lines.filter((l) => l.trim())
  const remove = content.length > 0 && content.every((l) => PREFIX_RE[kind].test(l))
  let k = 0
  const out = lines.map((l) => {
    if (!l.trim() && lines.length > 1) return l
    if (remove) return l.replace(PREFIX_RE[kind], '$1')
    const indent = /^\s*/.exec(l)![0]
    let rest = l.slice(indent.length)
    if (kind === 'bullet' || kind === 'numbered') rest = rest.replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '')
    if (kind === 'heading') rest = rest.replace(/^#{1,6}\s+/, '')
    k++
    const prefix = kind === 'heading' ? '## ' : kind === 'bullet' ? '- ' : kind === 'numbered' ? `${k}. ` : '> '
    return indent + prefix + rest
  })
  const text = out.join('\n')
  if (start === end && lines.length === 1) {
    const pos = Math.max(from, Math.min(from + text.length, start + text.length - (to - from)))
    return { from, to, text, selStart: pos, selEnd: pos }
  }
  return { from, to, text, selStart: from, selEnd: from + text.length }
}

/** True when `s` is a single web address, so Link makes it the link's target rather than its text. */
const isUrl = (s: string) => /^(https?:\/\/|mailto:)\S+$/i.test(s.trim())

/**
 * A Markdown link. Selected text becomes the link's text with "https://" selected to type over;
 * a selected address becomes the target, with the cursor where the text goes; with nothing
 * selected, "link text" is selected to type over.
 */
export function insertLink(value: string, start: number, end: number, placeholder = 'link text'): Edit {
  const sel = value.slice(start, end)
  if (sel && isUrl(sel)) {
    const text = `[](${sel.trim()})`
    return { from: start, to: end, text, selStart: start + 1, selEnd: start + 1 }
  }
  const label = sel.replace(/\n+/g, ' ') || placeholder
  const text = `[${label}](https://)`
  if (!sel) return { from: start, to: end, text, selStart: start + 1, selEnd: start + 1 + label.length }
  const url = start + label.length + 3
  return { from: start, to: end, text, selStart: url, selEnd: url + 'https://'.length }
}

export type FormatAction = 'bold' | 'italic' | 'heading' | 'bullet' | 'numbered' | 'checklist' | 'quote' | 'link' | 'code'

/** One format bar button (or its shortcut) as an edit of the text. */
export function formatEdit(value: string, start: number, end: number, action: FormatAction, linkPlaceholder?: string): Edit {
  switch (action) {
    case 'bold':
      return toggleWrap(value, start, end, '**')
    case 'italic':
      return toggleWrap(value, start, end, '_')
    case 'code':
      return toggleWrap(value, start, end, '`')
    case 'link':
      return insertLink(value, start, end, linkPlaceholder)
    case 'checklist':
      return toggleChecklist(value, start, end)
    default:
      return toggleLinePrefix(value, start, end, action)
  }
}

/** The shortcut for a format action in a keydown, if any: Ctrl/⌘+B, I, K, E, Shift+7, Shift+8, Shift+L. */
export function formatShortcut(e: { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): FormatAction | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null
  const key = e.key.toLowerCase()
  if (!e.shiftKey) return key === 'b' ? 'bold' : key === 'i' ? 'italic' : key === 'k' ? 'link' : key === 'e' ? 'code' : null
  if (e.code === 'Digit7' || key === '7' || key === '&') return 'numbered'
  if (e.code === 'Digit8' || key === '8' || key === '*') return 'bullet'
  if (key === 'l') return 'checklist'
  return null
}

// ------------------------------------------------------------ links to notes (src/lib/noteLinks.ts)

/** A query this long is not a title being looked for any more. */
const NOTE_LINK_QUERY_MAX = 80

/**
 * `[[` was just typed: where it starts, when that should open the note picker; else null. `typed`
 * is the input event's data. Not on `[[[`, not after `!` (that would make an image), and not in
 * code, where `[[ -f x ]]` is ordinary shell.
 */
export function noteLinkTrigger(value: string, caret: number, typed: string | null): number | null {
  if (typed !== '[' || caret < 2 || value.slice(caret - 2, caret) !== '[[') return null
  const before = value[caret - 3]
  if (before === '[' || before === '!') return null
  if (inCode(value, caret)) return null
  return caret - 2
}

/** What's typed after the `[[` at `from`, up to the caret; null when the picker should close. */
export function noteLinkQuery(value: string, from: number, caret: number): string | null {
  if (value.slice(from, from + 2) !== '[[' || caret < from + 2) return null
  const q = value.slice(from + 2, caret)
  if (q.length > NOTE_LINK_QUERY_MAX || /[\n\]]/.test(q)) return null
  return q
}

/** `[title](href)` in place of value.slice(from, to), the caret after it. */
export function insertNoteLink(_value: string, from: number, to: number, href: string, title: string): Edit {
  const text = noteLinkMarkdown(title, href)
  const caret = from + text.length
  return { from, to, text, selStart: caret, selEnd: caret }
}

/** One match replaced (find and replace); the caret lands after the new text. */
export function replaceMatch(match: { start: number; end: number }, replacement: string): Edit {
  const at = match.start + replacement.length
  return { from: match.start, to: match.end, text: replacement, selStart: at, selEnd: at }
}

/**
 * Every match replaced, as one edit from the first match to the last (the text between them kept),
 * so one Undo takes it all back and a live session sees one paste. Null when there are none.
 */
export function replaceAllMatches(value: string, matches: readonly { start: number; end: number }[], replacement: string): Edit | null {
  if (!matches.length) return null
  const from = matches[0].start
  const to = matches[matches.length - 1].end
  const parts: string[] = []
  let at = from
  for (const m of matches) {
    parts.push(value.slice(at, m.start), replacement)
    at = m.end
  }
  const text = parts.join('')
  return { from, to, text, selStart: from + text.length, selEnd: from + text.length }
}
