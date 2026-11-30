import { describe, expect, it } from 'vitest'
import { emptyNote, type Note } from '../src/lib/noteModel'
import {
  backlinks,
  escapeLinkText,
  inCode,
  linkCandidates,
  maskCode,
  noteHref,
  noteLinkMarkdown,
  noteLinks,
  parseNoteHref,
  relinkMoved,
  rewriteNoteLinks,
} from '../src/lib/noteLinks'

const NB = '7d4e2f10-3c5b-4a6d-8e9f-0a1b2c3d4e5f'
const A = '11111111-2222-4333-8444-555555555555'
const B = '22222222-2222-4333-8444-555555555555'
const C = '33333333-2222-4333-8444-555555555555'

let clock = 1_000_000
const note = (fields: Partial<Note>): Note => ({ ...emptyNote(), version: 1, updatedAt: ++clock, ...fields })

describe('noteHref and parseNoteHref', () => {
  it('round-trips My notes, a shared notebook and Protected', () => {
    for (const ref of [{ notebook: null, id: A }, { notebook: NB, id: A }, { notebook: 'protected', id: A }]) {
      expect(parseNoteHref(noteHref(ref))).toEqual(ref)
    }
    expect(noteHref({ notebook: null, id: A })).toBe(`/notes/note/${A}`)
    expect(noteHref({ notebook: NB, id: A })).toBe(`/nb/${NB}/notes/note/${A}`)
    expect(noteHref({ notebook: 'protected', id: A })).toBe(`/nb/protected/notes/note/${A}`)
  })

  it('reads other ways of writing a note address as the same note', () => {
    expect(parseNoteHref(`/notes/${A}`)).toEqual({ notebook: null, id: A })
    expect(parseNoteHref(`/archive/note/${A}?q=x`)).toEqual({ notebook: null, id: A })
    expect(parseNoteHref(`/protected/notes/note/${A}`)).toEqual({ notebook: 'protected', id: A })
    expect(parseNoteHref(`/nb/${NB}/trash/note/${A}#top`)).toEqual({ notebook: NB, id: A })
  })

  it("reads an absolute address only when it is this deployment's", () => {
    const here = { origin: 'https://notes.example.com', base: '/' }
    expect(parseNoteHref(`https://notes.example.com/notes/note/${A}`, here)).toEqual({ notebook: null, id: A })
    expect(parseNoteHref(`https://notes.example.com/notes/note/${A}`)).toBeNull()
    expect(parseNoteHref(`https://elsewhere.example.com/notes/note/${A}`, here)).toBeNull()
    const demo = { origin: 'http://localhost:5173', base: '/demo/' }
    expect(parseNoteHref(`http://localhost:5173/demo/nb/${NB}/notes/note/${A}`, demo)).toEqual({ notebook: NB, id: A })
    expect(parseNoteHref(`http://localhost:5173/notes/note/${A}`, demo)).toBeNull()
  })

  it('is null for anything that is not a note', () => {
    expect(parseNoteHref(`/api/blobs/${A}`)).toBeNull()
    expect(parseNoteHref('/settings/general')).toBeNull()
    expect(parseNoteHref('/notes')).toBeNull()
    expect(parseNoteHref('../a.md')).toBeNull()
    expect(parseNoteHref('mailto:a@example.com')).toBeNull()
    expect(parseNoteHref(`//evil.example.com/notes/note/${A}`)).toBeNull()
    expect(parseNoteHref('')).toBeNull()
  })
})

describe('maskCode and inCode', () => {
  it('blanks code and keeps offsets', () => {
    const body = 'a `[x](/notes/note/1)` b\n```\n[y](z)\n```\nc'
    const masked = maskCode(body)
    expect(masked.length).toBe(body.length)
    expect(masked.split('\n').length).toBe(body.split('\n').length)
    expect(masked).not.toContain('[x]')
    expect(masked).not.toContain('[y]')
    expect(masked.startsWith('a ')).toBe(true)
    expect(masked.endsWith('\nc')).toBe(true)
  })

  it('knows when the caret is in code', () => {
    const fenced = '```\nif [[ -f x'
    expect(inCode(fenced, fenced.length)).toBe(true)
    const closed = '```\ncode\n```\nafter [['
    expect(inCode(closed, closed.length)).toBe(false)
    expect(inCode('run `[[', 7)).toBe(true)
    expect(inCode('run `a` [[', 10)).toBe(false)
    expect(inCode('~~~sh\n[[', 8)).toBe(true)
  })
})

describe('noteLinks', () => {
  it('finds links to notes with their offsets', () => {
    const body = `See [Trip plan](/notes/note/${A}) and [web](https://example.com) and [Other](/nb/${NB}/notes/note/${B}).`
    const links = noteLinks(body)
    expect(links.map((l) => l.ref)).toEqual([{ notebook: null, id: A }, { notebook: NB, id: B }])
    const [first] = links
    expect(body.slice(first.start, first.end)).toBe(`[Trip plan](/notes/note/${A})`)
    expect(body.slice(first.hrefStart, first.hrefEnd)).toBe(`/notes/note/${A}`)
    expect(first.text).toBe('Trip plan')
  })

  it('skips code and images, and reads escaped brackets in the text', () => {
    const body = [
      '```',
      `[In a fence](/notes/note/${A})`,
      '```',
      `\`[Inline](/notes/note/${A})\``,
      `![Picture](/notes/note/${A})`,
      `[A \\[draft\\]](/notes/note/${B})`,
    ].join('\n')
    const links = noteLinks(body)
    expect(links).toHaveLength(1)
    expect(links[0].text).toBe('A \\[draft\\]')
    expect(links[0].ref.id).toBe(B)
  })
})

describe('rewriteNoteLinks', () => {
  it('changes only the destinations it is asked to', () => {
    const body = `x [One](/notes/note/${A}) y [Two](/notes/note/${B}) \`[Code](/notes/note/${A})\``
    const out = rewriteNoteLinks(body, (l) => (l.ref.id === A ? 'one.md' : null))
    expect(out).toBe(`x [One](one.md) y [Two](/notes/note/${B}) \`[Code](/notes/note/${A})\``)
    expect(rewriteNoteLinks('no links', () => 'x')).toBe('no links')
  })
})

describe('escapeLinkText and noteLinkMarkdown', () => {
  it('escapes brackets and backslashes and keeps the text on one line', () => {
    expect(escapeLinkText('  A [b]\n c\\d  ')).toBe('A \\[b\\] c\\\\d')
    const md = noteLinkMarkdown('Plan [v2]', `/notes/note/${A}`)
    expect(md).toBe(`[Plan \\[v2\\]](/notes/note/${A})`)
    expect(noteLinks(md)[0].ref.id).toBe(A)
  })
})

describe('backlinks', () => {
  it('lists notes in the same notebook that link here, newest first', () => {
    const target = note({ id: A, title: 'Target' })
    const older = note({ id: B, body: `[t](/notes/note/${A})` })
    const newer = note({ id: C, body: `again [t](/archive/note/${A})` })
    const trashed = note({ body: `[t](/notes/note/${A})`, trashedAt: 5 })
    const self = note({ id: A, body: `[me](/notes/note/${A})` })
    const elsewhere = note({ body: `[t](/nb/protected/notes/note/${A})` })
    const folder = note({ kind: 'category', body: `[t](/notes/note/${A})` })
    const list = backlinks([target, older, newer, trashed, self, elsewhere, folder], null, A)
    expect(list.map((n) => n.id)).toEqual([C, B])
  })

  it('reads only links written with the same notebook, so Protected stays apart', () => {
    const fromProtected = note({ body: `[t](/nb/protected/notes/note/${A})` })
    expect(backlinks([fromProtected], 'protected', A)).toEqual([fromProtected])
    expect(backlinks([fromProtected], null, A)).toEqual([])
    expect(backlinks([fromProtected], NB, A)).toEqual([])
  })
})

describe('linkCandidates', () => {
  const name = (n: Note) => n.title
  it('offers the most recent first, without the note itself, the trash or folders', () => {
    const a = note({ id: A, title: 'Alpha' })
    const b = note({ id: B, title: 'Beta' })
    const c = note({ id: C, title: 'Gamma' })
    const gone = note({ title: 'Gone', trashedAt: 1 })
    const folder = note({ title: 'Folder', kind: 'category' })
    const bookmark = note({ title: 'Mark', kind: 'bookmark' })
    expect(linkCandidates([a, b, c, gone, folder, bookmark], '', B, name).map((n) => n.title)).toEqual(['Gamma', 'Alpha'])
  })

  it('narrows by name with accents forgiven, names that start with it first', () => {
    const pho = note({ title: 'Phở at home' })
    const soup = note({ title: 'Soup: phở bò' })
    const other = note({ title: 'Other' })
    expect(linkCandidates([pho, soup, other], 'pho', '', name).map((n) => n.title)).toEqual(['Phở at home', 'Soup: phở bò'])
    expect(linkCandidates([pho, soup, other], 'home pho', '', name).map((n) => n.title)).toEqual(['Phở at home'])
  })

  it('stops at the limit', () => {
    const many = Array.from({ length: 20 }, (_, i) => note({ title: `Note ${i}` }))
    expect(linkCandidates(many, 'note', '', name)).toHaveLength(8)
    expect(linkCandidates(many, '', '', name, 3)).toHaveLength(3)
  })
})

describe('relinkMoved', () => {
  it('points links among moved notes at their copies, whatever notebook they named', () => {
    const body = `[a](/notes/note/${A}) [b](/nb/protected/notes/note/${B}) [c](/notes/note/${C})`
    const ids = new Map([[A, 'new-a'], [B, 'new-b']])
    const out = relinkMoved(body, ids, (id) => noteHref({ notebook: NB, id }))
    expect(out).toBe(`[a](/nb/${NB}/notes/note/new-a) [b](/nb/${NB}/notes/note/new-b) [c](/notes/note/${C})`)
  })
})
