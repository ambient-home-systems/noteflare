import { describe, expect, it } from 'vitest'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { buildCategories } from '../src/lib/categories'
import { foldMap, haystack, matcher, searchTerms, searchText } from '../src/lib/search'

const note = (fields: Partial<Note>): Note => ({ ...emptyNote(), version: 1, ...fields })

describe('searchText', () => {
  it('folds case and accents in Vietnamese, French and German', () => {
    expect(searchText('Phở')).toBe('pho')
    expect(searchText('Bún bò Huế')).toBe('bun bo hue')
    expect(searchText('Đà Nẵng')).toBe('da nang')
    expect(searchText('đường')).toBe('duong')
    expect(searchText('Crème brûlée à la française')).toBe('creme brulee a la francaise')
    expect(searchText('Ärger über Größe')).toBe('arger uber grosse')
  })
})

describe('matcher', () => {
  it('finds "pho" in "Phở at home", and the other way round', () => {
    expect(matcher('pho')(note({ title: 'Phở at home' }))).toBe(true)
    expect(matcher('PHỞ')(note({ body: 'pho at home' }))).toBe(true)
    expect(matcher('pho')(note({ title: 'Bún chả' }))).toBe(false)
  })

  it('looks in labels and in the folder and its parent folder', () => {
    const personal = note({ kind: 'category', title: 'Personal' })
    const recipes = note({ kind: 'category', title: 'Recipes', parentId: personal.id })
    const work = note({ kind: 'category', title: 'Work' })
    const cats = buildCategories([personal, recipes, work])
    const inRecipes = note({ title: 'Soup', category: recipes.id })
    const inPersonal = note({ title: 'Diary', category: personal.id })
    const inWork = note({ title: 'Plan', category: work.id, labels: ['family-ideas'] })
    const find = matcher('personal', cats)
    expect([inRecipes, inPersonal, inWork].filter(find)).toEqual([inRecipes, inPersonal])
    expect(matcher('family ideas'.replace(' ', '-'))(inWork)).toBe(true)
  })

  it('looks in a bookmark’s link, site and description', () => {
    const b = note({ kind: 'bookmark', title: 'A page', bookmark: { url: 'https://example.com/cà-phê', siteName: 'Example', description: 'Coffee guide' } })
    expect(matcher('ca-phe')(b)).toBe(true)
    expect(matcher('example')(b)).toBe(true)
    expect(matcher('coffee')(b)).toBe(true)
  })

  it('matches everything for an empty search, and keeps one folded copy per note version', () => {
    expect(matcher('  ')(note({}))).toBe(true)
    const n = note({ title: 'Café' })
    expect(haystack(n)).toBe(haystack(n))
    expect(haystack(n)).toContain('cafe')
  })
})

describe('search words and phrases (SRCH-01)', () => {
  it('folds the horn in ở, đ, ø, ß and white space', () => {
    expect(searchText('Phở'.normalize('NFD'))).toBe('pho')
    expect(searchText('Ørsted  Straße\tĐà')).toBe('orsted strasse da')
  })

  it('finds every word anywhere, in any order', () => {
    const n = note({ title: 'Stock', body: 'Char the onion.\n\nSlice the ginger thinly.' })
    expect(matcher('onion ginger')(n)).toBe(true)
    expect(matcher('ginger onion')(n)).toBe(true)
    expect(matcher('onion garlic')(n)).toBe(false)
  })

  it('keeps a quoted phrase together', () => {
    const a = note({ body: 'Add fish sauce to taste' })
    const b = note({ body: 'fish, then sauce' })
    expect(matcher('"fish sauce"')(a)).toBe(true)
    expect(matcher('"fish sauce"')(b)).toBe(false)
    expect(matcher('fish sauce')(b)).toBe(true)
    expect(searchTerms('"fish sauce" Phở "unclosed phrase')).toEqual(['fish sauce', 'pho', 'unclosed phrase'])
  })

  it('stays quick: 2 000 notes per keystroke well under 30 ms once folded', () => {
    const words = 'onion ginger garlic fish sauce lime basil rice noodle broth beef chicken soup market school'.split(' ')
    const notes = Array.from({ length: 2000 }, (_, i) =>
      note({ title: `Note ${i}`, body: Array.from({ length: 120 }, (_, j) => words[(i * 7 + j * 3) % words.length]).join(' '), labels: ['family'] }),
    )
    // The first pass folds and caches each note's text, as the board does when it first searches.
    notes.filter(matcher('warm'))
    const times: number[] = []
    for (const q of ['o', 'on', 'oni', 'onio', 'onion', 'onion g', 'onion gi', 'onion ginger', '"fish sauce"']) {
      const start = performance.now()
      notes.filter(matcher(q))
      times.push(performance.now() - start)
    }
    // Generous: a shared CI machine can be slow, but this is ~1–3 ms on a laptop.
    expect(Math.max(...times)).toBeLessThan(30)
  })
})

describe('foldMap', () => {
  // Every code point, 64 to a string, between plain letters and between capital sigmas.
  it('folds every code point exactly as searchText does', () => {
    for (const sep of ['a ', 'Σ']) {
      let chunk: string[] = []
      const check = () => {
        const s = chunk.join(sep)
        expect(foldMap(s).text).toBe(searchText(s))
        chunk = []
      }
      for (let cp = 0; cp <= 0x10ffff; cp++) {
        if (cp >= 0xd800 && cp <= 0xdfff) continue
        chunk.push(String.fromCodePoint(cp))
        if (chunk.length === 64) check()
      }
      if (chunk.length) check()
    }
    // Over two million code points, about 3 s here and more than the default 5 s on a slow CI runner.
  }, 30_000)

  it('folds mixed text from many scripts exactly as searchText does', () => {
    let seed = 12345
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) >>> 0
      return seed % n
    }
    const pools = [
      ['a', 'e', 'é', 'è', 'E', 'Ü', 'ñ', '́', '̣', '̉', 'ç'],
      ['Phở', 'bò', 'Huế', 'Đà', 'Nẵng', 'ường', 'ỹ'],
      ['ß', 'ẞ', 'æ', 'œ', 'ø', 'ł', 'đ', 'ı', 'İ', 'Æ', 'Ø'],
      ['ΟΔΟΣ', 'οδός', 'Σ', 'ς', 'σ', 'λόγος', 'ΆΣ'],
      ['한', '국', 'ᄒ', 'ᅡ', 'ᆫ', '글'],
      ['ﬁ', 'ﬂ', '½', '㎏', 'Ⅷ', 'Ａ', 'ｚ', '①'],
      ['😀', '👩‍👩‍👧', '❤️', '🏳️‍🌈', '👍🏽'],
      ['\ud800', '\udc00', '\udbff'],
      [' ', '\t', '\n', '\r', ' ', ' ', '　', ' ', '﻿', '  '],
    ]
    for (let n = 0; n < 3000; n++) {
      const parts: string[] = []
      const len = 1 + rand(16)
      for (let k = 0; k < len; k++) {
        const pool = pools[rand(pools.length)]
        parts.push(pool[rand(pool.length)])
      }
      const s = parts.join('')
      expect(foldMap(s).text, JSON.stringify(s)).toBe(searchText(s))
    }
  })

  const slices = (s: string) => {
    const m = foldMap(s)
    return [...m.text].map((_, i) => s.slice(m.starts[i], m.ends[i]))
  }

  it('maps each folded unit back to what it came from', () => {
    expect(foldMap('Straße').text).toBe('strasse')
    expect(slices('Straße')).toEqual(['S', 't', 'r', 'a', 'ß', 'ß', 'e'])
    const decomposed = 'ét'
    expect(slices(decomposed)).toEqual(['é', 't'])
    expect(foldMap('a \n\t b').text).toBe('a b')
    expect(slices('a \n\t b')).toEqual(['a', ' \n\t ', 'b'])
    expect(foldMap('ﬁn').text).toBe('fin')
    expect(slices('ﬁn')).toEqual(['ﬁ', 'ﬁ', 'n'])
    const emoji = foldMap('x😀y')
    expect(emoji.text).toBe('x😀y')
    expect(emoji.starts).toEqual([0, 1, 1, 3])
    expect(emoji.ends).toEqual([1, 3, 3, 4])
  })

  it('never goes backwards, and has a range for every unit', () => {
    const m = foldMap('Ärger  über\nGröße, ﬁne Phở 😀 é')
    expect(m.starts.length).toBe(m.text.length)
    expect(m.ends.length).toBe(m.text.length)
    for (let i = 1; i < m.starts.length; i++) {
      expect(m.starts[i]).toBeGreaterThanOrEqual(m.starts[i - 1])
      expect(m.ends[i]).toBeGreaterThanOrEqual(m.ends[i - 1])
    }
  })

  it('folds a final sigma as any other', () => {
    expect(searchText('ΟΔΟΣ')).toBe(searchText('οδοσ'))
    expect(searchText('οδος')).toBe(searchText('οδοσ'))
  })
})
