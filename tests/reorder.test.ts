import { describe, expect, it } from 'vitest'
import { insertChanges, neighbourId, reorderChanges, reorderPosition } from '../src/lib/reorder'
import { withPreview } from '../src/lib/dragPreview'

// Displayed order: highest position first.
const list = [
  { id: 'a', position: 40 },
  { id: 'b', position: 30 },
  { id: 'c', position: 20 },
  { id: 'd', position: 10 },
]
const order = (movedId: string, position: number) =>
  list.map((n) => (n.id === movedId ? { ...n, position } : n)).sort((x, y) => y.position - x.position).map((n) => n.id).join('')

describe('reorderPosition', () => {
  it('moving down lands after the target', () => {
    expect(order('a', reorderPosition(list, 'a', 'c')!)).toBe('bcad')
    expect(order('a', reorderPosition(list, 'a', 'd')!)).toBe('bcda')
  })
  it('moving up lands before the target', () => {
    expect(order('d', reorderPosition(list, 'd', 'b')!)).toBe('adbc')
    expect(order('d', reorderPosition(list, 'd', 'a')!)).toBe('dabc')
  })
  it('a note from another section lands before the target', () => {
    expect(reorderPosition(list, 'x', 'b')).toBe(35)
    expect(reorderPosition(list, 'x', 'a')).toBe(41)
  })
  it('does nothing for the same note or an unknown target', () => {
    expect(reorderPosition(list, 'a', 'a')).toBeNull()
    expect(reorderPosition(list, 'a', 'zz')).toBeNull()
  })
})

describe('neighbourId', () => {
  it('finds the note one step earlier or later', () => {
    expect(neighbourId(list, 'b', -1)).toBe('a')
    expect(neighbourId(list, 'b', 1)).toBe('c')
    expect(neighbourId(list, 'a', -1)).toBeNull()
    expect(neighbourId(list, 'zz', 1)).toBeNull()
  })
})

describe('reorderChanges', () => {
  /** The order after applying the changes, highest position first (ties by id, as the board sorts). */
  const apply = (items: { id: string; position: number }[], changes: { id: string; position: number }[]) => {
    const next = new Map(items.map((n) => [n.id, n.position]))
    for (const c of changes) next.set(c.id, c.position)
    return [...next].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).map(([id]) => id).join('')
  }
  it('changes only the moved note when there is room', () => {
    expect(reorderChanges(list, 'd', 'b')).toEqual([{ id: 'd', position: 35 }])
  })
  it('numbers the section afresh when the neighbours are too close to fit between', () => {
    const tight = [
      { id: 'a', position: 1764000000000 },
      { id: 'b', position: 1764000000000 + 0.0002 },
      { id: 'c', position: 100 },
    ].sort((x, y) => y.position - x.position)
    // b, a, c: no number lies between b and a.
    const changes = reorderChanges(tight, 'c', 'a')!
    expect(changes.length).toBeGreaterThan(1)
    expect(apply(tight, changes)).toBe('bca')
  })
  it('numbers the section afresh when neighbours share a position', () => {
    const same = [
      { id: 'a', position: 50 },
      { id: 'b', position: 50 },
      { id: 'c', position: 10 },
    ]
    const changes = reorderChanges(same, 'c', 'b')!
    expect(apply(same, changes)).toBe('acb')
    // The first note keeps its position.
    expect(changes.find((c) => c.id === 'a')).toBeUndefined()
  })
  it('moving down past equal positions lands after the target', () => {
    const same = [
      { id: 'a', position: 50 },
      { id: 'b', position: 20 },
      { id: 'c', position: 20 },
    ]
    expect(apply(same, reorderChanges(same, 'a', 'b')!)).toBe('bac')
  })
  it('does nothing for the same note', () => {
    expect(reorderChanges(list, 'a', 'a')).toBeNull()
  })
})

describe('insertChanges', () => {
  const rest = [
    { id: 'a', position: 40 },
    { id: 'b', position: 30 },
    { id: 'c', position: 20 },
  ]
  const moved = { id: 'x', position: 5 }
  const orderAfter = (items: { id: string; position: number }[], changes: { id: string; position: number }[]) => {
    const next = new Map([...items, moved].map((n) => [n.id, n.position]))
    for (const c of changes) next.set(c.id, c.position)
    return [...next].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([id]) => id).join('')
  }
  it('puts the note at the index, changing only its own position', () => {
    for (const [at, order] of [[0, 'xabc'], [1, 'axbc'], [2, 'abxc'], [3, 'abcx']] as const) {
      const changes = insertChanges(rest, moved, at)
      expect(changes.map((c) => c.id)).toEqual(['x'])
      expect(orderAfter(rest, changes)).toBe(order)
    }
  })
  it('keeps its position in an empty section', () => {
    expect(insertChanges([], moved, 0)).toEqual([{ id: 'x', position: 5 }])
  })
  it('numbers the section afresh when no position lies between the neighbours', () => {
    const tight = [
      { id: 'a', position: 7 },
      { id: 'b', position: 7 },
      { id: 'c', position: 7 },
    ]
    const changes = insertChanges(tight, moved, 1)
    expect(orderAfter(tight, changes)).toBe('axbc')
    expect(changes.some((c) => c.id === 'x')).toBe(true)
  })
  it('clamps an index past the end', () => {
    expect(orderAfter(rest, insertChanges(rest, moved, 99))).toBe('abcx')
  })
})

describe('withPreview', () => {
  const n = (id: string) => ({ id })
  const pinned = [n('a'), n('b')]
  const others = [n('c'), n('d'), n('e')]
  const ids = (s: { pinned: { id: string }[]; others: { id: string }[] }) => `${s.pinned.map((x) => x.id).join('')}|${s.others.map((x) => x.id).join('')}`
  it('shows the note at its new place in its own section', () => {
    expect(ids(withPreview(pinned, others, 'c', { pinned: false, index: 2 }))).toBe('ab|dec')
    expect(ids(withPreview(pinned, others, 'e', { pinned: false, index: 0 }))).toBe('ab|ecd')
  })
  it('shows it in the other section', () => {
    expect(ids(withPreview(pinned, others, 'd', { pinned: true, index: 1 }))).toBe('adb|ce')
    expect(ids(withPreview(pinned, others, 'a', { pinned: false, index: 3 }))).toBe('b|cdea')
  })
  it('leaves the lists alone for a note that is not there', () => {
    expect(withPreview(pinned, others, 'zz', { pinned: true, index: 0 })).toEqual({ pinned, others })
    expect(pinned.length + others.length).toBe(5)
  })
})
