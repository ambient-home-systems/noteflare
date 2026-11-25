import { describe, expect, it } from 'vitest'
import { decryptBlob, decryptNote, encryptNote } from '../src/lib/crypto'
import { copyBookmarkFiles, hasBookmarkFiles } from '../src/lib/bookmarkSave'
import { bookmarksHtml, exportableBookmarks } from '../src/lib/bookmarkExport'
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

describe('moving a bookmark to another notebook', () => {
  it('copies its icon, preview and saved copy under the other key, leaving off one that can’t be read', async () => {
    const mine = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const theirs = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const stored = new Map<string, { data: Uint8Array; space?: string }>()
    const files: Record<string, { bytes: Uint8Array<ArrayBuffer>; type: string }> = {
      icon: { bytes: new Uint8Array([1, 2, 3]), type: 'image/png' },
      copy: { bytes: new TextEncoder().encode('<p>page</p>'), type: 'text/html' },
    }
    const deps = {
      load: async (_k: CryptoKey, id: string) => {
        if (!files[id]) throw new Error('gone')
        return files[id]
      },
      putBlob: async (id: string, data: Uint8Array, opts?: { space?: string }) => void stored.set(id, { data, space: opts?.space }),
    }
    const space = { id: 'family', key: theirs }
    const out = await copyBookmarkFiles(mine, { url: 'https://example.com', favicon: 'icon', image: 'missing', copy: 'copy', unread: true }, space, deps as never)
    expect(out.url).toBe('https://example.com')
    expect(out.unread).toBe(true)
    expect(out.image).toBeUndefined()
    expect(out.favicon).not.toBe('icon')
    expect(out.copy).not.toBe('copy')
    expect([...stored.values()].every((s) => s.space === 'family')).toBe(true)
    // Each copy opens with the notebook's key, not yours.
    const copy = stored.get(out.copy as string)!.data
    expect(new TextDecoder().decode((await decryptBlob(theirs, out.copy as string, copy)).bytes)).toBe('<p>page</p>')
    await expect(decryptBlob(mine, out.copy as string, copy)).rejects.toThrow()
    expect(hasBookmarkFiles({ url: 'x' })).toBe(false)
    expect(hasBookmarkFiles(out)).toBe(true)

    // A copy that can't be stored stops the move.
    await expect(copyBookmarkFiles(mine, { url: 'x', favicon: 'icon' }, space, { ...deps, putBlob: async () => Promise.reject(new Error('offline')) } as never)).rejects.toThrow('offline')
  })
})

describe('bookmarks as a browser bookmarks file', () => {
  it('puts categories in folders, with tags, dates, read-later and notes, escaped', () => {
    const work = newCategory('Work & "stuff"')
    const clients = { ...newCategory('Clients'), parentId: work.id }
    const at = Date.UTC(2026, 0, 2, 3, 4, 5)
    const a = { ...newBookmark({ url: 'https://example.com/a?x=1&y=2', title: 'A <b>bold</b> page', labels: ['news', 'ai'], unread: true, description: 'About A' }), createdAt: at, updatedAt: at, category: clients.id, body: 'My notes' }
    const b = { ...newBookmark({ url: 'https://other.org', title: '' }), createdAt: at + 1000, updatedAt: at + 1000 }
    const gone = { ...newBookmark({ url: 'https://trash.example' }), trashedAt: 1 }
    const note = { ...emptyNote(), title: 'Not a bookmark' }
    const html = bookmarksHtml([a, b, gone, note, work, clients], buildCategories([work, clients]), at)
    expect(html.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>')).toBe(true)
    expect(html).toContain('<H3 ADD_DATE="' + Math.floor(work.createdAt / 1000) + '" LAST_MODIFIED="' + Math.floor(at / 1000) + '">Work &amp; &quot;stuff&quot;</H3>')
    expect(html).toContain('<H3 ADD_DATE="' + Math.floor(clients.createdAt / 1000) + '">Clients</H3>')
    expect(html).toContain(`<A HREF="https://example.com/a?x=1&amp;y=2" ADD_DATE="${Math.floor(at / 1000)}" LAST_MODIFIED="${Math.floor(at / 1000)}" TAGS="news,ai" TOREAD="1">A &lt;b&gt;bold&lt;/b&gt; page</A>`)
    expect(html).toContain('<DD>About A\n\nMy notes')
    // Clients sits inside Work; the uncategorized one at the top; no trash, no notes.
    expect(html.indexOf('Clients')).toBeGreaterThan(html.indexOf('Work'))
    expect(html).toContain('<DT><A HREF="https://other.org"')
    expect(html).toContain('>https://other.org</A>')
    expect(html).not.toContain('trash.example')
    expect(html).not.toContain('Not a bookmark')
    expect(exportableBookmarks([a, b, gone, note])).toBe(2)
    // Every folder and list is closed.
    expect(html.match(/<DL><p>/g)!.length).toBe(html.match(/<\/DL><p>/g)!.length)
  })
})

describe('bookmarks in your own order', () => {
  it('lists by position, newest first until one is moved, and a moved one stays where it was put', async () => {
    const { reorderPosition } = await import('../src/lib/reorder')
    const at = (n: number, title: string) => ({ ...newBookmark({ url: `https://example.com/${title}`, title }), position: n, createdAt: n })
    const items = [at(1000, 'old'), at(3000, 'new'), at(2000, 'mid')]
    const order = () => filterBookmarks(items, { filter: 'all' }).map((b) => b.title)
    expect(order()).toEqual(['new', 'mid', 'old'])
    // Drag "old" onto "new": it takes the top place, and the rest keep theirs.
    const shown = filterBookmarks(items, { filter: 'all' })
    items[0].position = reorderPosition(shown, items[0].id, items[1].id)!
    expect(order()).toEqual(['old', 'new', 'mid'])
    // Equal positions fall back to newest first.
    const tie = [at(5000, 'a'), { ...at(5000, 'b'), createdAt: 6000 }]
    expect(filterBookmarks(tie, { filter: 'all' }).map((b) => b.title)).toEqual(['b', 'a'])
  })
})

describe('Read later on a new bookmark', () => {
  it('is off for the first one, then follows the last choice on this device', async () => {
    const { readLaterDefault, rememberReadLater } = await import('../src/lib/bookmarks')
    const data = new Map<string, string>()
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
    expect(readLaterDefault(store)).toBe(false)
    rememberReadLater(true, store)
    expect(readLaterDefault(store)).toBe(true)
    rememberReadLater(false, store)
    expect(readLaterDefault(store)).toBe(false)
  })
})
