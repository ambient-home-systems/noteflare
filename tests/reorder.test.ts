import { describe, expect, it } from 'vitest'
import { neighbourId, reorderChanges, reorderPosition } from '../src/lib/reorder'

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
