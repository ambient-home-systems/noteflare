import { describe, expect, it, vi } from 'vitest'
import { canShareNotes, pickShareData, shareCandidates, shareNotes } from '../src/lib/shareNotes'
import { noteMarkdown } from '../src/lib/exportNote'
import { toMarkdownFile } from '../src/lib/exportNotes'
import { emptyNote, type Note } from '../src/lib/noteModel'

const note = (patch: Partial<Note>): Note => ({ ...emptyNote(), ...patch })
const a = note({ title: 'Groceries', body: '- [ ] milk', labels: ['home'] })
const b = note({ title: 'Groceries', body: 'second list' })
const c = note({ title: '', body: 'Call the plumber\nabout the sink' })

describe('shareCandidates (M-12)', () => {
  it('shares one note as its Copy as Markdown text, nothing else', () => {
    expect(shareCandidates([a])).toEqual([{ title: 'Groceries', text: noteMarkdown(a) }])
    expect(shareCandidates([c])[0]).toEqual({ title: undefined, text: 'Call the plumber\nabout the sink' })
  })

  it('shares several as the export’s Markdown files, then .txt, then one text', async () => {
    const [md, txt, text] = shareCandidates([a, b, c], (n) => (n === a ? ['Home'] : []))
    expect(md.files!.map((f) => f.name)).toEqual(['Groceries.md', 'Groceries (2).md', 'Call the plumber.md'])
    expect(md.files![0].type).toBe('text/markdown')
    expect(await md.files![0].text()).toBe(toMarkdownFile(a, ['Home']))
    expect(txt.files!.map((f) => f.name)).toEqual(['Groceries.txt', 'Groceries (2).txt', 'Call the plumber.txt'])
    expect(txt.files![1].type).toBe('text/plain')
    expect(text.text).toBe([a, b, c].map(noteMarkdown).join('\n\n---\n\n'))
  })

  it('has nothing to share for no notes', () => expect(shareCandidates([])).toEqual([]))
})

describe('pickShareData', () => {
  const [md, txt, text] = shareCandidates([a, b])
  it('takes the first the browser accepts', () => {
    expect(pickShareData([md, txt, text], { canShare: () => true })).toBe(md)
    expect(pickShareData([md, txt, text], { canShare: (d) => !!d?.files?.every((f) => f.name.endsWith('.txt')) })).toBe(txt)
    expect(pickShareData([md, txt, text], { canShare: (d) => !d?.files })).toBe(text)
  })
  it('without canShare, shares text only', () => expect(pickShareData([md, txt, text], {})).toBe(text))
})

describe('shareNotes', () => {
  it('is offered only where navigator.share exists', () => {
    expect(canShareNotes({})).toBe(false)
    expect(canShareNotes({ share: async () => {} })).toBe(true)
    expect(canShareNotes(undefined)).toBe(false)
  })
  it('calls share synchronously, before any await (Safari needs the tap)', () => {
    const share = vi.fn(() => new Promise<void>(() => {}))
    void shareNotes([a], undefined, { share })
    expect(share).toHaveBeenCalledWith({ title: 'Groceries', text: noteMarkdown(a) })
  })
  it('tells a closed sheet from a failure', async () => {
    const abort = Object.assign(new Error('x'), { name: 'AbortError' })
    expect(await shareNotes([a], undefined, { share: async () => {} })).toBe('shared')
    expect(await shareNotes([a], undefined, { share: () => Promise.reject(abort) })).toBe('cancelled')
    expect(await shareNotes([a], undefined, { share: () => Promise.reject(new Error('no')) })).toBe('failed')
    expect(await shareNotes([a], undefined, {})).toBe('failed')
  })
})
