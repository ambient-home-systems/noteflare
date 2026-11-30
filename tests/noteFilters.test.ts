import { describe, expect, it } from 'vitest'
import { filterCount, filterTest, hasAttachments, hasFilters, hasOpenTasks, readFilters, writeFilters, type NoteFilters } from '../src/lib/noteFilters'
import { parseRoute, routePath } from '../src/lib/router'
import { emptyNote, type Note } from '../src/lib/noteModel'

const note = (fields: Partial<Note>): Note => ({ ...emptyNote(), ...fields })
const FILE = '/api/files/0d2c6f4a-1111-4222-8333-444455556666'

describe('hasOpenTasks', () => {
  it('finds an unticked checkbox in any list, quoted or numbered', () => {
    expect(hasOpenTasks('- [ ] milk')).toBe(true)
    expect(hasOpenTasks('text\n  * [ ] nested')).toBe(true)
    expect(hasOpenTasks('> 1. [ ] quoted')).toBe(true)
    expect(hasOpenTasks('2) [ ] numbered')).toBe(true)
  })

  it('ignores ticked ones, brackets in text and code blocks', () => {
    expect(hasOpenTasks('- [x] done\n- [X] done too')).toBe(false)
    expect(hasOpenTasks('write [ ] in a sentence')).toBe(false)
    expect(hasOpenTasks('```\n- [ ] in code\n```')).toBe(false)
    expect(hasOpenTasks('~~~\n- [ ] in code\n```\n- [ ] still code\n~~~\n- [ ] after')).toBe(true)
  })
})

describe('hasAttachments', () => {
  it('finds images and files of the note’s own', () => {
    expect(hasAttachments(`![photo](/api/blobs/0d2c6f4a-1111-4222-8333-444455556666)`)).toBe(true)
    expect(hasAttachments(`[report.pdf](${FILE})`)).toBe(true)
    expect(hasAttachments('![web](https://example.com/a.png)')).toBe(false)
  })
})

describe('filterTest', () => {
  const notes = [
    note({ title: 'sage tasks', color: 'sage', body: '- [ ] milk' }),
    note({ title: 'sage done', color: 'sage', body: '- [x] milk', labels: ['home'] }),
    note({ title: 'plain file', body: `[a](${FILE})` }),
  ]
  const pass = (f: NoteFilters) => notes.filter(filterTest(f)).map((n) => n.title)

  it('lets everything through with no filters', () => {
    expect(pass({})).toHaveLength(3)
    expect(hasFilters({})).toBe(false)
  })

  it('combines filters: every one must hold', () => {
    expect(pass({ color: 'sage' })).toEqual(['sage tasks', 'sage done'])
    expect(pass({ color: 'sage', tasks: true })).toEqual(['sage tasks'])
    expect(pass({ unlabeled: true })).toEqual(['sage tasks', 'plain file'])
    expect(pass({ files: true })).toEqual(['plain file'])
    expect(pass({ color: 'default' })).toEqual(['plain file'])
    expect(pass({ files: true, tasks: true })).toEqual([])
    expect(filterCount({ color: 'sky', files: true, tasks: true, unlabeled: true })).toBe(4)
  })
})

describe('filters in the address', () => {
  const round = (f: NoteFilters) => {
    const p = new URLSearchParams()
    writeFilters(f, p)
    return readFilters(new URLSearchParams(p.toString()))
  }

  it('round-trip', () => {
    for (const f of [{}, { color: 'sage' }, { tasks: true }, { files: true, tasks: true }, { color: 'default', unlabeled: true, tasks: true, files: true }] as NoteFilters[])
      expect(round(f)).toEqual(f)
  })

  it('ignore what isn’t a filter', () => {
    expect(readFilters(new URLSearchParams('color=purple&has=everything&nolabel=yes'))).toEqual({})
  })

  it('go in the address with the folder, label and search, but not on Bookmarks or Media', () => {
    const r = parseRoute('/notes', '?c=abc-1&l=home&q=milk&color=sage&has=tasks,files&nolabel=1')
    expect(r).toEqual({ notebook: null, place: 'notes', category: 'abc-1', label: 'home', query: 'milk', filters: { color: 'sage', tasks: true, files: true, unlabeled: true } })
    const path = routePath(r!)
    const [p, q] = path.split('?')
    expect(parseRoute(p, `?${q}`)).toEqual(r)
    expect(path).toBe('/notes?c=abc-1&l=home&color=sage&has=tasks%2Cfiles&nolabel=1&q=milk')
    expect(parseRoute('/archive', '?has=tasks')).toEqual({ notebook: null, place: 'archive', filters: { tasks: true } })
    expect(parseRoute('/bookmarks', '?color=sage')).toEqual({ notebook: null, place: 'bookmarks' })
    expect(parseRoute('/media', '?has=files')).toEqual({ notebook: null, place: 'media' })
    expect(routePath({ notebook: null, place: 'bookmarks', filters: { color: 'sage' } })).toBe('/bookmarks')
  })
})
