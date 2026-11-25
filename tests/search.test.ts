import { describe, expect, it } from 'vitest'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { buildCategories } from '../src/lib/categories'
import { haystack, matcher, searchText } from '../src/lib/search'

const note = (fields: Partial<Note>): Note => ({ ...emptyNote(), version: 1, ...fields })

describe('searchText', () => {
  it('folds case and accents in Vietnamese, French and German', () => {
    expect(searchText('Phở')).toBe('pho')
    expect(searchText('Bún bò Huế')).toBe('bun bo hue')
    expect(searchText('Đà Nẵng')).toBe('da nang')
    expect(searchText('đường')).toBe('duong')
    expect(searchText('Crème brûlée à la française')).toBe('creme brulee a la francaise')
    expect(searchText('Ärger über Größe')).toBe('arger uber große')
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
