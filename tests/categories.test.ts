import { describe, expect, it } from 'vitest'
import { decryptNote, encryptNote } from '../src/lib/crypto'
import { mergeNotes, type MergeSide } from '../packages/client/src/merge'
import {
  buildCategories,
  categoryCounts,
  categoryPath,
  categoryPlace,
  deleteCategoryChanges,
  moveCategory,
  newCategory,
  planCategoryImport,
  reorderCategories,
  scopeFilter,
  validScope,
} from '../src/lib/categories'
import { markdownEntries } from '../src/lib/exportNotes'
import { emptyNote, toPayload, type Note } from '../src/lib/noteModel'
import type { ParsedNote } from '../src/lib/importMarkdown'

const note = (title: string, extra: Partial<Note> = {}): Note => ({ ...emptyNote(), title, ...extra })

describe('category fields in the encrypted payload', () => {
  it('round-trip as known fields, not as unknown extras', async () => {
    const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const c = newCategory('Work', { color: 'sky', icon: 'briefcase', parentId: 'p-1' })
    const { ciphertext, iv } = await encryptNote(dek, c.id, toPayload(c))
    const back = await decryptNote(dek, c.id, ciphertext, iv)
    expect(back).toMatchObject({ kind: 'category', title: 'Work', color: 'sky', icon: 'briefcase', parentId: 'p-1' })
    expect(back.extra).toBeUndefined()

    const n = note('Plan', { category: c.id })
    const enc = await encryptNote(dek, n.id, toPayload(n))
    expect((await decryptNote(dek, n.id, enc.ciphertext, enc.iv)).category).toBe(c.id)
  })

  it('drops values that are not short strings', async () => {
    const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const id = crypto.randomUUID()
    const bad = { title: 't', body: '', color: 'default', labels: [], kind: 5, category: 'x'.repeat(200), icon: '' } as never
    const { ciphertext, iv } = await encryptNote(dek, id, bad)
    const back = await decryptNote(dek, id, ciphertext, iv)
    expect(back.kind).toBeUndefined()
    expect(back.category).toBeUndefined()
    expect(back.icon).toBeUndefined()
  })
})

describe('merging a category change', () => {
  const side = (n: Partial<MergeSide>): MergeSide => ({
    title: 't', body: 'b', color: 'default', labels: [], pinned: false, archived: false, trashedAt: null, position: 1, ...n,
  })
  it('keeps the category moved on this device, and a text edit from the other', () => {
    const merged = mergeNotes(side({ category: 'a' }), side({ category: 'b' }), side({ category: 'a', body: 'b\nmore' }))
    expect(merged).toMatchObject({ category: 'b', body: 'b\nmore' })
  })
  it('takes the other device’s move when this one did not move it', () => {
    expect(mergeNotes(side({ category: 'a' }), side({ category: 'a' }), side({}))?.category).toBeUndefined()
  })
})

describe('the category tree', () => {
  const work = newCategory('Work')
  const home = newCategory('home')
  const clients = newCategory('Clients', { parentId: work.id })
  const archive = newCategory('Archive', { parentId: work.id })
  const orphan = newCategory('Orphan', { parentId: 'gone' })
  const deep = newCategory('Deep', { parentId: clients.id })
  const trashed = { ...newCategory('Old'), trashedAt: 5 }
  const items = [note('a note'), work, home, clients, archive, orphan, deep, trashed]
  const cats = buildCategories(items)

  it('sorts by name, nests one level and leaves out the trash and notes', () => {
    expect(cats.tree.map((n) => n.category.title)).toEqual(['Deep', 'home', 'Orphan', 'Work'])
    expect(cats.tree.find((n) => n.category.id === work.id)!.children.map((c) => c.title)).toEqual(['Archive', 'Clients'])
    expect(cats.byId.has(trashed.id)).toBe(false)
    expect(categoryPath(clients.id, cats)).toEqual(['Work', 'Clients'])
    expect(categoryPath(deep.id, cats)).toEqual(['Deep'])
    expect(categoryPath('missing', cats)).toEqual([])
  })

  it('filters by scope: a category takes in its subcategories; uncategorized takes in dangling ids', () => {
    const inWork = note('w', { category: work.id })
    const inClients = note('c', { category: clients.id })
    const loose = note('l')
    const dangling = note('d', { category: 'deleted-elsewhere' })
    const all = [inWork, inClients, loose, dangling]
    const pick = (f: (n: Note) => boolean) => all.filter(f).map((n) => n.title)
    expect(pick(scopeFilter({ kind: 'all' }, cats))).toEqual(['w', 'c', 'l', 'd'])
    expect(pick(scopeFilter({ kind: 'category', id: work.id }, cats))).toEqual(['w', 'c'])
    expect(pick(scopeFilter({ kind: 'category', id: clients.id }, cats))).toEqual(['c'])
    expect(pick(scopeFilter({ kind: 'none' }, cats))).toEqual(['l', 'd'])
    expect(validScope({ kind: 'category', id: trashed.id }, cats)).toEqual({ kind: 'all' })

    const counts = categoryCounts([...all, note('archived', { category: work.id, archived: true })], cats)
    expect(counts.byId.get(work.id)).toBe(2)
    expect(counts.byId.get(clients.id)).toBe(1)
    expect(counts.none).toBe(2)
  })

  it('deleting a category moves its notes to the parent and its subcategories to the top', () => {
    const inClients = note('c', { category: clients.id })
    const inWork = note('w', { category: work.id })
    expect(deleteCategoryChanges(clients.id, [...items, inClients, inWork], cats)).toEqual({
      notes: [{ id: inClients.id, category: work.id }],
      subcategories: [deep.id],
    })
    expect(deleteCategoryChanges(work.id, [...items, inClients, inWork], cats)).toEqual({
      notes: [{ id: inWork.id, category: undefined }],
      subcategories: [clients.id, archive.id],
    })
  })
})

describe('restoring categories from a backup', () => {
  const parsed = (title: string, sourcePath: string, extra: Partial<ParsedNote> = {}): ParsedNote => ({
    title, body: '', color: 'default', labels: [], pinned: false, archived: false, modifiedAt: 1, sourcePath, ...extra,
  })

  it('matches categories by name, creates the missing ones, and maps old ids to new', () => {
    const work = newCategory('Work')
    const existing = buildCategories([work])
    const { create, ids } = planCategoryImport(
      [
        parsed('work', 'old-work', { kind: 'category' }),
        parsed('Clients', 'old-clients', { kind: 'category', parentId: 'old-work' }),
        parsed('Home', 'old-home', { kind: 'category', color: 'sage', icon: 'house' }),
        parsed('a note', 'n1', { category: 'old-work' }),
      ],
      existing,
    )
    expect(ids.get('old-work')).toBe(work.id)
    expect(create.map((c) => [c.title, c.parentId ?? null, c.color, c.icon ?? null])).toEqual([
      ['Home', null, 'sage', 'house'],
      ['Clients', work.id, 'default', null],
    ])
    expect(ids.get('old-clients')).toBe(create[1].id)
    expect(ids.get('old-home')).toBe(create[0].id)
    expect(ids.has('n1')).toBe(false)
  })

  it('restoring the same backup twice creates nothing the second time', () => {
    const backup = [parsed('Work', 'w', { kind: 'category' }), parsed('Q4', 'q', { kind: 'category', parentId: 'w' })]
    const first = planCategoryImport(backup, buildCategories([]))
    expect(first.create).toHaveLength(2)
    const second = planCategoryImport(backup, buildCategories(first.create))
    expect(second.create).toHaveLength(0)
    expect(second.ids.get('q')).toBe(first.ids.get('q'))
  })
})

describe('exporting with categories', () => {
  it('puts a note in its category’s folder, and falls back to a nested label', () => {
    const work = newCategory('Work')
    const clients = newCategory('Clients/Big', { parentId: work.id })
    const cats = buildCategories([work, clients])
    const notes = [note('Plan', { category: clients.id }), note('Tagged', { labels: ['q4/ideas'] }), note('Loose')]
    const names = markdownEntries(notes, 'NoteFlare', undefined, (n) => categoryPath(n.category, cats)).map((e) => e.name)
    // A slash inside a name can't make an extra folder.
    expect(names).toEqual(['NoteFlare/Work/Clients-Big/Plan.md', 'NoteFlare/q4/ideas/Tagged.md', 'NoteFlare/Loose.md'])
  })
})

describe('putting categories in order by hand', () => {
  const names = (cats: ReturnType<typeof buildCategories>) => cats.tree.map((n) => n.category.title)
  const apply = (items: Note[], changes: { id: string; order: number }[]) =>
    items.map((c) => {
      const ch = changes.find((x) => x.id === c.id)
      return ch ? { ...c, order: ch.order } : c
    })

  it('stays by name until the first move, which numbers the whole level', () => {
    const [a, b, c] = ['Alpha', 'Beta', 'Gamma'].map((n) => newCategory(n))
    let items: Note[] = [c, a, b]
    expect(names(buildCategories(items))).toEqual(['Alpha', 'Beta', 'Gamma'])
    // Gamma onto Alpha: Gamma first.
    const changes = reorderCategories(buildCategories(items), c.id, a.id)
    expect(changes.map((x) => x.order).sort()).toEqual([0, 1, 2])
    items = apply(items, changes)
    expect(names(buildCategories(items))).toEqual(['Gamma', 'Alpha', 'Beta'])
    // Down one, and nothing past the end.
    items = apply(items, moveCategory(buildCategories(items), c.id, 1))
    expect(names(buildCategories(items))).toEqual(['Alpha', 'Gamma', 'Beta'])
    expect(moveCategory(buildCategories(items), b.id, 1)).toEqual([])
    expect(categoryPlace(buildCategories(items), a.id)).toEqual({ first: true, last: false })
    // Only what changes is saved.
    expect(reorderCategories(buildCategories(items), b.id, c.id).map((x) => x.id).sort()).toEqual([b.id, c.id].sort())
    // A new one goes after the ordered ones.
    const d = newCategory('Aardvark')
    expect(names(buildCategories([...items, d]))).toEqual(['Alpha', 'Gamma', 'Beta', 'Aardvark'])
  })

  it('moves subcategories among their siblings only', () => {
    const work = newCategory('Work')
    const x = newCategory('X', { parentId: work.id })
    const y = newCategory('Y', { parentId: work.id })
    const home = newCategory('Home')
    const cats = buildCategories([work, x, y, home])
    expect(reorderCategories(cats, x.id, home.id)).toEqual([])
    const changes = reorderCategories(cats, y.id, x.id)
    expect(buildCategories(apply([work, x, y, home], changes)).tree.find((n) => n.category.id === work.id)!.children.map((c) => c.title)).toEqual(['Y', 'X'])
  })

  it('is encrypted with the category, survives a restore, and merges like the other small fields', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const c = { ...newCategory('Work'), order: 3 }
    const { ciphertext, iv } = await encryptNote(key, c.id, toPayload(c))
    const back = await decryptNote(key, c.id, ciphertext, iv)
    expect(back.order).toBe(3)
    expect(back.extra).toBeUndefined()
    const { create } = planCategoryImport([{ ...back, pinned: false, archived: false, modifiedAt: 1, sourcePath: c.id }], buildCategories([]))
    expect(create[0].order).toBe(3)
    const side = (order?: number) => ({ ...toPayload({ ...c, order }), pinned: false, archived: false, trashedAt: null, position: 0 })
    expect(mergeNotes(side(3), side(1), side(3))?.order).toBe(1)
    expect(mergeNotes(side(3), side(3), side(5))?.order).toBe(5)
  })
})
