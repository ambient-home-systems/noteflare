import { afterEach, describe, expect, it } from 'vitest'
import { byLastEdited, createdTime, editedTime, noteComparator, readSorts, sortNotes, SORTS, writeSort } from '../src/lib/sortNotes'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { firstScreenOrder } from '../src/lib/sync/engine'

let n = 0
const note = (fields: Partial<Note> = {}): Note => ({ ...emptyNote(), id: `id-${String(++n).padStart(4, '0')}`, ...fields })
const titles = (notes: Note[]) => notes.map((x) => x.title.trim() || x.body)

/** A small random generator, so a failure can be run again. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
}

describe('noteComparator', () => {
  const random = rng(42)
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(random() * xs.length)]
  // Few distinct values, so ties are common and the fallbacks are exercised.
  const pool = Array.from({ length: 60 }, () =>
    note({
      title: pick(['', 'Note 2', 'Note 10', 'note 2', 'Éclair', 'eclair', 'apple', 'Zebra', '  ']),
      body: pick(['', '- [ ] milk', '# Heading', 'plain', 'Plain']),
      pinned: random() < 0.2,
      position: pick([1, 2, 3]),
      createdAt: pick([10, 20, 30]),
      updatedAt: pick([10, 20, 30, 40]),
      ...(random() < 0.5 && { editedAt: pick([5, 15, 25]) }),
      ...(random() < 0.2 && { importedCreatedAt: pick([1, 2]) }),
      ...(random() < 0.2 && { importedUpdatedAt: pick([1, 2]) }),
    }),
  )

  for (const sort of SORTS) {
    it(`never contradicts itself (${sort})`, () => {
      const cmp = noteComparator(sort, 'en')
      for (const a of pool) {
        expect(cmp(a, a)).toBe(0)
        for (const b of pool) {
          // Antisymmetric, and only equal for the same note: the order is total.
          expect(Math.sign(cmp(a, b)) + Math.sign(cmp(b, a))).toBe(0)
          if (a !== b) expect(cmp(a, b)).not.toBe(0)
        }
      }
      // Transitive: sorting is stable whatever order the notes arrive in.
      const once = sortNotes(pool, sort, 'en').map((x) => x.id)
      const reversed = sortNotes([...pool].reverse(), sort, 'en').map((x) => x.id)
      expect(reversed).toEqual(once)
      const sorted = sortNotes(pool, sort, 'en')
      for (let i = 1; i < sorted.length; i++) expect(cmp(sorted[i - 1], sorted[i])).toBeLessThan(0)
    })
  }

  it('keeps pinned notes first in every sort', () => {
    const notes = [note({ title: 'A', position: 9 }), note({ title: 'Z', pinned: true, position: 1, createdAt: 1, updatedAt: 1 })]
    for (const sort of SORTS) expect(sortNotes(notes, sort, 'en')[0].title).toBe('Z')
  })

  it('Your order is position, highest first', () => {
    expect(titles(sortNotes([note({ title: 'a', position: 1 }), note({ title: 'b', position: 3 }), note({ title: 'c', position: 2 })], 'manual'))).toEqual(['b', 'c', 'a'])
  })

  it('Last edited uses editedAt, then an import’s date, then the server’s time', () => {
    const edited = note({ title: 'edited', editedAt: 50, updatedAt: 60 })
    // Pinned or moved later (updatedAt 100), but its text is older than `edited`'s.
    const moved = note({ title: 'moved', editedAt: 40, updatedAt: 100 })
    const old = note({ title: 'old', updatedAt: 45 })
    const imported = note({ title: 'imported', importedUpdatedAt: 5, updatedAt: 200 })
    expect(titles(sortNotes([imported, old, moved, edited], 'edited'))).toEqual(['edited', 'old', 'moved', 'imported'])
    expect(editedTime(imported)).toBe(5)
  })

  it('Date created uses an imported note’s original date', () => {
    const imported = note({ title: 'imported', createdAt: 100, importedCreatedAt: 1 })
    const fresh = note({ title: 'fresh', createdAt: 50 })
    expect(titles(sortNotes([imported, fresh], 'created'))).toEqual(['fresh', 'imported'])
    expect(createdTime(imported)).toBe(1)
  })

  it('Title is in the language’s order, numbers in order, untitled last by their first line', () => {
    const notes = [
      note({ title: 'Note 10' }),
      note({ title: '', body: '- [ ] buy milk' }),
      note({ title: 'note 2' }),
      note({ title: 'Éclair' }),
      note({ title: '   ', body: '# Apples' }),
      note({ title: 'apple' }),
    ]
    expect(titles(sortNotes(notes, 'title', 'en'))).toEqual(['apple', 'Éclair', 'note 2', 'Note 10', '# Apples', '- [ ] buy milk'])
  })

  it('Title sorts a bookmark without a title by its link', () => {
    const b = note({ kind: 'bookmark', title: '', bookmark: { url: 'https://b.example' } })
    const a = note({ kind: 'bookmark', title: 'An article', bookmark: { url: 'https://z.example' } })
    expect(sortNotes([b, a], 'title', 'en').map((x) => x.id)).toEqual([a.id, b.id])
  })

  it('the quick switcher’s order is last edited, pinned or not', () => {
    const pinned = note({ title: 'pinned', pinned: true, editedAt: 1 })
    const recent = note({ title: 'recent', editedAt: 9 })
    expect(titles([pinned, recent].sort(byLastEdited))).toEqual(['recent', 'pinned'])
  })
})

describe('firstScreenOrder', () => {
  const row = (r: Partial<Parameters<ReturnType<typeof firstScreenOrder>>[0]>) => ({ pinned: false, archived: false, trashedAt: null, position: 0, createdAt: 0, updatedAt: 0, ...r })
  it('puts what the first screen shows first, in the sort chosen for Notes', () => {
    const a = row({ position: 3, updatedAt: 1, createdAt: 9 })
    const b = row({ position: 2, updatedAt: 9, createdAt: 1 })
    const pinned = row({ pinned: true, position: 1 })
    const archived = row({ archived: true, position: 9, updatedAt: 99 })
    expect([archived, a, b, pinned].sort(firstScreenOrder())).toEqual([pinned, a, b, archived])
    expect([archived, a, b, pinned].sort(firstScreenOrder('edited'))).toEqual([pinned, b, a, archived])
    expect([archived, a, b, pinned].sort(firstScreenOrder('created'))).toEqual([pinned, a, b, archived])
    // Title can't be known before decrypting: by position, and the board waits for every note.
    expect([archived, a, b, pinned].sort(firstScreenOrder('title'))).toEqual([pinned, a, b, archived])
  })
})

describe('the sort kept on the device', () => {
  const saved = globalThis.localStorage
  afterEach(() => {
    globalThis.localStorage = saved
  })
  const memory = () => {
    const m = new Map<string, string>()
    globalThis.localStorage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    } as Storage
    return m
  }

  it('is kept per place, and Your order isn’t stored', () => {
    const m = memory()
    let c = writeSort({}, 'notes', 'title')
    c = writeSort(c, 'bookmarks', 'edited')
    expect(readSorts()).toEqual({ notes: 'title', bookmarks: 'edited' })
    c = writeSort(c, 'notes', 'manual')
    expect(readSorts()).toEqual({ bookmarks: 'edited' })
    writeSort(c, 'bookmarks', 'manual')
    expect(m.size).toBe(0)
  })

  it('ignores what it doesn’t understand', () => {
    const m = memory()
    m.set('noteflare:sort', JSON.stringify({ notes: 'random', archive: 'created', trash: 'title', bookmarks: 3 }))
    expect(readSorts()).toEqual({ archive: 'created' })
    m.set('noteflare:sort', '[')
    expect(readSorts()).toEqual({})
    m.set('noteflare:sort', '["title"]')
    expect(readSorts()).toEqual({})
  })
})
