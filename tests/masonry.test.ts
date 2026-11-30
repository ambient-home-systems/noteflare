import { describe, expect, it } from 'vitest'
import { columnCount, place } from '../src/lib/masonry'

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
