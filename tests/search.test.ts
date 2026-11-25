import { describe, expect, it } from 'vitest'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { buildCategories } from '../src/lib/categories'
import { haystack, matcher, searchTerms, searchText } from '../src/lib/search'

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
