import { describe, expect, it } from 'vitest'
import { findMatches, findText, joinPieces, matchFrom, pieceAt, type FindMatch } from '../src/lib/find'

const find = (text: string, query: string, exact = false) => findMatches(findText(text), query, exact)
const found = (text: string, query: string, exact = false) => find(text, query, exact).matches.map((m) => text.slice(m.start, m.end))

describe('findMatches', () => {
  it('maps matches back past accents, "ß" and combining marks', () => {
    expect(find('Phở bò', 'pho').matches).toEqual([{ start: 0, end: 3 }])
    expect(found('Die Straße.', 'strasse')).toEqual(['Straße'])
    expect(find('Maß', 's').matches).toEqual([{ start: 2, end: 3 }])
    const decomposed = 'café x'
    expect(find(decomposed, 'cafe').matches).toEqual([{ start: 0, end: 5 }])
  })

  it('lets any run of white space match a space, and keeps a typed space', () => {
    expect(found('a fish\n  sauce b', 'fish sauce')).toEqual(['fish\n  sauce'])
    expect(found('fish fishy', 'fish ')).toEqual(['fish '])
    expect(found('fish fishy', 'fish')).toEqual(['fish', 'fish'])
  })

  it('looks for what is typed as written first', () => {
    const r = find('fish sauce, fish, sauce', 'fish sauce')
    expect(r.words).toBe(false)
    expect(r.matches).toEqual([{ start: 0, end: 10 }])
  })

  it('falls back to each word, and to quoted phrases, when it is not there as written', () => {
    const text = 'onion, then ginger, then more onion'
    const r = find(text, 'onion ginger')
    expect(r.words).toBe(true)
    expect(r.matches.map((m) => text.slice(m.start, m.end))).toEqual(['onion', 'ginger', 'onion'])
    const t2 = 'lime, fish sauce and Fish  Sauce'
    const r2 = find(t2, '"fish sauce" lime')
    expect(r2.words).toBe(true)
    expect(r2.matches.map((m) => t2.slice(m.start, m.end))).toEqual(['lime', 'fish sauce', 'Fish  Sauce'])
    const r3 = find(t2, '"fish sauce"')
    expect(r3.words).toBe(false)
    expect(r3.matches.length).toBe(2)
  })

  it('never returns overlapping matches, and returns them in order', () => {
    expect(found('abc', 'ab bc')).toEqual(['ab'])
    const r = find('zz bc ab abc', 'bc ab')
    // "bc ab" is there as written.
    expect(r.words).toBe(false)
    const r2 = find('bc x ab abc', 'ab bc')
    const ms = r2.matches
    for (let i = 1; i < ms.length; i++) expect(ms[i].start).toBeGreaterThanOrEqual(ms[i - 1].end)
    expect(ms.map((m) => m.start)).toEqual([0, 5, 8])
  })

  it('matches case and accents exactly with Aa, and still falls back to words', () => {
    expect(found('phở pho Pho', 'Pho', true)).toEqual(['Pho'])
    const r = find('Onion and Ginger', 'Onion Ginger', true)
    expect(r.words).toBe(true)
    expect(r.matches.length).toBe(2)
    expect(find('onion and ginger', 'Onion Ginger', true).matches).toEqual([])
  })

  it('finds nothing for an empty query, white space or only marks', () => {
    expect(find('abc', '').matches).toEqual([])
    expect(find('a b c', '   ').matches).toEqual([])
    expect(find('é', '́̀').matches).toEqual([])
  })

  it('stays quick on a long note', () => {
    const text = 'Phở bò, Straße, ﬁne café. \n'.repeat(8000)
    const t0 = Date.now()
    const r = find(text, 'e')
    expect(r.matches.length).toBeGreaterThan(8000)
    expect(Date.now() - t0).toBeLessThan(2000)
  })
})

describe('matchFrom', () => {
  const ms: FindMatch[] = [
    { start: 2, end: 4 },
    { start: 10, end: 12 },
  ]
  it('finds the match at or after a position, wrapping', () => {
    expect(matchFrom(ms, 2)).toBe(0)
    expect(matchFrom(ms, 3)).toBe(1)
    expect(matchFrom(ms, 0)).toBe(0)
    expect(matchFrom(ms, 11)).toBe(0)
    expect(matchFrom([], 0)).toBe(-1)
  })
})

describe('joinPieces and pieceAt', () => {
  const pieces = [
    { text: 'The end', breakBefore: false },
    { text: 'Next ', breakBefore: true },
    { text: 'bo', breakBefore: false },
    { text: 'ld', breakBefore: false },
  ]
  const { text, offsets } = joinPieces(pieces)
  const lengths = pieces.map((p) => p.text.length)

  it('puts a break between blocks, so words in two paragraphs never run together', () => {
    expect(text).toBe('The end\nNext bold')
    expect(offsets).toEqual([0, 8, 13, 15])
    expect(find(text, 'dn').matches).toEqual([])
  })

  it('names both pieces of a match that crosses them', () => {
    const [m] = find(text, 'bold').matches
    expect(pieceAt(offsets, lengths, m.start, 'start')).toEqual({ piece: 2, offset: 0 })
    expect(pieceAt(offsets, lengths, m.end, 'end')).toEqual({ piece: 3, offset: 2 })
  })

  it('leans the right way on a separator', () => {
    // "end\nNext" matched as "end next": starts in the first piece, ends in the second.
    const [m] = find(text, 'end next').matches
    expect(pieceAt(offsets, lengths, m.start, 'start')).toEqual({ piece: 0, offset: 4 })
    expect(pieceAt(offsets, lengths, m.end, 'end')).toEqual({ piece: 1, offset: 4 })
    // On the separator itself: a start goes to the next piece, an end to the piece before.
    expect(pieceAt(offsets, lengths, 7, 'start')).toEqual({ piece: 1, offset: 0 })
    expect(pieceAt(offsets, lengths, 8, 'end')).toEqual({ piece: 0, offset: 7 })
  })
})
