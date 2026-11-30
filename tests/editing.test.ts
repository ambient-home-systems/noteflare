import { describe, expect, it } from 'vitest'
import { applyEdit, continueList, formatEdit, formatShortcut, indentLines, insertLink, insertNoteLink, insertTable, noteLinkQuery, noteLinkTrigger, replaceAllMatches, replaceMatch, sourceOffset, tableCellJump, toggleChecklist, toggleLinePrefix, toggleWrap, type Edit } from '../src/lib/editing'
import { findMatches, findText } from '../src/lib/find'

/** Runs an edit on text with "|" marking the cursor (or two "|" a selection) and returns the result with markers. */
function run(marked: string, fn: (v: string, s: number, e: number) => Edit | null) {
  const s = marked.indexOf('|')
  const e = marked.lastIndexOf('|') - (marked.indexOf('|') === marked.lastIndexOf('|') ? 0 : 1)
  const value = marked.replace(/\|/g, '')
  const edit = fn(value, s, e)
  if (!edit) return null
  const out = applyEdit(value, edit)
  return edit.selStart === edit.selEnd
    ? out.slice(0, edit.selStart) + '|' + out.slice(edit.selStart)
    : out.slice(0, edit.selStart) + '|' + out.slice(edit.selStart, edit.selEnd) + '|' + out.slice(edit.selEnd)
}

describe('continueList', () => {
  it('continues bullets, checklists and numbered lists', () => {
    expect(run('- milk|', continueList)).toBe('- milk\n- |')
    expect(run('- [x] milk|', continueList)).toBe('- [x] milk\n- [ ] |')
    expect(run('  * a|', continueList)).toBe('  * a\n  * |')
    expect(run('9. nine|', continueList)).toBe('9. nine\n10. |')
    expect(run('1) one|', continueList)).toBe('1) one\n2) |')
  })
  it('splits an item when the cursor is in the middle', () => {
    expect(run('- [ ] buy| milk', continueList)).toBe('- [ ] buy\n- [ ] | milk')
  })
  it('ends the list on an empty item with a blank line, so the next line is its own paragraph', () => {
    // Checklist: milk, eggs, Enter on the empty item, then a sentence.
    expect(run('- [ ] milk\n- [ ] eggs\n- [ ] |', continueList)).toBe('- [ ] milk\n- [ ] eggs\n\n|')
    expect(run('- a\n- |', continueList)).toBe('- a\n\n|')
    expect(run('1. one\n2. |', continueList)).toBe('1. one\n\n|')
    expect(run('- a\n- |\nafter', continueList)).toBe('- a\n\n|\nafter')
    // An empty item on the first line, or after a blank line, has nothing to separate from.
    expect(run('- |', continueList)).toBe('|')
    expect(run('text\n\n- |', continueList)).toBe('text\n\n|')
  })
  it('moves an empty nested item out one level before ending the list', () => {
    expect(run('- a\n  - b\n  - |', continueList)).toBe('- a\n  - b\n- |')
    expect(run('- [ ] a\n  - [ ] b\n  - [ ] |', continueList)).toBe('- [ ] a\n  - [ ] b\n- [ ] |')
    expect(run('1. a\n   1. b\n   2. |', continueList)).toBe('1. a\n   1. b\n 2. |')
    expect(run('- a\n\t- |', continueList)).toBe('- a\n- |')
    // Then, at the top level, it ends.
    expect(run('- a\n  - b\n- |', continueList)).toBe('- a\n  - b\n\n|')
  })
  it('leaves plain lines and the marker itself alone', () => {
    expect(run('hello|', continueList)).toBeNull()
    expect(run('-| a', continueList)).toBeNull()
    expect(run('|- a|', continueList)).toBeNull()
  })
})

describe('indentLines', () => {
  it('indents and outdents the current line', () => {
    expect(run('- a|', (v, s, e) => indentLines(v, s, e, false))).toBe('  - a|')
    expect(run('  - a|', (v, s, e) => indentLines(v, s, e, true))).toBe('- a|')
    expect(run('|- a', (v, s, e) => indentLines(v, s, e, true))).toBe('|- a')
  })
  it('indents every selected line', () => {
    expect(run('|a\nb|\nc', (v, s, e) => indentLines(v, s, e, false))).toBe('  |a\n  b|\nc')
  })
})

describe('toggleChecklist', () => {
  it('turns a plain line into a checklist item and back', () => {
    expect(run('buy milk|', toggleChecklist)).toBe('- [ ] buy milk|')
    expect(run('- [ ] buy milk|', toggleChecklist)).toBe('buy milk|')
  })
  it('converts bullets and numbers, keeping indentation', () => {
    expect(run('  - eggs|', toggleChecklist)).toBe('  - [ ] eggs|')
    expect(run('3. eggs|', toggleChecklist)).toBe('- [ ] eggs|')
  })
  it('starts a checklist on an empty line', () => {
    expect(run('|', toggleChecklist)).toBe('- [ ] |')
  })
  it('handles a selection over several lines, skipping blank ones', () => {
    expect(run('|a\n\nb|', toggleChecklist)).toBe('|- [ ] a\n\n- [ ] b|')
    expect(run('|- [ ] a\n- [x] b|', toggleChecklist)).toBe('|a\nb|')
  })
  it('mixed selections become all checklist items', () => {
    expect(run('|- [ ] a\nb|', toggleChecklist)).toBe('|- [ ] a\n- [ ] b|')
  })
})

describe('sourceOffset', () => {
  const source = '**Saturday**: train at 8:10\n\n- [ ] Book the cabin\n- [ ] Book the train'
  // The text nodes the preview renders, in order.
  const texts = ['Saturday', ': train at 8:10', '\n', 'Book the cabin', '\n', 'Book the train']

  it('maps a click in plain text to the same place in the source', () => {
    expect(sourceOffset(source, texts, 1, 4)).toBe(source.indexOf(': train') + 4)
    expect(sourceOffset(source, texts, 0, 3)).toBe(2 + 3)
  })

  it('finds repeated words in order, not their first occurrence', () => {
    const repeated = ['Book', ' the cabin', 'Book', ' the train']
    const src = '- **Book** the cabin\n- **Book** the train'
    expect(sourceOffset(src, repeated, 2, 2)).toBe(src.lastIndexOf('Book') + 2)
  })

  it('skips pieces the source does not hold as written', () => {
    const src = '1. first\n2. second &amp; third'
    expect(sourceOffset(src, ['1.', 'first', 'second & third'], 1, 0)).toBe(src.indexOf('first'))
    expect(sourceOffset(src, ['first', 'second & third'], 1, 2)).toBeNull()
  })

  it('returns null for whitespace or an index past the end, and clamps the offset', () => {
    expect(sourceOffset(source, texts, 2, 0)).toBeNull()
    expect(sourceOffset(source, texts, 9, 0)).toBeNull()
    expect(sourceOffset(source, texts, 3, 99)).toBe(source.indexOf('Book the cabin') + 'Book the cabin'.length)
  })
})

/** Like run(), for tables: "‸" marks the cursor (two of them a selection); the result shows a selection as «…». */
function runTable(marked: string, fn: (v: string, s: number, e: number) => Edit | null) {
  const s = marked.indexOf('‸')
  const e = marked.lastIndexOf('‸') - (s === marked.lastIndexOf('‸') ? 0 : 1)
  const value = marked.replace(/‸/g, '')
  const edit = fn(value, s, e)
  if (!edit) return null
  const out = applyEdit(value, edit)
  return edit.selStart === edit.selEnd
    ? out.slice(0, edit.selStart) + '‸' + out.slice(edit.selStart)
    : out.slice(0, edit.selStart) + '«' + out.slice(edit.selStart, edit.selEnd) + '»' + out.slice(edit.selEnd)
}
const col = (n: number) => `Column ${n}`

describe('insertTable', () => {
  const insert = (cols: number, rows: number) => (v: string, s: number, e: number) => insertTable(v, s, e, cols, rows, col)

  it('makes a table of the size asked for, padded to read as one, with the first header selected', () => {
    expect(runTable('‸', insert(3, 3))).toBe(
      '| «Column 1» | Column 2 | Column 3 |\n| -------- | -------- | -------- |\n|          |          |          |\n|          |          |          |\n',
    )
    // At least a header and one row, and one column.
    expect(runTable('‸', insert(0, 1))).toBe('| «Column 1» |\n| -------- |\n|          |\n')
  })

  it('keeps a blank line between it and the text around it, without adding extra ones', () => {
    expect(runTable('Prices:‸', insert(2, 2))).toBe('Prices:\n\n| «Column 1» | Column 2 |\n| -------- | -------- |\n|          |          |\n')
    expect(runTable('Prices:\n‸\nAfter', insert(1, 2))).toBe('Prices:\n\n| «Column 1» |\n| -------- |\n|          |\n\nAfter')
    expect(runTable('A\n\n‸\n\nB', insert(1, 2))).toBe('A\n\n| «Column 1» |\n| -------- |\n|          |\n\nB')
  })

  it('replaces a selection', () => {
    expect(runTable('x ‸old‸ y', insert(1, 2))).toBe('x \n\n| «Column 1» |\n| -------- |\n|          |\n\n y')
  })

  it('parses as the table it looks like', async () => {
    const { parseMarkdown } = await import('@tanstack/markdown/parser')
    const text = applyEdit('Intro', insertTable('Intro', 5, 5, 3, 4, col))
    const [, table] = parseMarkdown(text).children
    expect(table).toMatchObject({ type: 'table', header: { length: 3 }, rows: { length: 3 } })
  })
})

describe('tableCellJump', () => {
  const tab = (v: string, s: number) => tableCellJump(v, s, false)
  const shiftTab = (v: string, s: number) => tableCellJump(v, s, true)
  const table = '| Item | Qty |\n| ---- | --- |\n| Tea  | 2   |\n|      |     |'

  it('moves to the next cell, selecting its text, across the row and over the |---| line', () => {
    expect(runTable('| It‸em | Qty |\n| ---- | --- |\n| Tea  | 2   |', tab)).toBe('| Item | «Qty» |\n| ---- | --- |\n| Tea  | 2   |')
    expect(runTable('| Item | Q‸ty |\n| ---- | --- |\n| Tea  | 2   |', tab)).toBe('| Item | Qty |\n| ---- | --- |\n| «Tea»  | 2   |')
  })

  it('puts the cursor in an empty cell', () => {
    expect(runTable(table.replace('| 2   |', '| 2‸   |'), tab)).toBe('| Item | Qty |\n| ---- | --- |\n| Tea  | 2   |\n| ‸     |     |')
  })

  it('goes back with Shift+Tab, and leaves Tab alone in the first cell', () => {
    expect(runTable('| Item | Qty |\n| ---- | --- |\n| T‸ea  | 2   |', shiftTab)).toBe('| Item | «Qty» |\n| ---- | --- |\n| Tea  | 2   |')
    expect(runTable('| It‸em | Qty |\n| ---- | --- |', shiftTab)).toBeNull()
  })

  it('adds a new empty row after the last cell', () => {
    expect(runTable('| Item | Qty |\n| ---- | --- |\n| Tea  | 2‸   |', tab)).toBe('| Item | Qty |\n| ---- | --- |\n| Tea  | 2   |\n| ‸     |     |')
    expect(runTable('| Item | Qty |\n| ---- | --- |\n| Tea  | 2‸   |\n\nAfter', tab)).toBe('| Item | Qty |\n| ---- | --- |\n| Tea  | 2   |\n| ‸     |     |\n\nAfter')
  })

  it("ignores escaped pipes, and does nothing outside a table or on its |---| line", () => {
    expect(runTable('| a \\| b‸ | c |', tab)).toBe('| a \\| b | «c» |')
    expect(runTable('Just ‸text', tab)).toBeNull()
    expect(runTable('| a |\n| -‸-- |', tab)).toBeNull()
  })
})

describe('the format bar (ED-02)', () => {
  const bold = (v: string, s: number, e: number) => toggleWrap(v, s, e, '**')
  const italic = (v: string, s: number, e: number) => toggleWrap(v, s, e, '_')
  const code = (v: string, s: number, e: number) => toggleWrap(v, s, e, '`')

  it('bold, italic and code: an empty pair at the cursor, and off again', () => {
    expect(run('a |b', bold)).toBe('a **|**b')
    expect(run('a **|**b', bold)).toBe('a |b')
    expect(run('x|', italic)).toBe('x_|_')
    expect(run('x|', code)).toBe('x`|`')
  })

  it('wrap a single-line selection, leaving edge spaces outside, and unwrap it', () => {
    expect(run('say |hello |there', bold)).toBe('say **|hello|** there')
    expect(run('say **|hello|** there', bold)).toBe('say |hello| there')
    expect(run('say |**hello**| there', bold)).toBe('say |hello| there')
    expect(run('|word|', italic)).toBe('_|word|_')
  })

  it('wrap each line of a multi-line selection, and code becomes a fenced block', () => {
    expect(run('|one\n\ntwo|', bold)).toBe('|**one**\n\n**two**|')
    expect(run('|**one**\n**two**|', bold)).toBe('|one\ntwo|')
    expect(run('|a\nb|', code)).toBe('|```\na\nb\n```|')
    expect(run('|```\na\nb\n```|', code)).toBe('|a\nb|')
  })

  it('heading, lists and quote on the cursor line, and off again', () => {
    expect(run('Title|', (v, s, e) => toggleLinePrefix(v, s, e, 'heading'))).toBe('## Title|')
    expect(run('## Title|', (v, s, e) => toggleLinePrefix(v, s, e, 'heading'))).toBe('Title|')
    expect(run('milk|', (v, s, e) => toggleLinePrefix(v, s, e, 'bullet'))).toBe('- milk|')
    expect(run('- milk|', (v, s, e) => toggleLinePrefix(v, s, e, 'bullet'))).toBe('milk|')
    expect(run('wise words|', (v, s, e) => toggleLinePrefix(v, s, e, 'quote'))).toBe('> wise words|')
    expect(run('> wise words|', (v, s, e) => toggleLinePrefix(v, s, e, 'quote'))).toBe('wise words|')
  })

  it('numbers the selected lines, turns bullets into numbers and back, and keeps blank lines', () => {
    expect(run('|a\nb\n\nc|', (v, s, e) => toggleLinePrefix(v, s, e, 'numbered'))).toBe('|1. a\n2. b\n\n3. c|')
    expect(run('|- a\n- b|', (v, s, e) => toggleLinePrefix(v, s, e, 'numbered'))).toBe('|1. a\n2. b|')
    expect(run('|1. a\n2. b|', (v, s, e) => toggleLinePrefix(v, s, e, 'bullet'))).toBe('|- a\n- b|')
    expect(run('|1. a\n2. b|', (v, s, e) => toggleLinePrefix(v, s, e, 'numbered'))).toBe('|a\nb|')
    // A checklist item becomes a plain bullet.
    expect(run('- [ ] milk|', (v, s, e) => toggleLinePrefix(v, s, e, 'bullet'))).toBe('- milk|')
  })

  it('links: selected text, a selected address, and nothing selected', () => {
    expect(run('see |docs|', insertLink)).toBe('see [docs](|https://|)')
    expect(run('|https://example.com|', insertLink)).toBe('[|](https://example.com)')
    expect(run('go |', insertLink)).toBe('go [|link text|](https://)')
  })

  it('every button maps to an edit, and the shortcuts to buttons', () => {
    expect(run('x|', (v, s, e) => formatEdit(v, s, e, 'checklist'))).toBe('- [ ] x|')
    expect(run('x|', (v, s, e) => formatEdit(v, s, e, 'numbered'))).toBe('1. x|')
    const k = (key: string, extra: Partial<{ shiftKey: boolean; code: string; metaKey: boolean }> = {}) =>
      formatShortcut({ key, ctrlKey: !extra.metaKey, metaKey: !!extra.metaKey, shiftKey: !!extra.shiftKey, altKey: false, code: extra.code })
    expect(k('b')).toBe('bold')
    expect(k('i', { metaKey: true })).toBe('italic')
    expect(k('k')).toBe('link')
    expect(k('&', { shiftKey: true, code: 'Digit7' })).toBe('numbered')
    expect(k('*', { shiftKey: true, code: 'Digit8' })).toBe('bullet')
    expect(k('L', { shiftKey: true })).toBe('checklist')
    expect(formatShortcut({ key: 'b', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false })).toBeNull()
  })
})

describe('links to notes', () => {
  it('opens the picker on the second [', () => {
    expect(noteLinkTrigger('See [[', 6, '[')).toBe(4)
    expect(noteLinkTrigger('[[', 2, '[')).toBe(0)
    // Not on a third bracket, not after !, not when something else was typed.
    expect(noteLinkTrigger('[[[', 3, '[')).toBeNull()
    expect(noteLinkTrigger('![[', 3, '[')).toBeNull()
    expect(noteLinkTrigger('See [[', 6, null)).toBeNull()
    expect(noteLinkTrigger('See [[x', 7, 'x')).toBeNull()
    expect(noteLinkTrigger('See [', 5, '[')).toBeNull()
  })

  it('opens nothing inside code', () => {
    const fence = '```sh\nif [['
    expect(noteLinkTrigger(fence, fence.length, '[')).toBeNull()
    const inline = 'Run `[['
    expect(noteLinkTrigger(inline, inline.length, '[')).toBeNull()
    const after = '```\ncode\n```\n[['
    expect(noteLinkTrigger(after, after.length, '[')).toBe(after.length - 2)
  })

  it('reads the query and knows when to close', () => {
    expect(noteLinkQuery('a [[trip', 2, 8)).toBe('trip')
    expect(noteLinkQuery('a [[', 2, 4)).toBe('')
    expect(noteLinkQuery('a [[trip\nx', 2, 10)).toBeNull()
    expect(noteLinkQuery('a [[tr]ip', 2, 9)).toBeNull()
    expect(noteLinkQuery('a [[trip', 2, 3)).toBeNull()
    expect(noteLinkQuery('a [trip', 2, 7)).toBeNull()
    expect(noteLinkQuery('[[' + 'x'.repeat(81), 0, 83)).toBeNull()
  })

  it('inserts the link with its title escaped, the caret after it', () => {
    const value = 'See [[tri and more'
    const e = insertNoteLink(value, 4, 9, '/notes/note/abc', 'Trip [v2]')
    const out = applyEdit(value, e)
    expect(out).toBe('See [Trip \\[v2\\]](/notes/note/abc) and more')
    expect(out.slice(0, e.selStart)).toBe('See [Trip \\[v2\\]](/notes/note/abc)')
    expect(e.selEnd).toBe(e.selStart)
  })
})

describe('replaceAllMatches', () => {
  it('replaces every match as one edit from the first to the last', () => {
    const value = 'x a y a z a w'
    const matches = [2, 6, 10].map((s) => ({ start: s, end: s + 1 }))
    const edit = replaceAllMatches(value, matches, 'BB')!
    expect(edit.from).toBe(2)
    expect(edit.to).toBe(11)
    expect(applyEdit(value, edit)).toBe('x BB y BB z BB w')
    expect(edit.selStart).toBe(edit.selEnd)
    expect(edit.selStart).toBe('x BB y BB z BB'.length)
  })

  it('replaces matches found with accents forgiven, leaving no stray mark', () => {
    const value = 'Café, CAFE, café!'
    const { matches } = findMatches(findText(value), 'cafe', false)
    expect(matches.length).toBe(3)
    expect(applyEdit(value, replaceAllMatches(value, matches, 'tea')!)).toBe('tea, tea, tea!')
  })

  it('handles a replacement holding the search, an empty one, and none to replace', () => {
    const value = 'a b a'
    const { matches } = findMatches(findText(value), 'a', false)
    expect(applyEdit(value, replaceAllMatches(value, matches, 'aa')!)).toBe('aa b aa')
    expect(applyEdit(value, replaceAllMatches(value, matches, '')!)).toBe(' b ')
    expect(replaceAllMatches(value, [], 'x')).toBeNull()
  })
})

describe('replaceMatch', () => {
  it('replaces one match and puts the caret after it', () => {
    const edit = replaceMatch({ start: 2, end: 5 }, 'dog')
    expect(applyEdit('a cat b', edit)).toBe('a dog b')
    expect(edit.selStart).toBe(5)
    expect(edit.selEnd).toBe(5)
  })
})
