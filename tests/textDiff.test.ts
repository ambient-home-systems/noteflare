import { describe, expect, it } from 'vitest'
import { collapseUnchanged, diffLines, diffNotes } from '../src/lib/textDiff'

const show = (lines: { kind: string; text?: string; count?: number }[]) =>
  lines.map((l) => (l.kind === 'gap' ? `…${l.count}` : `${l.kind === 'same' ? ' ' : l.kind === 'added' ? '+' : '-'}${l.text}`))

describe('diffLines', () => {
  it('finds added, removed and changed lines', () => {
    expect(show(diffLines('a\nb\nc', 'a\nb\nx\nc'))).toEqual([' a', ' b', '+x', ' c'])
    expect(show(diffLines('a\nb\nc', 'a\nc'))).toEqual([' a', '-b', ' c'])
    expect(show(diffLines('a\nb\nc', 'a\nB\nc'))).toEqual([' a', '-b', '+B', ' c'])
    expect(show(diffLines('milk\neggs\nbread\ntea', 'eggs\nmilk\nbread\ncoffee'))).toEqual(['-milk', ' eggs', '+milk', ' bread', '-tea', '+coffee'])
  })

  it('handles identical texts and empty sides', () => {
    expect(show(diffLines('a\nb', 'a\nb'))).toEqual([' a', ' b'])
    expect(diffLines('', '')).toEqual([])
    expect(show(diffLines('', 'a\nb'))).toEqual(['+a', '+b'])
    expect(show(diffLines('a\nb', ''))).toEqual(['-a', '-b'])
  })

  it('shows a middle too large to compare as removed, then added', () => {
    const before = Array.from({ length: 3000 }, (_, i) => `old ${i}`)
    const after = Array.from({ length: 3000 }, (_, i) => `new ${i}`)
    const out = diffLines(['top', ...before, 'end'].join('\n'), ['top', ...after, 'end'].join('\n'))
    expect(out).toHaveLength(6002)
    expect(out[0]).toEqual({ kind: 'same', text: 'top' })
    expect(out.slice(1, 3001).every((l) => l.kind === 'removed')).toBe(true)
    expect(out.slice(3001, 6001).every((l) => l.kind === 'added')).toBe(true)
    expect(out[6001]).toEqual({ kind: 'same', text: 'end' })
  })

  it('shows a changed title as a changed first line', () => {
    expect(show(diffNotes({ title: 'Plan', body: 'x' }, { title: 'Plan B', body: 'x' }))).toEqual(['-Plan', '+Plan B', ' x'])
  })
})

describe('collapseUnchanged', () => {
  it('folds long unchanged runs, keeping context around each change', () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i}`)
    const after = [...before]
    after[10] = 'changed'
    expect(show(collapseUnchanged(diffLines(before.join('\n'), after.join('\n')), 2))).toEqual(['…8', ' l8', ' l9', '-l10', '+changed', ' l11', ' l12', '…7'])
  })

  it('leaves short runs alone', () => {
    expect(show(collapseUnchanged(diffLines('a\nb\nc', 'a\nx\nc')))).toEqual([' a', '-b', '+x', ' c'])
  })
})
