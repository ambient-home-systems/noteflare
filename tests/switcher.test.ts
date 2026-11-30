import { describe, expect, it } from 'vitest'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { buildCategories } from '../src/lib/categories'
import {
  MAX_RECENT,
  parseRecent,
  rankFolders,
  rankItems,
  rankLabels,
  latestHits,
  recentHits,
  switcherCommands,
  switcherLine,
  switcherResults,
  withRecent,
  type SwitcherBook,
  type SwitcherHit,
} from '../src/lib/switcher'

const NB = '7d4e2f10-3c5b-4a6d-8e9f-0a1b2c3d4e5f'

let clock = 1_000_000
const note = (fields: Partial<Note>): Note => ({ ...emptyNote(), version: 1, updatedAt: ++clock, ...fields })
const book = (id: string | null, name: string, items: Note[]): SwitcherBook => ({ id, name, items, cats: buildCategories(items) })
const name = (n: Note) => n.title
const titles = (hits: SwitcherHit[]) => hits.map((h) => (h.kind === 'item' ? h.item.title : h.kind))

describe('rankItems', () => {
  it('puts titles that start with the words first, then titles that hold them, then text, each newest first', () => {
    const inText = note({ title: 'Groceries', body: 'buy onion and ginger' })
    const holds = note({ title: 'Soup with onion' })
    const starts = note({ title: 'Onion tart' })
    const startsNewer = note({ title: 'Onion soup' })
    const other = note({ title: 'Other' })
    const hits = rankItems('onion', [book(null, 'Mine', [inText, holds, starts, startsNewer, other])], name)
    expect(titles(hits)).toEqual(['Onion soup', 'Onion tart', 'Soup with onion', 'Groceries'])
    expect(hits.map((h) => h.kind === 'item' && h.byText)).toEqual([false, false, false, true])
  })

  it('forgives case and accents, and needs every word', () => {
    const pho = note({ title: 'Phở Bò' })
    const half = note({ title: 'Phở gà' })
    expect(titles(rankItems('pho bo', [book(null, 'Mine', [pho, half])], name))).toEqual(['Phở Bò'])
  })

  it('lists the open notebook first, then the others', () => {
    const mine = note({ title: 'Plan for mine' })
    const theirs = note({ title: 'Plan shared' })
    const hits = rankItems('plan', [book(NB, 'Family', [theirs]), book(null, 'Mine', [mine])], name)
    expect(titles(hits)).toEqual(['Plan shared', 'Plan for mine'])
    expect(hits.map((h) => h.kind === 'item' && h.book.id)).toEqual([NB, null])
  })

  it('finds bookmarks and archived notes, never the trash or folders', () => {
    const bm = note({ title: 'Recipe site', kind: 'bookmark', bookmark: { url: 'https://example.com' } })
    const archived = note({ title: 'Recipe old', archived: true })
    const trashed = note({ title: 'Recipe gone', trashedAt: 1 })
    const folder = note({ title: 'Recipes', kind: 'category' })
    expect(titles(rankItems('recipe', [book(null, 'Mine', [bm, archived, trashed, folder])], name)).sort()).toEqual(['Recipe old', 'Recipe site'])
  })

  it('stops at the limit', () => {
    const many = Array.from({ length: 80 }, (_, i) => note({ title: `Note ${i}` }))
    expect(rankItems('note', [book(null, 'Mine', many)], name)).toHaveLength(50)
    expect(rankItems('', [book(null, 'Mine', many)], name)).toEqual([])
  })

  it('names the folder each hit is in', () => {
    const folder = note({ title: 'Work', kind: 'category' })
    const n = note({ title: 'Standup', category: folder.id })
    const [hit] = rankItems('standup', [book(null, 'Mine', [folder, n])], name)
    expect(hit.kind === 'item' && hit.folder).toBe('Work')
  })
})

describe('switcherLine', () => {
  it('shows the line that holds a word searched for, as plain text', () => {
    const n = note({ title: 'Trip', body: '# Trip\n- [ ] pack **boots**\n- book the ferry' })
    expect(switcherLine(n, 'Trip', ['ferry'])).toBe('book the ferry')
    expect(switcherLine(n, 'Trip')).toBe('pack boots')
  })
})

describe('folders and labels', () => {
  it('finds folders by name with their parent, the open notebook first', () => {
    const work = note({ title: 'Work', kind: 'category' })
    const clients = note({ title: 'Clients', kind: 'category', parentId: work.id })
    const theirs = note({ title: 'Client visits', kind: 'category' })
    const hits = rankFolders('client', [book(null, 'Mine', [work, clients]), book(NB, 'Family', [theirs])])
    expect(hits.map((h) => h.kind === 'folder' && [h.title, h.parent, h.book.id])).toEqual([
      ['Clients', 'Work', null],
      ['Client visits', '', NB],
    ])
  })

  it('finds labels in use, not on notes in the trash', () => {
    const a = note({ labels: ['travel', 'family'] })
    const gone = note({ labels: ['travelogue'], trashedAt: 1 })
    expect(rankLabels('trav', [book(null, 'Mine', [a, gone])]).map((h) => h.kind === 'label' && h.label)).toEqual(['travel'])
  })
})

describe('switcherCommands', () => {
  it('offers a viewer nothing that makes notes', () => {
    expect(switcherCommands(true)).toContain('newNote')
    expect(switcherCommands(false)).not.toContain('newNote')
    expect(switcherCommands(false)).not.toContain('newChecklist')
    expect(switcherCommands(false)).not.toContain('newBookmark')
    expect(switcherCommands(false)).not.toContain('templates')
    expect(switcherCommands(false)).toEqual(['sync', 'lock', 'theme', 'shortcuts'])
  })
})

describe('switcherResults', () => {
  const places = [
    { id: 'notes', name: 'Notes' },
    { id: 'trash', name: 'Trash' },
    { id: 'settings:general', name: 'Settings › General' },
  ]
  const commands = [
    { id: 'newNote' as const, name: 'New note' },
    { id: 'lock' as const, name: 'Lock now' },
  ]
  const notebooks = [
    { id: null, name: 'My notes' },
    { id: 'protected', name: 'Protected' },
    { id: NB, name: 'Family notes' },
  ]

  it('lists notes, then folders, labels, notebooks, places and commands', () => {
    const folder = note({ title: 'Notes from talks', kind: 'category' })
    const n = note({ title: 'Notes on React', labels: ['notes'] })
    const out = switcherResults({ query: 'notes', books: [book(null, 'Mine', [folder, n])], recent: [], notebooks, places, commands, name })
    expect(out.map((s) => s.section)).toEqual(['items', 'folders', 'labels', 'notebooks', 'places'])
    expect(out.find((s) => s.section === 'notebooks')!.hits.map((h) => h.kind === 'notebook' && h.id)).toEqual([null, NB])
  })

  it('finds places and commands by name', () => {
    const out = switcherResults({ query: 'lock', books: [book(null, 'Mine', [])], recent: [], notebooks, places, commands, name })
    expect(out).toEqual([{ section: 'commands', hits: [{ kind: 'command', id: 'lock', name: 'Lock now' }] }])
    const settings = switcherResults({ query: 'general', books: [book(null, 'Mine', [])], recent: [], notebooks, places, commands, name })
    expect(settings[0].hits[0]).toMatchObject({ kind: 'place', id: 'settings:general' })
  })

  it('never looks in Protected from outside: its notes are only in the books given', () => {
    const secret = note({ title: 'Bank codes' })
    const mine = note({ title: 'Bank holiday' })
    // Outside Protected the notebook passes your own notes and shared notebooks, never Protected's.
    const outside = switcherResults({ query: 'bank', books: [book(null, 'Mine', [mine])], recent: [], notebooks, places, commands, name })
    expect(titles(outside[0].hits)).toEqual(['Bank holiday'])
    // Inside, Protected alone.
    const inside = switcherResults({ query: 'bank', books: [book('protected', 'Protected', [secret])], recent: [], notebooks, places, commands, name })
    expect(titles(inside[0].hits)).toEqual(['Bank codes'])
  })

  it('shows the notes opened last when empty', () => {
    const a = note({ title: 'A' })
    const b = note({ title: 'B' })
    const out = switcherResults({ query: '  ', books: [book(null, 'Mine', [a, b])], recent: [{ notebook: null, id: a.id }], notebooks, places, commands, name })
    expect(out.map((s) => s.section)).toEqual(['recent'])
    expect(titles(out[0].hits)).toEqual(['A'])
    // None opened here yet: the newest edits, under a heading that says so.
    const fresh = switcherResults({ query: '', books: [book(null, 'Mine', [a, b])], recent: [], notebooks, places, commands, name })
    expect(fresh.map((s) => s.section)).toEqual(['edited'])
    expect(titles(fresh[0].hits)).toEqual(['B', 'A'])
  })
})

describe('recent notes', () => {
  it('keeps the newest first, once each, up to the limit', () => {
    let list = withRecent([], { notebook: null, id: 'a' })
    list = withRecent(list, { notebook: NB, id: 'b' })
    list = withRecent(list, { notebook: null, id: 'a' })
    expect(list).toEqual([
      { notebook: null, id: 'a' },
      { notebook: NB, id: 'b' },
    ])
    for (let i = 0; i < 30; i++) list = withRecent(list, { notebook: null, id: `n${i}` })
    expect(list).toHaveLength(MAX_RECENT)
  })

  it('reads only well-formed ids, and never Protected', () => {
    expect(parseRecent('not json')).toEqual([])
    expect(parseRecent('{"a":1}')).toEqual([])
    expect(
      parseRecent(
        JSON.stringify([{ notebook: null, id: 'a' }, { notebook: 'protected', id: 'b' }, { notebook: NB, id: 'c' }, { notebook: null, id: '<script>' }, { id: 'd' }, null]),
      ),
    ).toEqual([
      { notebook: null, id: 'a' },
      { notebook: NB, id: 'c' },
    ])
  })

  it('leaves out notes deleted or in the trash, and lists the newest edits apart', () => {
    const a = note({ title: 'A' })
    const gone = note({ title: 'Gone', trashedAt: 1 })
    const b = note({ title: 'B' })
    const mine = book(null, 'Mine', [a, gone, b])
    const refs = [
      { notebook: null, id: gone.id },
      { notebook: null, id: 'missing' },
      { notebook: NB, id: a.id }, // a notebook not given (left, or Protected from outside)
      { notebook: null, id: a.id },
    ]
    expect(titles(recentHits(refs, [mine], name))).toEqual(['A'])
    expect(recentHits([], [mine], name)).toEqual([])
    expect(titles(latestHits([mine], name))).toEqual(['B', 'A'])
  })
})
