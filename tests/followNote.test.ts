import { describe, expect, it } from 'vitest'
import { followChange } from '../src/lib/followNote'
import { textDelta, shiftIndex, textHash } from '../src/lib/live/text'
import { emptyNote, mergeSide, type Note } from '../src/lib/noteModel'

const note = (extra: Partial<Note> = {}): Note => ({ ...emptyNote(), title: 'Plan', body: 'one\ntwo\nthree', version: 3, ...extra })

describe('an open note following changes made elsewhere', () => {
  const base = note()

  it('does nothing for its own save coming back, or a new version with the same content', () => {
    const typed = { ...base, body: 'one\ntwo\nthree\nfour' }
    expect(followChange(base, typed, { ...typed, version: 4 })).toBeNull()
    expect(followChange(base, typed, { ...base, version: 4 })).toBeNull()
  })

  it('shows an edit made elsewhere, with nothing to save when nothing was typed here', () => {
    const theirs = { ...base, body: 'zero\none\ntwo\nthree', version: 4, updatedAt: 99 }
    const f = followChange(base, base, theirs)!
    expect(f.next.body).toBe('zero\none\ntwo\nthree')
    expect(f.next.updatedAt).toBe(99)
    expect(f).toMatchObject({ save: false, conflict: false })
  })

  it('keeps what was typed here too, on other lines, and saves the two together', () => {
    const typed = { ...base, body: 'one\ntwo\nthree\nfour' }
    const theirs = { ...base, body: 'zero\none\ntwo\nthree', labels: ['work'], color: 'sky' as const }
    const f = followChange(base, typed, theirs)!
    expect(f.next).toMatchObject({ body: 'zero\none\ntwo\nthree\nfour', labels: ['work'], color: 'sky' })
    expect(f).toMatchObject({ save: true, conflict: false })
  })

  it('shows theirs and hands back yours as a copy when both changed the same line', () => {
    const typed = { ...base, body: 'one\nTWO\nthree' }
    const theirs = { ...base, body: 'one\n2\nthree', version: 4 }
    const f = followChange(base, typed, theirs)!
    expect(f).toMatchObject({ conflict: true, save: false })
    expect(f.next.body).toBe('one\n2\nthree')
    // The editor's own version stays: it's the engine's to move.
    expect(f.next.version).toBe(3)
  })

  it('in a live session, leaves the text alone and follows the other fields', () => {
    const typed = { ...base, body: 'one\ntwo\nthree, live' }
    // The writer's save (text behind the live document) plus a label added elsewhere.
    const theirs = { ...base, body: 'one\ntwo\nthree, li', labels: ['home'] }
    const f = followChange(base, typed, theirs, true)!
    expect(f.next).toMatchObject({ body: 'one\ntwo\nthree, live', labels: ['home'] })
    expect(f.save).toBe(false)
    // Only the text moved: nothing to do.
    expect(followChange(base, typed, { ...base, body: 'one\ntwo\nthree, l' }, true)).toBeNull()
  })

  it('merges line by line even when the draft carries an old live stamp', () => {
    const stamped = { ...base, format: 'yjs', yhash: textHash(base.title, base.body) }
    const typed = { ...stamped, body: 'one\ntwo\nthree\nfour' }
    const theirs = { ...stamped, body: 'zero\none\ntwo\nthree', yhash: textHash(base.title, 'zero\none\ntwo\nthree') }
    expect(followChange(stamped, typed, theirs)!.next.body).toBe('zero\none\ntwo\nthree\nfour')
  })
})

describe('merging notes keeps every field', () => {
  it('puts a category’s own order and the live stamp on the merge side', () => {
    expect(mergeSide(note({ kind: 'category', order: 2, format: 'yjs', yhash: 'abc' }))).toMatchObject({ order: 2, format: 'yjs', yhash: 'abc', pinned: false })
  })
})

describe('the change between two texts', () => {
  it('keeps a cursor in place around it', () => {
    expect(textDelta('hello world', 'hello brave world')).toEqual([{ retain: 6 }, { insert: 'brave ' }])
    expect(textDelta('abc', 'abc')).toEqual([])
    const d = textDelta('one\ntwo', 'zero\none\ntwo')
    // A cursor after "two" moves with it; one at the very start stays put.
    expect(shiftIndex(7, d)).toBe(12)
    expect(shiftIndex(0, d)).toBe(0)
    expect(textDelta('hi 👋', 'hi 👍')).toEqual([{ retain: 3 }, { delete: 2 }, { insert: '👍' }])
  })
})
