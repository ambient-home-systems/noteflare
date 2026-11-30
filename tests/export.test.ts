import { describe, expect, it } from 'vitest'
import { createVault, encryptNote, unlockWithPassphrase } from '../src/lib/crypto'
import { buildBackup, canDecryptBackup, decryptBackup, InvalidBackupError, markdownEntries, parseBackup, toMarkdownFile } from '../src/lib/exportNotes'
import { parseMarkdown } from '../src/lib/importMarkdown'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { crc32, makeZip } from '../src/lib/zip'

const note = (patch: Partial<Note>): Note => ({ ...emptyNote(), ...patch })
const text = (b: Uint8Array) => new TextDecoder().decode(b)

describe('Markdown export', () => {
  it('writes frontmatter the importer reads back unchanged', () => {
    const reminder = 1_700_000_000_000
    const n = note({ title: 'Kế hoạch: "Q4"', body: '- [ ] one\n\n```js\nx\n```', labels: ['work', 'q4'], color: 'sky', pinned: true, reminder })
    const md = toMarkdownFile(n)
    expect(md).toContain(`reminder: ${new Date(reminder).toISOString()}`)
    const back = parseMarkdown('NoteFlare/x.md', md)
    expect(back).toMatchObject({ title: n.title, body: n.body, labels: n.labels, color: 'sky', pinned: true, archived: false, reminder })
  })

  it('skips the trash, makes names unique and safe, and turns a slash label into folders', () => {
    const files = markdownEntries([
      note({ title: 'Same' }),
      note({ title: 'same' }),
      note({ title: 'a/b:c' }),
      note({ title: '', body: '# First line\nmore' }),
      note({ title: 'Deep', labels: ['work/q4'] }),
      note({ title: 'Gone', trashedAt: 1 }),
    ]).map((f) => f.name)
    expect(files).toEqual(['NoteFlare/Same.md', 'NoteFlare/same (2).md', 'NoteFlare/a-b-c.md', 'NoteFlare/First line.md', 'NoteFlare/work/q4/Deep.md'])
  })

  it('never puts ".." in a zip path, whatever the label', () => {
    const files = markdownEntries(
      ['../../x', 'a/ ../ ../x', 'a/.. /b', '//etc', ' ../.ssh/', '... ../x', '. . ./x'].map((l, i) => note({ title: `T${i}`, labels: [l] })),
    ).map((f) => f.name)
    for (const f of files) {
      expect(f.startsWith('NoteFlare/')).toBe(true)
      expect(f.split('/')).not.toContain('..')
      expect(f.split('/').some((p) => p.startsWith('.'))).toBe(false)
    }
  })
})

describe('Markdown export of links between notes', () => {
  const A = '11111111-2222-4333-8444-555555555555'
  const B = '22222222-2222-4333-8444-555555555555'
  const C = '33333333-2222-4333-8444-555555555555'
  const FILE = '0f0f0f0f-1111-4222-8333-444444444444'
  const bodyOf = (files: { name: string; data: Uint8Array }[], name: string) => parseMarkdown(name, text(files.find((f) => f.name === name)!.data))!.body

  it('writes links between exported notes as relative paths, across folders and within one', () => {
    const notes = [
      note({ id: A, title: 'Trip plan (v2)', category: 'work' }),
      note({ id: B, title: 'Index', body: `See [Trip](/notes/note/${A}) and [Same](/notes/note/${C}).` }),
      note({ id: C, title: 'Next door' , body: `Back to [index](/archive/note/${B}).` }),
    ]
    const files = markdownEntries(notes, 'NoteFlare', undefined, (n) => (n.category ? ['Work'] : []))
    expect(files.map((f) => f.name)).toEqual(['NoteFlare/Work/Trip plan (v2).md', 'NoteFlare/Index.md', 'NoteFlare/Next door.md'])
    expect(bodyOf(files, 'NoteFlare/Index.md')).toBe('See [Trip](Work/Trip%20plan%20%28v2%29.md) and [Same](Next%20door.md).')
    expect(bodyOf(files, 'NoteFlare/Next door.md')).toBe('Back to [index](Index.md).')
    const up = markdownEntries([note({ id: A, title: 'Deep', category: 'x', body: `[i](/notes/note/${B})` }), note({ id: B, title: 'Top' })], 'NoteFlare', undefined, (n) => (n.category ? ['Work', 'Clients'] : []))
    expect(bodyOf(up, 'NoteFlare/Work/Clients/Deep.md')).toBe('[i](../../Top.md)')
  })

  it('leaves links to notes that are not in the export, or in another notebook, as they are', () => {
    const body = `[gone](/notes/note/${C}) [trashed](/notes/note/${B}) [shared](/nb/7d4e2f10-3c5b-4a6d-8e9f-0a1b2c3d4e5f/notes/note/${A}) [p](/nb/protected/notes/note/${A})`
    const files = markdownEntries([note({ id: A, title: 'A', body }), note({ id: B, title: 'B', trashedAt: 1 })])
    expect(bodyOf(files, 'NoteFlare/A.md')).toBe(body)
  })

  it('rewrites the links of the notebook it exports', () => {
    const nb = '7d4e2f10-3c5b-4a6d-8e9f-0a1b2c3d4e5f'
    const files = markdownEntries([note({ id: A, title: 'A', body: `[b](/nb/${nb}/notes/note/${B}) [mine](/notes/note/${B})` }), note({ id: B, title: 'B' })], 'NoteFlare', undefined, () => [], nb)
    expect(bodyOf(files, 'NoteFlare/A.md')).toBe(`[b](B.md) [mine](/notes/note/${B})`)
  })

  it('rewrites a note link and an attachment in the same body', () => {
    const files = markdownEntries(
      [note({ id: A, title: 'With both', category: 'w', body: `![pic](/api/blobs/${FILE}) then [B](/notes/note/${B})` }), note({ id: B, title: 'B' })],
      'NoteFlare',
      new Map([[FILE, 'pic.png']]),
      (n) => (n.category ? ['Work'] : []),
    )
    expect(bodyOf(files, 'NoteFlare/Work/With both.md')).toBe('![pic](../attachments/pic.png) then [B](../B.md)')
  })
})

describe('makeZip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('writes a readable stored archive with UTF-8 names', () => {
    const data = new TextEncoder().encode('xin chào')
    const zip = makeZip([{ name: 'NoteFlare/Ghi chú.md', data, modifiedAt: Date.UTC(2026, 0, 2) }])
    const view = new DataView(zip.buffer)
    expect(view.getUint32(0, true)).toBe(0x04034b50)
    const nameLen = view.getUint16(26, true)
    expect(text(zip.subarray(30, 30 + nameLen))).toBe('NoteFlare/Ghi chú.md')
    expect(text(zip.subarray(30 + nameLen, 30 + nameLen + data.length))).toBe('xin chào')
    // End of central directory: one entry, pointing at the central header.
    const eocd = zip.length - 22
    expect(view.getUint32(eocd, true)).toBe(0x06054b50)
    expect(view.getUint16(eocd + 10, true)).toBe(1)
    expect(view.getUint32(view.getUint32(eocd + 16, true), true)).toBe(0x02014b50)
  })
})

describe('encrypted backup', () => {
  it('restores with the same key, and with the passphrase after the key is gone', async () => {
    const { record, dek } = await createVault('correct horse battery staple')
    const a = note({ title: 'A', body: 'alpha', labels: ['x'], pinned: true, position: 5, reminder: 1_700_000_000_000 })
    const trashed = note({ title: 'T', trashedAt: 1 })
    const rows = await Promise.all(
      [a, trashed].map(async (n) => ({
        ...(await encryptNote(dek, n.id, { title: n.title, body: n.body, color: n.color, labels: n.labels, reminder: n.reminder })),
        id: n.id, pinned: n.pinned, archived: n.archived, trashedAt: n.trashedAt, position: n.position, version: 1, createdAt: 1, updatedAt: 2,
      })),
    )
    const file = JSON.stringify(buildBackup(record, rows))
    expect(file).not.toContain('alpha')

    const backup = parseBackup(file)
    expect(await canDecryptBackup(backup, dek)).toBe(true)
    const restored = await decryptBackup(backup, dek)
    expect(restored.failed).toBe(0)
    expect(restored.notes).toHaveLength(1)
    expect(restored.notes[0]).toMatchObject({ title: 'A', body: 'alpha', labels: ['x'], pinned: true, modifiedAt: 5, reminder: 1_700_000_000_000 })

    const other = (await createVault('another passphrase entirely')).dek
    expect(await canDecryptBackup(backup, other)).toBe(false)
    const fromPassphrase = await unlockWithPassphrase(backup.vault, 'correct horse battery staple')
    expect((await decryptBackup(backup, fromPassphrase)).notes[0].title).toBe('A')
  }, 60_000)

  it('rejects files that are not a backup', () => {
    expect(() => parseBackup('nope')).toThrow(InvalidBackupError)
    expect(() => parseBackup('{"format":"other"}')).toThrow(InvalidBackupError)
    expect(() => parseBackup(JSON.stringify({ format: 'noteflare-backup', version: 1, vault: {}, notes: [] }))).toThrow(InvalidBackupError)
  })
})
