import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_NOTE_CIPHERTEXT, type BatchNoteItem, type EncryptedNote, type PutNoteBody } from '../shared/types'
import { ApiError } from '../src/lib/api'
import { decryptNote, encryptNote } from '../src/lib/crypto'
import { emptyNote } from '../src/lib/noteModel'
import { parseSimplenote } from '../src/lib/importSimplenote'
import type { ParsedNote } from '../src/lib/importMarkdown'
import { createLocalStore, type LocalStore } from '../src/lib/sync/localStore'
import { NoteSync, PULL_PAGE, type SyncApi } from '../src/lib/sync/engine'
import { isCategory, newCategory } from '../src/lib/categories'
import { newBookmark } from '../src/lib/bookmarks'
import { mergeNotes, undoMerge } from '../src/lib/mergeNotes'

/** In-memory server with the same version semantics as worker/index.ts. */
class FakeServer implements SyncApi {
  rows = new Map<string, EncryptedNote>()
  mode: 'up' | 'offline' | 'expired' = 'up'
  clock = 1_000
  /** When set, putNote waits for this promise before answering. */
  gate: Promise<void> | null = null
  /** When set, every write is refused with this status (a 4xx the client can't fix by retrying). */
  refuse: number | null = null
  puts = 0
  /** Each put's `keep`, in order: whether it asked to keep the copy it replaces. */
  keeps: boolean[] = []

  private check() {
    if (this.mode === 'offline') throw new TypeError('Failed to fetch')
    if (this.mode === 'expired') throw new ApiError(401, null)
  }
  /** Pages the way the Worker does: (updatedAt, id) order, `after` continues within one timestamp. */
  pages = 0
  async listNotes(since: number, page?: { limit: number; after?: string }) {
    this.check()
    this.pages++
    const after = page?.after
    return [...this.rows.values()]
      .filter((r) => r.updatedAt > since || (after !== undefined && r.updatedAt === since && r.id > after))
      .sort((a, b) => a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : 1))
      .slice(0, page?.limit ?? Infinity)
      .map((r) => ({ ...r }))
  }
  async noteIndex() {
    this.check()
    return [...this.rows.values()].map((r) => ({ id: r.id, version: r.version }))
  }
  async getNote(id: string) {
    this.check()
    const row = this.rows.get(id)
    if (!row) throw new ApiError(404, { error: 'not_found' })
    return { ...row }
  }
  async putNote(id: string, b: PutNoteBody) {
    this.check()
    this.puts++
    if (this.gate) await this.gate
    if (this.refuse) throw new ApiError(this.refuse, { error: 'refused' })
    if (b.ciphertext.length > MAX_NOTE_CIPHERTEXT) throw new ApiError(400, { error: 'bad_request' })
    const now = ++this.clock
    const cur = this.rows.get(id)
    const { baseVersion, keep, ...fields } = b
    this.keeps.push(keep === true)
    if (baseVersion === 0) {
      if (cur) throw new ApiError(409, { error: 'conflict', current: { ...cur } })
      const row = { id, ...fields, version: 1, createdAt: now, updatedAt: now }
      this.rows.set(id, row)
      return { ...row }
    }
    if (!cur) throw new ApiError(404, { error: 'not_found' })
    if (cur.version !== baseVersion) throw new ApiError(409, { error: 'conflict', current: { ...cur } })
    const row = { ...cur, ...fields, version: cur.version + 1, updatedAt: now }
    this.rows.set(id, row)
    return { ...row }
  }
  async deleteNote(id: string) {
    this.check()
    // Like the Worker: only a note in the trash can be deleted forever.
    if (this.rows.get(id)?.trashedAt == null) throw new ApiError(404, { error: 'not_found' })
    this.rows.delete(id)
  }
  async createNotes(items: BatchNoteItem[]) {
    this.check()
    const now = ++this.clock
    const created = items.map((n) => {
      this.rows.set(n.id, { ...n, version: 1, createdAt: now, updatedAt: now })
      return { id: n.id, version: 1, createdAt: now, updatedAt: now }
    })
    return { created, skipped: [] }
  }
}

let dek: CryptoKey
let server: FakeServer
let store: LocalStore
let dbCount = 0
const events: string[] = []
/** Attachments the engine reported as freed by a confirmed delete-forever. */
const freed: string[][] = []
const hooks = {
  onDeletedForever: (blobs: string[]) => freed.push(blobs),
  onConflict: () => events.push('conflict'),
  onMerged: () => events.push('merged'),
  onRejected: () => events.push('rejected'),
  onLoadFailed: () => events.push('loadFailed'),
  conflictTitle: (t: string) => `${t} (conflict copy)`,
}

const newEngine = () => new NoteSync(dek, server, store, hooks)
const titleOf = async (row: EncryptedNote) => (await decryptNote(dek, row.id, row.ciphertext, row.iv)).title
const settle = async (e: NoteSync) => {
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 5))
    await e.flush()
  }
}

/** Waits for a condition instead of a fixed delay. */
async function until(condition: () => Promise<boolean>, timeoutMs = 5000) {
  const start = Date.now()
  while (!(await condition())) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not met in time')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** Simulates another device editing a note directly on the server (refusals apply only to this device). */
async function remoteEdit(id: string, title: string) {
  const cur = server.rows.get(id)!
  const { ciphertext, iv } = await encryptNote(dek, id, { title, body: '', color: 'default', labels: [] })
  const { refuse, gate } = server
  server.refuse = null
  server.gate = null
  await server.putNote(id, { ciphertext, iv, pinned: cur.pinned, archived: cur.archived, trashedAt: cur.trashedAt, position: cur.position, baseVersion: cur.version })
  server.refuse = refuse
  server.gate = gate
}

async function remoteEditBody(id: string, title: string, body: string) {
  const cur = server.rows.get(id)!
  const { ciphertext, iv } = await encryptNote(dek, id, { title, body, color: 'default', labels: [] })
  await server.putNote(id, { ciphertext, iv, pinned: cur.pinned, archived: cur.archived, trashedAt: cur.trashedAt, position: cur.position, baseVersion: cur.version })
}

beforeEach(async () => {
  dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  server = new FakeServer()
  store = createLocalStore(`test-${++dbCount}`)
  events.length = 0
  freed.length = 0
})

describe('offline-first sync', () => {
  it('queues edits offline, survives a reload, and syncs when back online', async () => {
    server.mode = 'offline'
    const a = newEngine()
    await a.start()
    expect(a.getSnapshot().status.online).toBe(false)

    const note = { ...emptyNote(), title: 'Written on the train' }
    a.upsert(note, { immediate: true })
    await settle(a)
    expect(a.getSnapshot().status.pending).toBe(1)
    expect(server.rows.size).toBe(0)
    // The edit is encrypted and written to the device in the background; a reload only
    // finds it once that write has landed, so wait for the write, not for a fixed time.
    await until(async () => (await store.allOutbox()).length === 1 && (await store.allNotes()).length === 1)
    a.stop()

    // App restarts, still offline: note comes from the device cache.
    const b = newEngine()
    await b.start()
    expect([...b.getSnapshot().notes.values()].map((n) => n.title)).toEqual(['Written on the train'])
    expect(b.getSnapshot().status.pending).toBe(1)
    // Nothing has reached the server yet, so there is no "last synced" time to show.
    expect(b.getSnapshot().status.lastSyncedAt).toBeNull()

    server.mode = 'up'
    const before = Date.now()
    await b.sync({ reconcile: true })
    expect(b.getSnapshot().status).toMatchObject({ online: true, pending: 0 })
    expect(b.getSnapshot().status.lastSyncedAt).toBeGreaterThanOrEqual(before)
    expect(await titleOf(server.rows.get(note.id)!)).toBe('Written on the train')
    expect(b.getSnapshot().notes.get(note.id)!.version).toBe(1)
  })

  it('rebases a second edit made while the first is in flight (no false conflict)', async () => {
    const e = newEngine()
    await e.start()
    const note = { ...emptyNote(), title: 'v1' }
    e.upsert(note, { immediate: true })
    await settle(e)

    let release!: () => void
    server.gate = new Promise((r) => (release = r))
    e.update(note.id, { title: 'v2' }, { immediate: true })
    await new Promise((r) => setTimeout(r, 20)) // v2 is now in flight
    e.update(note.id, { title: 'v3' }, { immediate: true })
    await new Promise((r) => setTimeout(r, 20)) // v3 queued on the same base
    server.gate = null
    release()
    await settle(e)

    expect(events).not.toContain('conflict')
    expect(server.rows.size).toBe(1)
    expect(await titleOf(server.rows.get(note.id)!)).toBe('v3')
    expect(server.rows.get(note.id)!.version).toBe(3)
  })

  it('keeps both versions when two devices edit the same note', async () => {
    const e = newEngine()
    await e.start()
    const note = { ...emptyNote(), title: 'Shopping' }
    e.upsert(note, { immediate: true })
    await settle(e)

    server.mode = 'offline'
    e.update(note.id, { title: 'Shopping (phone, offline)' }, { immediate: true })
    await settle(e)
    server.mode = 'up'
    await remoteEdit(note.id, 'Shopping (laptop)')

    await e.sync({ reconcile: true })
    await settle(e)

    const titles = [...e.getSnapshot().notes.values()].map((n) => n.title).sort()
    expect(titles).toEqual(['Shopping (laptop)', 'Shopping (phone, offline) (conflict copy)'])
    expect(events).toContain('conflict')
    expect(server.rows.size).toBe(2)
  })

  it('merges edits to different lines from two devices into one note', async () => {
    const e = newEngine()
    await e.start()
    const note = { ...emptyNote(), title: 'Groceries', body: '- [ ] milk\n- [ ] eggs\n- [ ] bread' }
    e.upsert(note, { immediate: true })
    await settle(e)

    // Phone (this engine) adds an item while offline…
    server.mode = 'offline'
    e.update(note.id, { body: '- [ ] milk\n- [ ] eggs\n- [ ] bread\n- [ ] coffee' }, { immediate: true })
    await settle(e)
    // …while the laptop ticks the first one.
    server.mode = 'up'
    const cur = server.rows.get(note.id)!
    const { ciphertext, iv } = await encryptNote(dek, note.id, { title: 'Groceries', body: '- [x] milk\n- [ ] eggs\n- [ ] bread', color: 'default', labels: ['home'] })
    await server.putNote(note.id, { ciphertext, iv, pinned: false, archived: false, trashedAt: null, position: cur.position, baseVersion: cur.version })

    await e.sync({ reconcile: true })
    await settle(e)

    expect(events).toEqual(['merged'])
    expect(e.getSnapshot().notes.size).toBe(1)
    const merged = e.getSnapshot().notes.get(note.id)!
    expect(merged.body).toBe('- [x] milk\n- [ ] eggs\n- [ ] bread\n- [ ] coffee')
    expect(merged.labels).toEqual(['home'])
    const onServer = server.rows.get(note.id)!
    expect((await decryptNote(dek, note.id, onServer.ciphertext, onServer.iv)).body).toBe(merged.body)
    expect(e.getSnapshot().status.pending).toBe(0)
  })

  it('syncs reminders between two devices and merges concurrent body edits with reminders', async () => {
    const a = newEngine()
    await a.start()
    const note = { ...emptyNote(), title: 'Meeting', body: 'prep slides', reminder: 1_700_000_000_000 }
    a.upsert(note, { immediate: true })
    await settle(a)

    const storeB = createLocalStore(`db-${++dbCount}`)
    const b = new NoteSync(dek, server, storeB, hooks)
    await b.start()
    await settle(b)
    expect(b.getSnapshot().notes.get(note.id)?.reminder).toBe(1_700_000_000_000)

    server.mode = 'offline'
    b.update(note.id, { body: 'prep slides and demo' }, { immediate: true })
    await settle(b)

    server.mode = 'up'
    const newRem = 1_800_000_000_000
    a.update(note.id, { reminder: newRem }, { immediate: true })
    await settle(a)

    await b.sync({ reconcile: true })
    await settle(b)

    const mergedB = b.getSnapshot().notes.get(note.id)!
    expect(mergedB.body).toBe('prep slides and demo')
    expect(mergedB.reminder).toBe(newRem)
  })

  it('merges after a restart too (the base survives in the device cache)', async () => {
    const a = newEngine()
    await a.start()
    const note = { ...emptyNote(), title: 'Plan', body: 'one\ntwo\nthree' }
    a.upsert(note, { immediate: true })
    await settle(a)
    server.mode = 'offline'
    a.update(note.id, { body: 'one\ntwo\nthree\nfour' }, { immediate: true })
    await settle(a)
    a.stop()

    server.mode = 'up'
    await remoteEditBody(note.id, 'Plan', 'zero\none\ntwo\nthree')

    const b = newEngine()
    await b.start()
    await settle(b)
    expect(b.getSnapshot().notes.get(note.id)!.body).toBe('zero\none\ntwo\nthree\nfour')
    expect(b.getSnapshot().notes.size).toBe(1)
  })

  it('removes notes deleted on another device, but re-creates one you edited meanwhile', async () => {
    const e = newEngine()
    await e.start()
    const keep = { ...emptyNote(), title: 'edited here' }
    const gone = { ...emptyNote(), title: 'deleted elsewhere' }
    e.upsert(keep, { immediate: true })
    e.upsert(gone, { immediate: true })
    await settle(e)

    server.rows.delete(keep.id)
    server.rows.delete(gone.id)
    server.mode = 'offline'
    e.update(keep.id, { body: 'more' }, { immediate: true })
    await settle(e)

    server.mode = 'up'
    await e.sync({ reconcile: true })
    await settle(e)
    expect(e.getSnapshot().notes.has(gone.id)).toBe(false)
    expect(e.getSnapshot().notes.has(keep.id)).toBe(true)
    expect(server.rows.has(keep.id)).toBe(true)
    expect(server.rows.has(gone.id)).toBe(false)
  })

  it('does not advance the sync point past another device’s change', async () => {
    const e = newEngine()
    await e.start()
    const mine = { ...emptyNote(), title: 'mine' }
    const theirs = { ...emptyNote(), title: 'theirs' }
    e.upsert(theirs, { immediate: true })
    await settle(e)
    await e.sync()

    await remoteEdit(theirs.id, 'theirs, edited on laptop') // lands before our next push
    e.upsert(mine, { immediate: true })
    await settle(e)
    await e.sync()
    expect(e.getSnapshot().notes.get(theirs.id)!.title).toBe('theirs, edited on laptop')
  })

  it('pauses on an expired session and keeps the change', async () => {
    const e = newEngine()
    await e.start()
    server.mode = 'expired'
    const note = { ...emptyNote(), title: 'after lunch' }
    e.upsert(note, { immediate: true })
    await settle(e)
    expect(e.getSnapshot().status).toMatchObject({ authExpired: true, pending: 1 })

    server.mode = 'up'
    e.retry()
    await settle(e)
    expect(e.getSnapshot().status).toMatchObject({ authExpired: false, pending: 0 })
    expect(server.rows.has(note.id)).toBe(true)
  })

  it('deletes forever offline and sends the delete later', async () => {
    const e = newEngine()
    await e.start()
    const note = { ...emptyNote(), title: 'old', trashedAt: 5 }
    e.upsert(note, { immediate: true })
    await settle(e)
    server.mode = 'offline'
    await e.destroy(note.id)
    expect(e.getSnapshot().notes.has(note.id)).toBe(false)
    expect(server.rows.has(note.id)).toBe(true)
    server.mode = 'up'
    await e.sync()
    expect(server.rows.has(note.id)).toBe(false)
    expect(e.getSnapshot().status.pending).toBe(0)
  })

  it('queues an offline import and uploads it later', async () => {
    const e = newEngine()
    await e.start()
    server.mode = 'offline'
    const parsed = ['a', 'b', 'c'].map((title) => ({
      title, body: `${title} body`, color: 'default' as const, labels: [], pinned: false, archived: false, modifiedAt: 1, sourcePath: `${title}.md`,
    }))
    const res = await e.importMany(parsed)
    expect(res).toMatchObject({ created: 0, queued: 3, duplicates: 0 })
    expect(e.getSnapshot().notes.size).toBe(3)

    server.mode = 'up'
    await e.sync()
    expect(server.rows.size).toBe(3)
    expect(e.getSnapshot().status.pending).toBe(0)
  })

  it('trashes a batch of notes offline, sends them later, and restores them', async () => {
    const e = newEngine()
    await e.start()
    const notes = ['a', 'b', 'c'].map((title) => ({ ...emptyNote(), title }))
    for (const n of notes) e.upsert(n, { immediate: true })
    await settle(e)

    server.mode = 'offline'
    for (const n of notes) e.update(n.id, { trashedAt: 1234 }, { immediate: true })
    await settle(e)
    expect([...e.getSnapshot().notes.values()].every((n) => n.trashedAt === 1234)).toBe(true)
    expect([...server.rows.values()].every((r) => r.trashedAt === null)).toBe(true)

    server.mode = 'up'
    await e.sync()
    await settle(e)
    expect([...server.rows.values()].every((r) => r.trashedAt === 1234)).toBe(true)
    expect(e.getSnapshot().status.pending).toBe(0)

    for (const n of notes) e.update(n.id, { trashedAt: null }, { immediate: true })
    await settle(e)
    expect([...server.rows.values()].every((r) => r.trashedAt === null)).toBe(true)
  })
})

describe('original dates of imported notes', () => {
  it('keeps them encrypted, syncs them to another device and drops the edit date on the first edit', async () => {
    const a = newEngine()
    await a.start()
    const parsed = [{
      title: 'old', body: 'from 2019', color: 'default' as const, labels: [], pinned: false, archived: false,
      modifiedAt: Date.UTC(2020, 0, 2), createdAt: Date.UTC(2019, 5, 1), sourcePath: 'old.md',
    }]
    expect(await a.importMany(parsed)).toMatchObject({ created: 1 })
    const row = [...server.rows.values()][0]
    // The server's clock (the sync cursor) is kept, and the dates are not in plaintext.
    expect(row.updatedAt).not.toBe(Date.UTC(2020, 0, 2))
    expect(JSON.stringify(row)).not.toContain(String(Date.UTC(2019, 5, 1)))

    const b = newEngine()
    await b.start()
    await b.sync()
    const got = [...b.getSnapshot().notes.values()][0]
    expect(got).toMatchObject({ title: 'old', importedCreatedAt: Date.UTC(2019, 5, 1), importedUpdatedAt: Date.UTC(2020, 0, 2) })

    b.update(got.id, { position: 5 }, { immediate: true })
    expect(b.getSnapshot().notes.get(got.id)?.importedUpdatedAt).toBe(Date.UTC(2020, 0, 2))
    b.update(got.id, { body: 'edited' }, { immediate: true })
    await settle(b)
    expect(b.getSnapshot().notes.get(got.id)?.importedCreatedAt).toBe(Date.UTC(2019, 5, 1))
    expect(b.getSnapshot().notes.get(got.id)?.importedUpdatedAt).toBeUndefined()
    await a.sync()
    expect(a.getSnapshot().notes.get(got.id)?.body).toBe('edited')
    expect(a.getSnapshot().notes.get(got.id)?.importedUpdatedAt).toBeUndefined()
  })
})

describe('merging notes', () => {
  // What Notebook.tsx does: the merged note saved, the originals trashed; Undo puts them back and deletes it.
  const merge = (e: NoteSync, ids: string[]) => {
    const r = mergeNotes(ids.map((id) => e.getSnapshot().notes.get(id)!), 'Both')
    e.upsert(r.note, { immediate: true })
    for (const id of r.from) e.update(id, { trashedAt: Date.now() }, { immediate: true })
    return r
  }
  const undo = (e: NoteSync, r: ReturnType<typeof mergeNotes>) =>
    undoMerge(r, { update: e.update, destroy: e.destroy, sync: () => e.sync(), current: (id) => e.getSnapshot().notes.get(id), hasLocalWork: e.hasLocalWork })

  it('saves one note, trashes the originals, and Undo puts everything back', async () => {
    const e = newEngine()
    await e.start()
    const a = { ...emptyNote(), title: 'A', body: 'one' }
    const b = { ...emptyNote(), title: 'B', body: 'two' }
    e.upsert(a, { immediate: true })
    e.upsert(b, { immediate: true })
    await settle(e)
    const r = merge(e, [a.id, b.id])
    await settle(e)
    expect(server.rows.size).toBe(3)
    expect(e.getSnapshot().notes.get(r.note.id)?.body).toBe('## A\n\none\n\n---\n\n## B\n\ntwo')
    expect([a.id, b.id].map((id) => !!e.getSnapshot().notes.get(id)?.trashedAt)).toEqual([true, true])
    await undo(e, r)
    await settle(e)
    expect(e.getSnapshot().notes.has(r.note.id)).toBe(false)
    expect(server.rows.has(r.note.id)).toBe(false)
    expect([a.id, b.id].map((id) => e.getSnapshot().notes.get(id)?.trashedAt)).toEqual([null, null])
    expect(e.getSnapshot().status.pending).toBe(0)
  })

  it('an Undo made offline after the merge reached the server leaves the merged note in the trash, not back on the board', async () => {
    const e = newEngine()
    await e.start()
    const a = { ...emptyNote(), title: 'A', body: 'one' }
    const b = { ...emptyNote(), title: 'B', body: 'two' }
    e.upsert(a, { immediate: true })
    e.upsert(b, { immediate: true })
    await settle(e)
    const r = merge(e, [a.id, b.id])
    await settle(e)
    server.mode = 'offline'
    await undo(e, r)
    server.mode = 'up'
    await settle(e)
    expect(e.getSnapshot().notes.get(r.note.id)?.trashedAt).toBeTruthy()
    expect(server.rows.get(r.note.id)?.trashedAt).toBeTruthy()
    expect([a.id, b.id].map((id) => e.getSnapshot().notes.get(id)?.trashedAt)).toEqual([null, null])
  })

  it('works offline, and an Undo before it was ever sent leaves nothing to send', async () => {
    const e = newEngine()
    await e.start()
    const a = { ...emptyNote(), title: 'A', body: 'one' }
    const b = { ...emptyNote(), title: 'B', body: 'two' }
    e.upsert(a, { immediate: true })
    e.upsert(b, { immediate: true })
    await settle(e)
    server.mode = 'offline'
    const r = merge(e, [a.id, b.id])
    await undo(e, r)
    server.mode = 'up'
    await settle(e)
    expect(server.rows.has(r.note.id)).toBe(false)
    expect([a.id, b.id].map((id) => e.getSnapshot().notes.get(id)?.trashedAt)).toEqual([null, null])
    expect(e.getSnapshot().status.pending).toBe(0)
  })
})

describe('re-importing an export', () => {
  it('adds nothing the second time', async () => {
    const e = newEngine()
    await e.start()
    const raw = readFileSync(new URL('./fixtures/simplenote.json', import.meta.url), 'utf8')
    const parsed = parseSimplenote('notes.json', raw)!
    expect(await e.importMany(parsed)).toMatchObject({ created: 2, duplicates: 0 })
    expect(await e.importMany(parseSimplenote('notes.json', raw)!)).toMatchObject({ created: 0, queued: 0, duplicates: 2 })
  })

  it('restores bookmarks by link: two with one title both arrive, and a second restore adds none', async () => {
    const e = newEngine()
    await e.start()
    const bm = (url: string, title: string): ParsedNote => ({
      kind: 'bookmark', bookmark: { url, unread: true }, title, body: '', color: 'default', labels: [], pinned: false, archived: false, modifiedAt: 1, sourcePath: url,
    })
    const backup = [bm('https://github.com/a/one', 'GitHub'), bm('https://github.com/b/two', 'GitHub'), { ...emptyNote(), title: 'GitHub', body: '', modifiedAt: 1, sourcePath: 'n' } as ParsedNote]
    expect(await e.importMany(backup)).toMatchObject({ created: 3, duplicates: 0 })
    const items = [...e.getSnapshot().notes.values()]
    expect(items.filter((n) => n.kind === 'bookmark').map((n) => n.bookmark?.url).sort()).toEqual(['https://github.com/a/one', 'https://github.com/b/two'])
    expect(await e.importMany(backup)).toMatchObject({ created: 0, queued: 0, duplicates: 3 })
    // The same page under another address form is the same bookmark.
    expect(await e.importMany([bm('https://www.github.com/a/one/?utm_source=x', 'Other')])).toMatchObject({ created: 0, duplicates: 1 })
  })

  it('keeps templates apart: one with a note’s text still arrives, and a second restore adds neither', async () => {
    const e = newEngine()
    await e.start()
    const item = (kind: string | undefined, sourcePath: string): ParsedNote => ({
      ...(kind && { kind }), title: 'Standup', body: '- [ ] ', color: 'default', labels: [], pinned: false, archived: false, modifiedAt: 1, sourcePath,
    })
    const backup = [item(undefined, 'note.md'), item('template', 'Templates/Standup.md')]
    expect(await e.importMany(backup)).toMatchObject({ created: 2, duplicates: 0 })
    expect([...e.getSnapshot().notes.values()].map((n) => n.kind ?? 'note').sort()).toEqual(['note', 'template'])
    expect(await e.importMany(backup)).toMatchObject({ created: 0, queued: 0, duplicates: 2 })
  })

  it('calls attach only with fresh notes and imports what it returns', async () => {
    const e = newEngine()
    await e.start()
    const parsed: ParsedNote[] = [
      {
        title: 'one',
        body: 'body one',
        color: 'default',
        labels: [],
        pinned: false,
        archived: false,
        modifiedAt: 1,
        sourcePath: 'one.json',
        images: [{ name: 'pic.png', type: 'image/png' }],
      },
    ]
    const attach = vi.fn(async (fresh: ParsedNote[]) =>
      fresh.map((n) => ({
        ...n,
        body: `${n.body}\n\n![pic](/api/blobs/00000000-0000-0000-0000-000000000001)`,
        images: undefined,
      })),
    )
    const res1 = await e.importMany(parsed, undefined, attach)
    expect(res1).toMatchObject({ created: 1, duplicates: 0 })
    expect(attach).toHaveBeenCalledTimes(1)
    expect(attach).toHaveBeenCalledWith(parsed)
    expect([...e.getSnapshot().notes.values()][0].body).toContain('![pic](/api/blobs/')

    attach.mockClear()
    const res2 = await e.importMany(parsed, undefined, attach)
    expect(res2).toMatchObject({ created: 0, queued: 0, duplicates: 1 })
    expect(attach).not.toHaveBeenCalled()
  })
})

describe('restoring a backup with categories', () => {
  it('reuses a category with the same name, creates missing ones, and points notes at them', async () => {
    const e = newEngine()
    await e.start()
    const work = newCategory('Work')
    e.upsert(work, { immediate: true })
    await settle(e)

    const row = (title: string, sourcePath: string, extra: Partial<ParsedNote> = {}): ParsedNote => ({
      title, body: '', color: 'default', labels: [], pinned: false, archived: false, modifiedAt: 1, sourcePath, ...extra,
    })
    await e.importMany([
      row('Work', 'old-work', { kind: 'category' }),
      row('Home', 'old-home', { kind: 'category', icon: 'house' }),
      row('Q4 plan', 'n1', { body: 'goals', category: 'old-work' }),
      row('Groceries', 'n2', { body: 'milk', category: 'old-home' }),
    ])
    await settle(e)

    const items = [...e.getSnapshot().notes.values()]
    const cats = items.filter(isCategory)
    expect(cats.map((c) => c.title).sort()).toEqual(['Home', 'Work'])
    const home = cats.find((c) => c.title === 'Home')!
    expect(home.icon).toBe('house')
    const byTitle = (t: string) => items.find((n) => n.title === t)!
    expect(byTitle('Q4 plan').category).toBe(work.id)
    expect(byTitle('Groceries').category).toBe(home.id)
    expect(byTitle('Q4 plan').kind).toBeUndefined()
    // Everything reached the server, encrypted like any note.
    expect(server.rows.size).toBe(4)
  })
})

describe('a first sync of a large notebook', () => {
  it('pulls every note, page by page', async () => {
    const total = PULL_PAGE * 2 + 203
    for (let i = 0; i < total; i++) {
      const id = crypto.randomUUID()
      const { ciphertext, iv } = await encryptNote(dek, id, { title: `n${i}`, body: '', color: 'default', labels: [] })
      // Many share a timestamp, as a batch import does.
      const t = 1000 + Math.floor(i / 50)
      server.rows.set(id, { id, ciphertext, iv, pinned: false, archived: false, trashedAt: null, position: i, version: 1, createdAt: t, updatedAt: t })
    }
    const e = newEngine()
    await e.start()
    expect(e.getSnapshot().notes.size).toBe(total)
    expect(server.pages).toBeGreaterThanOrEqual(3)
  }, 60_000)
})

describe('repairing missed changes', () => {
  // Real server clocks are far past the 2-second overlap a pull re-reads.
  beforeEach(() => {
    server.clock = 1_000_000
  })

  /** An edit the server committed with a timestamp older than this device's sync point, so `since` skips it. */
  async function backdatedEdit(id: string, title: string) {
    await remoteEdit(id, title)
    const row = server.rows.get(id)!
    server.rows.set(id, { ...row, updatedAt: 1 })
  }

  it('fetches a note whose server version is newer, even when the time-based pull missed it', async () => {
    const e = newEngine()
    await e.start()
    const n = { ...emptyNote(), title: 'v1' }
    e.upsert(n, { immediate: true })
    await settle(e)
    await e.sync()
    await backdatedEdit(n.id, 'v2 from another device')

    await e.sync() // a plain pull doesn't see it
    expect(e.getSnapshot().notes.get(n.id)?.title).toBe('v1')
    await e.sync({ reconcile: true })
    expect(e.getSnapshot().notes.get(n.id)?.title).toBe('v2 from another device')
    expect(e.getSnapshot().notes.get(n.id)?.version).toBe(server.rows.get(n.id)!.version)
  })

  it('fetches a note this device never received', async () => {
    const e = newEngine()
    await e.start()
    const n = { ...emptyNote(), title: 'mine' }
    e.upsert(n, { immediate: true })
    await settle(e)
    await e.sync()
    // Created elsewhere, committed with an old timestamp.
    const id = crypto.randomUUID()
    const { ciphertext, iv } = await encryptNote(dek, id, { title: 'from elsewhere', body: '', color: 'default', labels: [] })
    server.rows.set(id, { id, ciphertext, iv, pinned: false, archived: false, trashedAt: null, position: 1, version: 1, createdAt: 1, updatedAt: 1 })

    await e.sync({ reconcile: true })
    expect(e.getSnapshot().notes.get(id)?.title).toBe('from elsewhere')
  })

  it('repairs many missed notes with one full pull', async () => {
    const e = newEngine()
    await e.start()
    await e.sync()
    const ids = await Promise.all(
      Array.from({ length: 45 }, async (_, i) => {
        const id = crypto.randomUUID()
        const { ciphertext, iv } = await encryptNote(dek, id, { title: `missed ${i}`, body: '', color: 'default', labels: [] })
        server.rows.set(id, { id, ciphertext, iv, pinned: false, archived: false, trashedAt: null, position: i, version: 1, createdAt: 1, updatedAt: 1 })
        return id
      }),
    )
    const getNote = vi.spyOn(server, 'getNote')
    await e.sync({ reconcile: true })
    expect(ids.every((id) => e.getSnapshot().notes.has(id))).toBe(true)
    expect(getNote).not.toHaveBeenCalled()
  })

  it('leaves a note with local edits alone', async () => {
    const e = newEngine()
    await e.start()
    const n = { ...emptyNote(), title: 'v1' }
    e.upsert(n, { immediate: true })
    await settle(e)
    await backdatedEdit(n.id, 'theirs')
    server.mode = 'offline'
    e.update(n.id, { title: 'mine, not sent yet' }, { immediate: true })
    await settle(e)
    server.mode = 'up'
    // The repair must not overwrite the unsent edit; the push merges or makes a conflict copy instead.
    await e.sync({ reconcile: true })
    await settle(e)
    const titles = [...e.getSnapshot().notes.values()].map((x) => x.title)
    expect(titles.some((t) => t.startsWith('mine, not sent yet'))).toBe(true)
    expect(titles).toContain('theirs')
  })
})

describe('deleting forever and attachments', () => {
  const IMG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

  /** A note in the trash, saved on the server. */
  async function trashedNote(e: NoteSync, title = 'old') {
    const n = { ...emptyNote(), title, body: `![x](/api/blobs/${IMG})`, trashedAt: 5 }
    e.upsert(n, { immediate: true })
    await settle(e)
    expect(server.rows.get(n.id)?.trashedAt).not.toBeNull()
    return n.id
  }

  it('frees a note’s attachments only once the server confirms the delete', async () => {
    const e = newEngine()
    await e.start()
    const id = await trashedNote(e)
    server.mode = 'offline'
    await e.destroy(id, { blobs: [IMG] })
    await settle(e)
    expect(freed).toEqual([])

    // Still queued after a restart, with what to free.
    server.mode = 'up'
    const again = newEngine()
    await again.start()
    await settle(again)
    expect(server.rows.has(id)).toBe(false)
    expect(freed).toEqual([[IMG]])
  })

  it('keeps the attachments, and the note, when another device restored it first', async () => {
    const e = newEngine()
    await e.start()
    const id = await trashedNote(e)
    server.mode = 'offline'
    await e.destroy(id, { blobs: [IMG] })
    // Meanwhile another device takes it out of the trash.
    const cur = server.rows.get(id)!
    server.rows.set(id, { ...cur, trashedAt: null, version: cur.version + 1, updatedAt: ++server.clock })
    server.mode = 'up'
    await e.sync()
    await settle(e)
    expect(freed).toEqual([])
    expect(server.rows.has(id)).toBe(true)
    expect(e.getSnapshot().notes.get(id)?.trashedAt).toBeNull()
  })

  it('does not let an edit that conflicts in flight undo a delete forever', async () => {
    const e = newEngine()
    await e.start()
    const id = await trashedNote(e)
    // An edit is on its way when another device changes the note: it will come back 409.
    let release!: () => void
    server.gate = new Promise((r) => (release = r))
    e.update(id, { title: 'edited here' }, { immediate: true })
    await until(async () => server.puts >= 2)
    await remoteEdit(id, 'edited there')
    await e.destroy(id, { blobs: [IMG] })
    server.gate = null
    release()
    await settle(e)
    expect(e.getSnapshot().notes.has(id)).toBe(false)
    expect(server.rows.has(id)).toBe(false)
    expect(freed).toEqual([[IMG]])
  })
})

describe('changes the server refuses', () => {
  /** A note saved on the server, open on one device. */
  async function savedNote(title = 'orig') {
    const e = newEngine()
    await e.start()
    const n = { ...emptyNote(), title }
    e.upsert(n, { immediate: true })
    await settle(e)
    expect(server.rows.get(n.id)?.version).toBe(1)
    return { e, id: n.id }
  }

  it('keeps a refused change on the device instead of dropping it', async () => {
    const { e, id } = await savedNote()
    server.refuse = 403
    e.update(id, { title: 'mine' }, { immediate: true })
    await settle(e)
    expect(events).toContain('rejected')
    expect(e.getSnapshot().status.rejected).toEqual([{ id, reason: 'refused', status: 403 }])
    expect(e.getSnapshot().status.pending).toBe(0) // not "saving": it won't go by itself
    expect(await titleOf(server.rows.get(id)!)).toBe('orig')

    // Another device's edit must not overwrite it, here or after a restart.
    await remoteEdit(id, 'theirs')
    await e.sync({ reconcile: true })
    expect(e.getSnapshot().notes.get(id)?.title).toBe('mine')
    e.stop()
    const again = newEngine()
    await again.start()
    expect(again.getSnapshot().notes.get(id)?.title).toBe('mine')
    expect(again.getSnapshot().status.rejected).toEqual([{ id, reason: 'refused', status: 403 }])
  })

  it('does not retry a refused change on its own, but does on Try again', async () => {
    const { e, id } = await savedNote()
    server.refuse = 403
    e.update(id, { title: 'mine' }, { immediate: true })
    await settle(e)
    const puts = server.puts
    e.retry()
    await settle(e)
    expect(server.puts).toBe(puts)

    server.refuse = null
    await e.retryRejected()
    await settle(e)
    expect(await titleOf(server.rows.get(id)!)).toBe('mine')
    expect(e.getSnapshot().status.rejected).toEqual([])
  })

  it('tries again when the note is edited', async () => {
    const { e, id } = await savedNote()
    server.refuse = 403
    e.update(id, { title: 'mine' }, { immediate: true })
    await settle(e)
    server.refuse = null
    e.update(id, { title: 'mine, edited' }, { immediate: true })
    await settle(e)
    expect(await titleOf(server.rows.get(id)!)).toBe('mine, edited')
    expect(e.getSnapshot().status.rejected).toEqual([])
  })

  it('holds back a note too large to save, without sending it', async () => {
    const { e, id } = await savedNote()
    const puts = server.puts
    e.update(id, { body: 'x'.repeat(400 * 1024) }, { immediate: true })
    await settle(e)
    expect(server.puts).toBe(puts)
    expect(e.getSnapshot().status.rejected).toEqual([{ id, reason: 'too_large' }])
    expect(e.getSnapshot().notes.get(id)?.body).toHaveLength(400 * 1024)

    // Shortened, it saves.
    e.update(id, { body: 'short' }, { immediate: true })
    await settle(e)
    expect(e.getSnapshot().status.rejected).toEqual([])
    expect((await decryptNote(dek, id, server.rows.get(id)!.ciphertext, server.rows.get(id)!.iv)).body).toBe('short')
  })

  it('says nothing in a toast for a note too large to save: the editor and the banner do (SAVE-01)', async () => {
    const { e, id } = await savedNote()
    events.length = 0
    e.update(id, { body: 'x'.repeat(400 * 1024) }, { immediate: true })
    await settle(e)
    expect(events).not.toContain('rejected')
    expect(e.getSnapshot().status.rejected).toEqual([{ id, reason: 'too_large' }])
  })

  it('trashes a saved note that grew too large: the server copy goes to the trash, the banner clears (SAVE-01)', async () => {
    const { e, id } = await savedNote('keep me')
    e.update(id, { body: 'x'.repeat(400 * 1024) }, { immediate: true })
    await settle(e)
    expect(e.getSnapshot().status.rejected).toHaveLength(1)
    e.update(id, { trashedAt: Date.now() }, { immediate: true })
    await settle(e)
    const row = server.rows.get(id)!
    expect(row.trashedAt).not.toBeNull()
    // The server keeps the text it last accepted.
    expect(await titleOf(row)).toBe('keep me')
    expect(e.getSnapshot().status.rejected).toEqual([])
    expect(e.getSnapshot().status.pending).toBe(0)
  })

  it('trashes a never-saved note that is too large without sending it (SAVE-01)', async () => {
    const e = newEngine()
    await e.start()
    const n = { ...emptyNote(), title: 'huge', body: 'x'.repeat(400 * 1024) }
    const puts = server.puts
    e.upsert(n, { immediate: true })
    await settle(e)
    expect(e.getSnapshot().status.rejected).toHaveLength(1)
    e.update(n.id, { trashedAt: Date.now() }, { immediate: true })
    await settle(e)
    expect(server.puts).toBe(puts)
    expect(server.rows.has(n.id)).toBe(false)
    expect(e.getSnapshot().status.rejected).toEqual([])
    expect(e.getSnapshot().notes.get(n.id)?.trashedAt).toBeTruthy()
  })

  it('undoes a refused change: the saved version comes back', async () => {
    const { e, id } = await savedNote()
    server.refuse = 403
    e.update(id, { title: 'mine' }, { immediate: true })
    await settle(e)
    await remoteEdit(id, 'theirs')
    await e.discardRejected(id)
    await settle(e)
    expect(e.getSnapshot().status.rejected).toEqual([])
    expect(e.getSnapshot().notes.get(id)?.title).toBe('theirs')
  })

  it('undoing a refused new note removes it', async () => {
    const e = newEngine()
    await e.start()
    server.refuse = 403
    const n = { ...emptyNote(), title: 'never saved' }
    e.upsert(n, { immediate: true })
    await settle(e)
    expect(e.getSnapshot().status.rejected.map((r) => r.id)).toEqual([n.id])
    await e.discardRejected(n.id)
    expect(e.getSnapshot().notes.has(n.id)).toBe(false)
    expect(e.getSnapshot().status.rejected).toEqual([])
  })
})

describe('sign-out wipe', () => {
  it('deletes the device cache: notes, unsynced changes and vault keys', async () => {
    const name = `wipe-${++dbCount}`
    const local = createLocalStore(name)
    await local.setMeta({ email: 'a@example.com', hasVault: true })
    await local.putOutbox({ id: 'n1', kind: 'delete', seq: 1 })
    await local.putNotes([{ id: 'n1', ciphertext: 'x', iv: 'y', pinned: false, archived: false, trashedAt: null, position: 0, version: 1, updatedAt: 1 } as EncryptedNote])

    await local.destroy()

    // Writes after the wipe are dropped, not stored again.
    await local.putOutbox({ id: 'n2', kind: 'delete', seq: 2 })
    expect(await local.allOutbox()).toEqual([])
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(name)

    const reopened = createLocalStore(name)
    expect(await reopened.getMeta()).toBeNull()
    expect(await reopened.allNotes()).toEqual([])
    expect(await reopened.allOutbox()).toEqual([])
  })
})

describe('fields from a newer app version', () => {
  const extra = { future: { kind: 'checklist', items: [1, 2] } }
  const readServer = async (id: string) => {
    const row = server.rows.get(id)!
    return decryptNote(dek, id, row.ciphertext, row.iv)
  }
  const seed = async (title: string) => {
    const note = emptyNote()
    const { ciphertext, iv } = await encryptNote(dek, note.id, { title, body: 'milk', color: 'default', labels: [], extra })
    await server.putNote(note.id, { ciphertext, iv, pinned: false, archived: false, trashedAt: null, position: 1, baseVersion: 0 })
    return note.id
  }

  it('keeps them through an edit, a reload from the device cache and a copy', async () => {
    const id = await seed('Old')
    const a = newEngine()
    await a.start()
    await settle(a)
    a.update(id, { title: 'New' }, { immediate: true })
    await settle(a)
    expect(await readServer(id)).toMatchObject({ title: 'New', extra })
    await until(async () => (await store.allOutbox()).length === 0)
    a.stop()

    // Reload offline: the note comes from the device cache and is edited again.
    server.mode = 'offline'
    const b = newEngine()
    await b.start()
    expect(b.getSnapshot().notes.get(id)?.extra).toEqual(extra)
    b.update(id, { title: 'Newer' }, { immediate: true })
    await settle(b)
    server.mode = 'up'
    await b.sync()
    await settle(b)
    expect(await readServer(id)).toMatchObject({ title: 'Newer', extra })
    b.stop()
  })

  it('keeps a change made elsewhere when both devices edited the note', async () => {
    const id = await seed('Groceries')
    const e = newEngine()
    await e.start()
    await settle(e)
    server.mode = 'offline'
    e.update(id, { title: 'Groceries – Saturday' }, { immediate: true })
    await settle(e)
    // The newer app changes only its own field meanwhile.
    server.mode = 'up'
    const cur = server.rows.get(id)!
    const changed = { future: { kind: 'checklist', items: [1, 2, 3] } }
    const { ciphertext, iv } = await encryptNote(dek, id, { title: 'Groceries', body: 'milk', color: 'default', labels: [], extra: changed })
    await server.putNote(id, { ciphertext, iv, pinned: false, archived: false, trashedAt: null, position: 1, baseVersion: cur.version })

    await e.sync({ reconcile: true })
    await settle(e)
    expect(await readServer(id)).toMatchObject({ title: 'Groceries – Saturday', extra: changed })
    e.stop()
  })
})

describe('keeping earlier versions (keep on a save)', () => {
  async function saved(e: NoteSync, over: Partial<ReturnType<typeof emptyNote>> = {}) {
    const note = { ...emptyNote(), title: 'Plan', body: 'one', ...over }
    e.upsert(note, { immediate: true })
    await settle(e)
    server.keeps.length = 0
    return note
  }

  it('is asked for when the text changes, not for a pin, a color or a label, nor on a create', async () => {
    const e = newEngine()
    await e.start()
    const note = { ...emptyNote(), title: 'Plan', body: 'one' }
    e.upsert(note, { immediate: true })
    await settle(e)
    expect(server.keeps).toEqual([false])
    for (const patch of [{ pinned: true }, { color: 'yellow' as const }, { labels: ['home'] }]) {
      e.update(note.id, patch, { immediate: true })
      await settle(e)
    }
    expect(server.keeps).toEqual([false, false, false, false])
    e.update(note.id, { body: 'two' }, { immediate: true })
    await settle(e)
    e.update(note.id, { title: 'Plan B' }, { immediate: true })
    await settle(e)
    expect(server.keeps).toEqual([false, false, false, false, true, true])
  })

  it('is not asked for by bookmarks or folders', async () => {
    const e = newEngine()
    await e.start()
    const bookmark = newBookmark({ url: 'https://example.com', title: 'Example' })
    const folder = newCategory('Work')
    e.upsert(bookmark, { immediate: true })
    e.upsert(folder, { immediate: true })
    await settle(e)
    e.update(bookmark.id, { title: 'Example site', body: 'notes' }, { immediate: true })
    e.update(folder.id, { title: 'Work stuff' }, { immediate: true })
    await settle(e)
    expect(server.keeps).toEqual([false, false, false, false])
  })

  it('is sent once for a text edit and a pin queued together offline', async () => {
    const e = newEngine()
    await e.start()
    const note = await saved(e)
    server.mode = 'offline'
    e.update(note.id, { body: 'two' }, { immediate: true })
    await settle(e)
    e.update(note.id, { pinned: true }, { immediate: true })
    await settle(e)
    server.mode = 'up'
    await settle(e)
    expect(server.keeps).toEqual([true])
    expect(server.rows.get(note.id)!.pinned).toBe(true)
  })

  it('is not asked for when the text is typed and put back before it is saved', async () => {
    const e = newEngine()
    await e.start()
    const note = await saved(e)
    e.update(note.id, { body: 'one!' })
    e.update(note.id, { body: 'one' })
    e.flushDirty(note.id)
    await settle(e)
    expect(server.keeps).toEqual([false])
  })

  it('is asked for by the resend after a merged conflict', async () => {
    const e = newEngine()
    await e.start()
    const note = await saved(e, { body: 'a\nb\nc' })
    server.mode = 'offline'
    e.update(note.id, { body: 'a\nb\nc\nd' }, { immediate: true })
    await settle(e)
    server.mode = 'up'
    await remoteEditBody(note.id, 'Plan', 'A\nb\nc')
    server.keeps.length = 0
    await e.sync({ reconcile: true })
    await settle(e)
    expect(events).toEqual(['merged'])
    // The first send loses the conflict; the merged resend keeps the other device's copy.
    expect(server.keeps).toEqual([true, true])
    expect((await decryptNote(dek, note.id, server.rows.get(note.id)!.ciphertext, server.rows.get(note.id)!.iv)).body).toBe('A\nb\nc\nd')
  })
})

describe('links between imported notes', () => {
  const linkedEngine = () => new NoteSync(dek, server, store, { ...hooks, noteHref: (id: string) => `/notes/note/${id}` })
  const md = (sourcePath: string, title: string, body: string): ParsedNote => ({
    title, body, color: 'default', labels: [], pinned: false, archived: false, modifiedAt: 1, sourcePath,
  })
  const byTitle = (e: NoteSync, title: string) => [...e.getSnapshot().notes.values()].find((n) => n.title === title)!

  it('imports two notes that link to each other with working links, and nothing the second time', async () => {
    const e = linkedEngine()
    await e.start()
    const files = () => [md('Vault/Trip plan.md', 'Trip plan', 'Packing: [[Packing list]]'), md('Vault/Lists/Packing list.md', 'Packing list', 'For the [trip](../Trip%20plan.md)')]
    expect(await e.importMany(files())).toMatchObject({ created: 2, duplicates: 0 })
    const trip = byTitle(e, 'Trip plan')
    const packing = byTitle(e, 'Packing list')
    expect(trip.body).toBe(`Packing: [Packing list](/notes/note/${packing.id})`)
    expect(packing.body).toBe(`For the [trip](/notes/note/${trip.id})`)
    // What reached the server is the same note, with its link.
    const row = server.rows.get(trip.id)!
    expect((await decryptNote(dek, row.id, row.ciphertext, row.iv)).body).toBe(trip.body)

    expect(await e.importMany(files())).toMatchObject({ created: 0, queued: 0, duplicates: 2 })
    expect(e.getSnapshot().notes.size).toBe(2)
  })

  it('points a link at the note already here when its target was a duplicate', async () => {
    const e = linkedEngine()
    await e.start()
    expect(await e.importMany([md('A/Recipes.md', 'Recipes', 'Soups and more')])).toMatchObject({ created: 1 })
    const existing = byTitle(e, 'Recipes')
    expect(await e.importMany([md('B/Recipes.md', 'Recipes', 'Soups and more'), md('B/Menu.md', 'Menu', 'From [[Recipes|my recipes]]')])).toMatchObject({ created: 1, duplicates: 1 })
    expect(byTitle(e, 'Menu').body).toBe(`From [my recipes](/notes/note/${existing.id})`)
  })

  it('keeps the links of a restored backup, whose notes get new ids', async () => {
    const e = linkedEngine()
    await e.start()
    const oldA = '11111111-2222-4333-8444-555555555555'
    const oldB = '22222222-2222-4333-8444-555555555555'
    const backup = [md(oldA, 'A', `To [B](/notes/note/${oldB})`), md(oldB, 'B', `To [A](/archive/note/${oldA})`)]
    expect(await e.importMany(backup)).toMatchObject({ created: 2 })
    const a = byTitle(e, 'A')
    const b = byTitle(e, 'B')
    expect([a.id, b.id]).not.toContain(oldA)
    expect(a.body).toBe(`To [B](/notes/note/${b.id})`)
    expect(b.body).toBe(`To [A](/notes/note/${a.id})`)
    // Restoring the same backup again adds nothing, though the ids in the links differ.
    expect(await e.importMany(backup)).toMatchObject({ created: 0, duplicates: 2 })
  })
})

describe('editedAt (Sort: Last edited)', () => {
  it('moves when the title, text or labels change, and never for a pin, a move or an older copy', async () => {
    const e = newEngine()
    await e.start()
    const note = { ...emptyNote(), title: 'Groceries' }
    e.upsert(note, { immediate: true })
    expect(e.getSnapshot().notes.get(note.id)!.editedAt).toBeUndefined()
    e.update(note.id, { body: 'milk' }, { immediate: true })
    const edited = e.getSnapshot().notes.get(note.id)!.editedAt!
    expect(edited).toBeGreaterThan(0)
    await new Promise((r) => setTimeout(r, 5))
    e.update(note.id, { pinned: true, position: 99 }, { immediate: true })
    expect(e.getSnapshot().notes.get(note.id)!.editedAt).toBe(edited)
    // An editor's copy from before the edit doesn't take the time back.
    e.upsert({ ...note, body: 'milk', pinned: false }, { immediate: true })
    expect(e.getSnapshot().notes.get(note.id)!.editedAt).toBe(edited)
    e.update(note.id, { labels: ['home'] }, { immediate: true })
    expect(e.getSnapshot().notes.get(note.id)!.editedAt).toBeGreaterThan(edited)
    await settle(e)
    const row = server.rows.get(note.id)!
    expect((await decryptNote(dek, note.id, row.ciphertext, row.iv)).editedAt).toBe(e.getSnapshot().notes.get(note.id)!.editedAt)
    e.stop()
  })
})
