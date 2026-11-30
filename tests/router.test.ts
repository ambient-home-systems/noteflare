import { describe, expect, it } from 'vitest'
import { historyMode, pageTitle, parseRoute, routePath, stripBase, withoutLaunchParams, type Route } from '../src/lib/router'

const NB = '7d4e2f10-3c5b-4a6d-8e9f-0a1b2c3d4e5f'
const NOTE = '11111111-2222-4333-8444-555555555555'

describe('parseRoute', () => {
  it('reads every place in My notes, and / as Notes', () => {
    expect(parseRoute('/')).toEqual({ notebook: null, place: 'notes' })
    for (const place of ['notes', 'bookmarks', 'media', 'reminders', 'archive', 'trash'] as const)
      expect(parseRoute(`/${place}`)).toEqual({ notebook: null, place })
  })

  it('reads shared notebooks, Protected and an open note', () => {
    expect(parseRoute(`/nb/${NB}/bookmarks`)).toEqual({ notebook: NB, place: 'bookmarks' })
    expect(parseRoute(`/nb/${NB}`)).toEqual({ notebook: NB, place: 'notes' })
    expect(parseRoute('/nb/protected/archive')).toEqual({ notebook: 'protected', place: 'archive' })
    expect(parseRoute(`/notes/note/${NOTE}`)).toEqual({ notebook: null, place: 'notes', note: NOTE })
    expect(parseRoute(`/nb/${NB}/trash/note/${NOTE}`)).toEqual({ notebook: NB, place: 'trash', note: NOTE })
  })

  it('reads filters from the query string', () => {
    expect(parseRoute('/notes', '?c=abc-1&l=family%20ideas&q=ph%E1%BB%9F')).toEqual({ notebook: null, place: 'notes', category: 'abc-1', label: 'family ideas', query: 'phở' })
    expect(parseRoute('/bookmarks', '?c=none&f=archived')).toEqual({ notebook: null, place: 'bookmarks', category: 'none', filter: 'archived' })
    expect(parseRoute('/media', '?tab=files')).toEqual({ notebook: null, place: 'media', files: true })
    // A label only filters Notes; a filter only Bookmarks.
    expect(parseRoute('/archive', '?l=x&f=unread&tab=files')).toEqual({ notebook: null, place: 'archive' })
  })

  it('reads Settings tabs', () => {
    expect(parseRoute('/settings/people')).toMatchObject({ settings: 'people' })
    expect(parseRoute('/settings')).toMatchObject({ settings: 'general' })
    expect(parseRoute('/settings/billing')).toBeNull()
  })

  it("refuses addresses that aren't the app's", () => {
    for (const p of ['/images', '/notes/extra', '/nb', '/nb/a b/notes', '/notes/note', '/notes/note/x/y', '/%E0%A4%A', '/api/notes', '/s/abc'])
      expect(parseRoute(p), p).toBeNull()
  })
})

describe('routePath', () => {
  it('writes what parseRoute reads, for every kind of route', () => {
    const routes: Route[] = [
      { notebook: null, place: 'notes' },
      { notebook: null, place: 'notes', category: 'none', label: 'a/b & c', query: 'x y' },
      { notebook: NB, place: 'media', files: true },
      { notebook: 'protected', place: 'reminders', note: NOTE },
      { notebook: null, place: 'bookmarks', filter: 'unread', category: 'c1' },
    ]
    for (const r of routes) {
      const url = new URL(routePath(r), 'https://x.invalid')
      expect(parseRoute(url.pathname, url.search)).toEqual(r)
    }
    expect(routePath({ notebook: null, place: 'notes', settings: 'security', note: NOTE })).toBe('/settings/security')
  })

  it('keeps filters that do not apply out of the address', () => {
    expect(routePath({ notebook: null, place: 'archive', label: 'x', filter: 'archived', files: true })).toBe('/archive')
  })
})

describe('historyMode', () => {
  const notes: Route = { notebook: null, place: 'notes' }
  it('pushes places, notebooks, folders, labels, an open note and Settings', () => {
    expect(historyMode(notes, { ...notes, place: 'bookmarks' })).toBe('push')
    expect(historyMode(notes, { ...notes, notebook: NB })).toBe('push')
    expect(historyMode(notes, { ...notes, category: 'c' })).toBe('push')
    expect(historyMode(notes, { ...notes, label: 'l' })).toBe('push')
    expect(historyMode(notes, { ...notes, note: NOTE })).toBe('push')
    expect(historyMode(notes, { ...notes, settings: 'general' })).toBe('push')
  })
  it('replaces while typing a search, and does nothing when nothing changed', () => {
    expect(historyMode(notes, { ...notes, query: 'p' })).toBe('replace')
    expect(historyMode({ ...notes, query: 'p' }, { ...notes, query: 'ph' })).toBe('replace')
    expect(historyMode(notes, { ...notes })).toBe('none')
    expect(historyMode({ ...notes, settings: 'general' }, { ...notes, settings: 'people' })).toBe('replace')
    expect(historyMode(null, notes)).toBe('replace')
  })
})

describe('helpers', () => {
  it('strip the base the app is served under', () => {
    expect(stripBase('/demo/notes', '/demo/')).toBe('/notes')
    expect(stripBase('/demo', '/demo/')).toBe('/')
    expect(stripBase('/notes', '/')).toBe('/notes')
  })
  it('never put more than the place in the title', () => {
    expect(pageTitle('Bookmarks')).toBe('Bookmarks · NoteFlare')
    expect(pageTitle(null)).toBe('NoteFlare')
  })
  it('drop launch parameters and keep the app’s own', () => {
    expect(withoutLaunchParams('?bookmark=https%3A%2F%2Fx.y&title=T&popup=1&c=abc')).toBe('?c=abc')
    expect(withoutLaunchParams('?new')).toBe('')
    expect(withoutLaunchParams('?q=milk')).toBe('?q=milk')
  })
})

describe('other ways to write the same address (NAV-01)', () => {
  it('reads /notes/<id>, /protected/notes, ?media=files and Settings aliases', () => {
    expect(parseRoute('/notes/0f8e7d6c-5b4a-4321-9876-abcdef012345')).toEqual({ notebook: null, place: 'notes', note: '0f8e7d6c-5b4a-4321-9876-abcdef012345' })
    expect(parseRoute('/nb/fam1/bookmarks/1234567890abcdef1234')).toEqual({ notebook: 'fam1', place: 'bookmarks', note: '1234567890abcdef1234' })
    expect(parseRoute('/protected/notes')).toEqual({ notebook: 'protected', place: 'notes' })
    expect(parseRoute('/media', '?media=files')).toEqual({ notebook: null, place: 'media', files: true })
    expect(parseRoute('/settings/appearance')?.settings).toBe('general')
    expect(parseRoute('/settings/sharing')?.settings).toBe('data')
    expect(parseRoute('/settings/about')?.settings).toBe('advanced')
    expect(parseRoute('/settings/nonsense')).toBeNull()
    expect(parseRoute('/notes/abc/def')).toBeNull()
  })
  it('writes them the one canonical way, which reads back the same', () => {
    for (const [p, q] of [['/notes/0f8e7d6c-5b4a-4321-9876-abcdef012345', ''], ['/protected/notes', ''], ['/media', '?media=files']] as const) {
      const r = parseRoute(p, q)!
      const written = routePath(r)
      const [path, qs = ''] = written.split('?')
      expect(parseRoute(path, qs ? `?${qs}` : '')).toEqual(r)
    }
  })
})

describe('note addresses', () => {
  it('round-trip through routePath and parseRoute in every notebook', () => {
    for (const notebook of [null, NB, 'protected']) {
      const route: Route = { notebook, place: 'notes', note: NOTE }
      expect(parseRoute(routePath(route))).toEqual(route)
    }
  })
})
