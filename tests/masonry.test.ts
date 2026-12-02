import { describe, expect, it } from 'vitest'
import { columnCount, nearestSlot, place, type Item } from '../src/lib/masonry'

describe('columnCount', () => {
  it('fits as many columns as are at least the least width', () => {
    expect(columnCount(1000, 240, 16)).toBe(3)
    expect(columnCount(1040, 240, 16)).toBe(4)
    expect(columnCount(100, 240, 16)).toBe(1)
  })
  it('never more than asked', () => {
    expect(columnCount(1040, 240, 16, 2)).toBe(2)
    expect(columnCount(1040, 240, 16, 0)).toBe(1)
  })
})

describe('place', () => {
  const card = (height: number) => ({ height, space: 16 })
  it('puts each card in the shortest column, the leftmost on a tie', () => {
    const { at, height, width } = place([card(100), card(50), card(80), card(30)], 528, 2, 16)
    expect(width).toBe(256)
    expect(at).toEqual([
      { left: 0, top: 0 },
      { left: 272, top: 0 },
      { left: 272, top: 66 },
      { left: 0, top: 116 },
    ])
    expect(height).toBe(146)
  })
  it('keeps a label with the card after it', () => {
    const { at } = place([card(10), { height: 20, space: 8, label: true }, card(40), card(5)], 528, 2, 16)
    // The label takes the empty column, and its card goes under it even though column 1 is now shorter.
    expect(at[1]).toEqual({ left: 272, top: 0 })
    expect(at[2]).toEqual({ left: 272, top: 28 })
    expect(at[3]).toEqual({ left: 0, top: 26 })
  })
  it('is empty with nothing to place', () => {
    expect(place([], 500, 3, 16).height).toBe(0)
  })
})

describe('nearestSlot', () => {
  // Three columns of 100 over 320, 10 apart: columns start at 0, 110 and 220.
  const card = (height: number): Item => ({ height, space: 10 })
  const rest = [card(100), card(50), card(80), card(40)]
  const dragged = card(60)
  const all = [0, 1, 2, 3, 4]
  const slot = (x: number, y: number, slots = all, prefer?: Set<number>) => nearestSlot(rest, dragged, slots, 320, 3, 10, { x, y }, prefer)

  it('is the place in the order that draws the card under the pointer', () => {
    for (const s of all) {
      const list = [...rest.slice(0, s), dragged, ...rest.slice(s)]
      const { at, width } = place(list, 320, 3, 10)
      expect(slot(at[s].left + width / 2, at[s].top + 30)).toBe(s)
    }
  })
  it('is the nearest place when the pointer is over none', () => {
    // Far below everything, under the middle column: the last place is drawn there (its foot is the highest).
    expect(slot(160, 900)).toBe(4)
    // Left of the board, at the top: the first place.
    expect(slot(-50, 10)).toBe(0)
  })
  it('depends on the pointer alone, so showing the card there changes nothing', () => {
    const first = slot(250, 120)
    expect(slot(250, 120)).toBe(first)
  })
  it('only offers the slots asked for', () => {
    expect(slot(10, 10)).toBe(0)
    expect(slot(10, 10, [2, 3])).toBe(3)
    expect(slot(10, 10, [])).toBe(-1)
  })
  it('a card after a label goes under it, and a preferred place wins where two overlap', () => {
    const label: Item = { height: 20, space: 5, label: true }
    // Pinned label, one pinned card, Others label, one other card; one column.
    const board = [label, card(100), label, card(100)]
    const at = (y: number, prefer?: Set<number>) => nearestSlot(board, dragged, [1, 2, 3, 4], 100, 1, 10, { x: 50, y }, prefer)
    // Slot 2 (end of Pinned) is drawn at 135, slot 3 (start of Others) at 160: at 170 the pointer is in both.
    expect(at(170)).toBe(2)
    expect(at(170, new Set([3, 4]))).toBe(3)
    expect(at(170, new Set([1, 2]))).toBe(2)
    // Over the pinned card itself, only Pinned will do, whatever is preferred.
    expect(at(30, new Set([3, 4]))).toBe(1)
  })
})
