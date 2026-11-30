import { describe, expect, it } from 'vitest'
import { canMerge, mergeNotes } from '../src/lib/mergeNotes'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { unusedAttachments } from '../src/lib/attachments'
import { templateFromNote } from '../src/lib/templates'

const note = (patch: Partial<Note>): Note => ({ ...emptyNote(), ...patch })
const NOW = 1_800_000_000_000
const IMG = '![cat](/api/blobs/0b0e5a3e-1c1d-4f6e-9a7b-2c3d4e5f6a7b#w=10&h=10)'

describe('the merged note', () => {
  it('holds each note’s text in the order given, under its title, with a line between them', () => {
    const r = mergeNotes([note({ title: 'Plan', body: 'one\n' }), note({ title: '', body: '\n\ntwo' }), note({ title: 'Last', body: '' })], 'Both', NOW)
    expect(r.note.body).toBe('## Plan\n\none\n\n---\n\ntwo\n\n---\n\n## Last')
    expect(r.note.title).toBe('Both')
  })

  it('leaves out the first heading when it would only repeat the merged note’s title', () => {
    const notes = [note({ title: 'Plan', body: 'one' }), note({ title: 'Plan', body: 'two' })]
    expect(mergeNotes(notes, ' plan ', NOW).note.body).toBe('one\n\n---\n\n## Plan\n\ntwo')
    expect(mergeNotes(notes, '', NOW).note.body).toBe('## Plan\n\none\n\n---\n\n## Plan\n\ntwo')
  })

  it('takes the title given, and a new id', () => {
    const a = note({ title: 'A' })
    const r = mergeNotes([a, note({ title: 'B' })], '  Both  ', NOW)
    expect(r.note.title).toBe('Both')
    expect(r.note.id).not.toBe(a.id)
    expect(r.note.version).toBe(0)
    expect(r.from).toEqual([a.id, expect.any(String)])
  })

  it('combines labels in order, takes the first note’s folder and color, pins it if any was', () => {
    const r = mergeNotes(
      [note({ labels: ['b', 'a'], color: 'sky', category: 'c1' }), note({ labels: ['a', 'c'], color: 'rose', category: 'c2', pinned: true })],
      '',
      NOW,
    )
    expect(r.note).toMatchObject({ labels: ['b', 'a', 'c'], color: 'sky', category: 'c1', pinned: true, archived: false })
  })

  it('stays archived only when all were, and then isn’t pinned', () => {
    expect(mergeNotes([note({ archived: true }), note({ archived: false })], '', NOW).note.archived).toBe(false)
    expect(mergeNotes([note({ archived: true, pinned: true }), note({ archived: true })], '', NOW).note).toMatchObject({ archived: true, pinned: false })
  })

  it('keeps the earliest reminder still to come, with a token of its own', () => {
    const later = note({ reminder: NOW + 2000, reminderToken: 'tok-later' })
    const soon = note({ reminder: NOW + 1000, reminderToken: 'tok-soon' })
    const past = note({ reminder: NOW - 1000, reminderToken: 'tok-past' })
    const r = mergeNotes([later, past, soon, note({})], '', NOW)
    expect(r.note.reminder).toBe(NOW + 1000)
    expect(r.note.reminderToken).toBeTruthy()
    expect(['tok-later', 'tok-soon', 'tok-past']).not.toContain(r.note.reminderToken)
    expect(r).toMatchObject({ reminders: 3, keptReminder: NOW + 1000 })
  })

  it('has no reminder when they have all passed', () => {
    const r = mergeNotes([note({ reminder: NOW - 1 }), note({})], '', NOW)
    expect(r.note.reminder).toBeUndefined()
    expect(r.note.reminderToken).toBeUndefined()
    expect(r).toMatchObject({ reminders: 1, keptReminder: null })
  })

  it('refuses a result over the note size limit', () => {
    const big = 'x'.repeat(200_000)
    expect(mergeNotes([note({ body: big }), note({ body: 'small' })], '', NOW).tooLarge).toBe(false)
    const r = mergeNotes([note({ body: big }), note({ body: big })], '', NOW)
    expect(r.tooLarge).toBe(true)
    expect(r.size.used).toBeGreaterThan(r.size.max)
  })

  it('points at the same pictures, so deleting the originals for good keeps their files', () => {
    const a = note({ title: 'With a picture', body: `look\n\n${IMG}` })
    const r = mergeNotes([a, note({ body: 'text' })], '', NOW)
    expect(r.note.body).toContain(IMG)
    // What deleting the originals forever would free, with the merged note still there: nothing.
    expect(unusedAttachments([a.body], [r.note.body])).toEqual([])
    // Without it, the picture would go.
    expect(unusedAttachments([a.body], [])).toHaveLength(1)
  })
})

describe('what can be merged', () => {
  it('two or more notes, none in the trash, nothing but notes', () => {
    expect(canMerge([note({}), note({})])).toBe(true)
    expect(canMerge([note({})])).toBe(false)
    expect(canMerge([note({}), note({ trashedAt: 1 })])).toBe(false)
    expect(canMerge([note({}), note({ kind: 'bookmark', bookmark: { url: 'https://example.com', unread: false } })])).toBe(false)
    expect(canMerge([note({}), templateFromNote({ title: 'T', body: '', color: 'default', labels: [] })])).toBe(false)
  })
})
