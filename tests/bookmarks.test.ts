import { describe, expect, it } from 'vitest'
import { decryptNote, encryptNote } from '../src/lib/crypto'
import { mergeNotes, type MergeSide } from '../packages/client/src/merge'
import { bookmarkletCode, bookmarkMatches, filterBookmarks, findDuplicate, hostOf, newBookmark, normalizeUrl, urlKey, waybackUrl } from '../src/lib/bookmarks'
import { buildCategories, categoryCounts, newCategory } from '../src/lib/categories'
import { itemBlobIds } from '../src/lib/attachments'
import { emptyNote, toPayload } from '../src/lib/noteModel'
import { parseLaunchURL } from '../src/lib/launch'

describe('bookmark links', () => {
  it('normalizes what was typed or shared', () => {
    expect(normalizeUrl('example.com/a')).toBe('https://example.com/a')
    expect(normalizeUrl('  HTTP://Example.COM/Path?q=1  ')).toBe('http://example.com/Path?q=1')
    expect(normalizeUrl('http://nas:5000/dashboard')).toBe('http://nas:5000/dashboard')
    expect(normalizeUrl('groceries')).toBeNull() // a word, not a site
    expect(normalizeUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeUrl('ftp://example.com/file')).toBeNull()
    expect(normalizeUrl('https://user:secret@example.com/')).toBeNull()
    expect(normalizeUrl('')).toBeNull()
    expect(normalizeUrl(`https://example.com/${'a'.repeat(5000)}`)).toBeNull()
  })

  it('treats the same page as one, whatever the scheme, www, slash, fragment or tracking', () => {
    const same = [
      'https://example.com/article',
      'http://www.example.com/article/',
      'https://EXAMPLE.com/article#comments',
      'https://example.com/article?utm_source=x&utm_medium=y&fbclid=1',
    ]
    expect(new Set(same.map(urlKey)).size).toBe(1)
    expect(urlKey('https://example.com/a?b=2&a=1')).toBe(urlKey('https://example.com/a?a=1&b=2'))
    expect(urlKey('https://example.com/Article')).not.toBe(urlKey('https://example.com/article'))
    expect(urlKey('https://example.com/a?id=1')).not.toBe(urlKey('https://example.com/a?id=2'))
    expect(hostOf('https://www.example.com/x')).toBe('example.com')
  })

  it('finds a saved duplicate, but not in the trash or the bookmark itself', () => {
    const saved = newBookmark({ url: 'https://example.com/a' })
    const trashed = { ...newBookmark({ url: 'https://other.com/' }), trashedAt: 5 }
    const note = { ...emptyNote(), body: 'https://other.com/' }
    expect(findDuplicate('http://www.example.com/a/', [saved, trashed, note])?.id).toBe(saved.id)
    expect(findDuplicate('https://example.com/a', [saved], saved.id)).toBeUndefined()
    expect(findDuplicate('https://other.com', [saved, trashed, note])).toBeUndefined()
  })
})

describe('bookmark items', () => {
  it('round-trip encrypted, keeping fields a newer version added and dropping bad ones', async () => {
    const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const b = newBookmark({ url: 'https://example.com/', title: 'Example', description: 'A site', unread: true, siteName: 'Example', favicon: 'f-1', labels: ['ref'] })
    const payload = { ...toPayload(b), bookmark: { ...b.bookmark!, preview: 'p-1' } }
    const enc = await encryptNote(dek, b.id, payload)
    const back = await decryptNote(dek, b.id, enc.ciphertext, enc.iv)
    expect(back).toMatchObject({ kind: 'bookmark', title: 'Example', labels: ['ref'] })
    expect(back.bookmark).toEqual({ url: 'https://example.com/', description: 'A site', unread: true, siteName: 'Example', favicon: 'f-1', preview: 'p-1' })
    expect(back.extra).toBeUndefined()

    const bad = await encryptNote(dek, b.id, { ...toPayload(b), bookmark: { url: '' } } as never)
    expect((await decryptNote(dek, b.id, bad.ciphertext, bad.iv)).bookmark).toBeUndefined()
  })

  it('merge field by field: read on one device, retitled on the other', () => {
    const side = (n: Partial<MergeSide>): MergeSide => ({
      title: 'Example', body: '', color: 'default', labels: [], pinned: false, archived: false, trashedAt: null, position: 1, kind: 'bookmark',
      bookmark: { url: 'https://example.com/', unread: true }, ...n,
    })
    const merged = mergeNotes(side({}), side({ bookmark: { url: 'https://example.com/' } }), side({ title: 'Example site' }))
    expect(merged).toMatchObject({ title: 'Example site', bookmark: { url: 'https://example.com/' } })
    expect(merged?.bookmark?.unread).toBeUndefined()
  })

  it('search, filter and tag', () => {
    const a = newBookmark({ url: 'https://a.com/', title: 'Alpha', description: 'about cats', labels: ['pets'], unread: true })
    const b = newBookmark({ url: 'https://b.com/', title: 'Beta', body: 'my notes on dogs', labels: ['pets'] })
    const c = { ...newBookmark({ url: 'https://c.com/', title: 'Gamma' }), archived: true }
    const items = [a, b, c, { ...emptyNote(), title: 'a note about cats' }]
    expect(bookmarkMatches(a, 'CATS')).toBe(true)
    expect(bookmarkMatches(b, 'dogs')).toBe(true)
    expect(bookmarkMatches(b, 'b.com')).toBe(true)
    const titles = (f: Parameters<typeof filterBookmarks>[1]) => filterBookmarks(items, f).map((n) => n.title).sort()
    expect(titles({ filter: 'all' })).toEqual(['Alpha', 'Beta'])
    expect(titles({ filter: 'unread' })).toEqual(['Alpha'])
    expect(titles({ filter: 'archived' })).toEqual(['Gamma'])
    expect(titles({ filter: 'all', tag: 'pets', query: 'dogs' })).toEqual(['Beta'])
  })

  it('keep their icon alive, and count in their category', () => {
    const work = newCategory('Work')
    const b = newBookmark({ url: 'https://a.com/', favicon: 'icon-1', category: work.id, body: '![x](/api/blobs/00000000-0000-4000-8000-000000000001)' })
    expect(itemBlobIds(b)).toEqual(['00000000-0000-4000-8000-000000000001', 'icon-1'])
    expect(categoryCounts([b, { ...emptyNote(), category: work.id }], buildCategories([work])).byId.get(work.id)).toBe(2)
  })
})

describe('the bookmarklet', () => {
  it('opens the app, at its own path, with the page that is open', () => {
    const code = bookmarkletCode('https://notes.example/demo/')
    expect(code.startsWith('javascript:')).toBe(true)
    const opened: string[] = []
    const run = new Function('location', 'document', 'window', code.slice('javascript:'.length))
    run({ href: 'https://site.example/a?b=1&c=2#d' }, { title: 'A “page” & more' }, { open: (u: string) => opened.push(u) })
    expect(opened).toHaveLength(1)
    expect(opened[0].startsWith('https://notes.example/demo/?popup=1&')).toBe(true)
    expect(parseLaunchURL(opened[0])).toEqual({ kind: 'bookmark', url: 'https://site.example/a?b=1&c=2#d', title: 'A “page” & more', note: '', popup: true })
  })
})

describe('bookmark sites and files', () => {
  it('narrows the list to one site', () => {
    const items = [
      newBookmark({ url: 'https://www.example.com/a' }),
      newBookmark({ url: 'https://example.com/b' }),
      newBookmark({ url: 'https://other.org/c' }),
    ]
    expect(filterBookmarks(items, { filter: 'all', site: 'example.com' }).map((b) => b.bookmark!.url).sort()).toEqual(['https://example.com/b', 'https://www.example.com/a'])
    expect(filterBookmarks(items, { filter: 'all', site: 'nowhere.net' })).toEqual([])
    expect(waybackUrl('https://example.com/a?b=1')).toBe('https://web.archive.org/web/*/https://example.com/a?b=1')
  })

  it('keeps its icon, preview image and saved copy until it is deleted for good', () => {
    const b = newBookmark({ url: 'https://example.com', favicon: 'icon-id', image: 'image-id' })
    b.bookmark = { ...b.bookmark!, copy: 'copy-id', copiedAt: 1 }
    expect(b.bookmark.image).toBe('image-id')
    expect(itemBlobIds(b).sort()).toEqual(['copy-id', 'icon-id', 'image-id'])
  })
})
