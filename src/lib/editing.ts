/**
 * Plain-text editing helpers for the Markdown note editor. Each returns the
 * slice of text to replace and where the selection should land afterwards, so
 * the editor can apply it as one native edit (keeping the browser's undo).
 */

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
