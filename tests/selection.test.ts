import { describe, expect, it } from 'vitest'
import { pick } from '../src/lib/selection'

const shown = ['a', 'b', 'c', 'd', 'e']
const ids = (s: ReadonlySet<string>) => [...s].sort().join('')

describe('pick', () => {
  it('starts select mode with the note picked', () => {
    const p = pick(null, null, shown, 'c')
    expect(ids(p.selected)).toBe('c')
    expect(p.anchor).toBe('c')
  })
  it('picks and unpicks one note', () => {
    const one = pick(new Set(['a']), 'a', shown, 'c')
    expect(ids(one.selected)).toBe('ac')
    expect(ids(pick(one.selected, one.anchor, shown, 'a').selected)).toBe('c')
  })
  it('Shift+click picks from the note picked last to this one, either way', () => {
    expect(ids(pick(new Set(['b']), 'b', shown, 'd', true).selected)).toBe('bcd')
    expect(ids(pick(new Set(['d']), 'd', shown, 'a', true).selected)).toBe('abcd')
  })
  it('keeps what was picked and the anchor, so the range can be changed', () => {
    const first = pick(new Set(['a', 'c']), 'c', shown, 'd', true)
    expect(ids(first.selected)).toBe('acd')
    expect(first.anchor).toBe('c')
    expect(ids(pick(first.selected, first.anchor, shown, 'e', true).selected)).toBe('acde')
  })
  it('without a start, Shift+click picks the one note', () => {
    expect(ids(pick(null, null, shown, 'c', true).selected)).toBe('c')
    // The anchor was unpicked, or is no longer shown.
    expect(ids(pick(new Set(['a']), 'b', shown, 'd', true).selected)).toBe('ad')
    expect(ids(pick(new Set(['z']), 'z', shown, 'd', true).selected)).toBe('dz')
  })
})
