import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { dailyRevisions } from '../worker/revisions'
import { generateToken, hashToken } from '../worker/tokens'
import {
  createIdentity,
  createSpaceKey,
  decryptSpaceItem,
  encryptSpaceItem,
  encryptSpaceMeta,
  openPreviousKey,
  sealPreviousKey,
  unwrapSpaceKey,
  wrapSpaceKey,
  type Identity,
} from '../packages/client/src/keys'
import type { EncryptedNote, NoteRevision, NoteRevisionInfo, SpaceInfo, SpaceKeyLink, StorageInfo } from '../shared/types'
import { sqliteD1 } from './helpers/d1'
import { memoryR2 } from './helpers/r2'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const ME = 'me@example.com'
const DAY = 24 * 60 * 60 * 1000
const MB = 1024 * 1024
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as never
const b64 = (s: string) => btoa(s)
const note = (text: string, over: Record<string, unknown> = {}) => ({ ciphertext: b64(text), iv: 'aXZpdml2aXZpdml2', pinned: false, archived: false, trashedAt: null, position: 5, ...over })

function setup(opts: { quotaMb?: string; bucket?: boolean } = {}) {
  const db = sqliteD1()
  const bucket = opts.bucket ? memoryR2() : undefined
  const env = (user: string) =>
    ({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, UPDATE_CHECK_REPO: 'off', DB: db, ATTACHMENTS: bucket, MAX_STORAGE_MB_PER_USER: opts.quotaMb }) as never
  const as =
    (user: string) =>
    async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await worker.fetch(
        new Request(`http://localhost/api${path}`, {
          method,
          headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        }) as never,
        env(user),
        ctx,
      )
      return { status: res.status, body: (res.status === 204 ? null : await res.json().catch(() => null)) as any }
    }
  const call = as(ME)
  /** Make every kept version look older than the spacing. */
  const backdate = (ms = 6 * 60 * 1000) => {
    db.sqlite.prepare('UPDATE note_revisions SET created_at = created_at - ?').run(ms)
    db.sqlite.prepare('UPDATE space_item_revisions SET created_at = created_at - ?').run(ms)
  }
  const usage = (user = ME) => (db.sqlite.prepare('SELECT revision_bytes FROM storage_usage WHERE user_id = ?').get(user) as { revision_bytes: number } | undefined)?.revision_bytes ?? 0
  return { db, sqlite: db.sqlite, call, as, backdate, usage, env }
}

/** Create a note, then save it `edits.length` times with `keep`, crossing the spacing each time. */
async function history(s: ReturnType<typeof setup>, n: number, edits: string[], base = '/notes') {
  let v = (await s.call('PUT', `${base}/${id(n)}`, { ...note('v1'), baseVersion: 0 })).body.version as number
  for (const text of edits) {
    s.backdate()
    v = (await s.call('PUT', `${base}/${id(n)}`, { ...note(text), baseVersion: v, keep: true })).body.version
  }
  return v
}

describe('version history: keeping a version on save', () => {
  it('keeps the copy a text save replaces, as it was; a pin or a create keeps nothing', async () => {
    const s = setup()
    const made = (await s.call('PUT', `/notes/${id(1)}`, { ...note('first'), baseVersion: 0, keep: true })).body as EncryptedNote
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toEqual([])

    // A pin: no keep, nothing kept.
    const pinned = (await s.call('PUT', `/notes/${id(1)}`, { ...note('first', { pinned: true }), baseVersion: 1 })).body as EncryptedNote
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toEqual([])

    const saved = await s.call('PUT', `/notes/${id(1)}`, { ...note('second'), baseVersion: 2, keep: true })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ version: 3, ciphertext: b64('second') })
    const list = (await s.call('GET', `/notes/${id(1)}/revisions`)).body as NoteRevisionInfo[]
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ version: 2, savedAt: pinned.updatedAt, size: b64('first').length + 16 })
    expect(made.version).toBe(1)
    const got = (await s.call('GET', `/notes/${id(1)}/revisions/2`)).body as NoteRevision
    expect(got).toMatchObject({ version: 2, ciphertext: b64('first'), iv: 'aXZpdml2aXZpdml2' })
    // Anything but `true` is no keep, not a bad request.
    s.backdate()
    expect((await s.call('PUT', `/notes/${id(1)}`, { ...note('third'), baseVersion: 3, keep: 'yes' })).status).toBe(200)
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toHaveLength(1)
  })

  it('keeps at most one every 5 minutes', async () => {
    const s = setup()
    await s.call('PUT', `/notes/${id(1)}`, { ...note('a'), baseVersion: 0 })
    await s.call('PUT', `/notes/${id(1)}`, { ...note('b'), baseVersion: 1, keep: true })
    await s.call('PUT', `/notes/${id(1)}`, { ...note('c'), baseVersion: 2, keep: true })
    expect(((await s.call('GET', `/notes/${id(1)}/revisions`)).body as NoteRevisionInfo[]).map((r) => r.version)).toEqual([1])
    s.backdate()
    await s.call('PUT', `/notes/${id(1)}`, { ...note('d'), baseVersion: 3, keep: true })
    expect(((await s.call('GET', `/notes/${id(1)}/revisions`)).body as NoteRevisionInfo[]).map((r) => r.version)).toEqual([3, 1])
  })

  it('keeps nothing for a save that loses a conflict', async () => {
    const s = setup()
    await s.call('PUT', `/notes/${id(1)}`, { ...note('a'), baseVersion: 0 })
    await s.call('PUT', `/notes/${id(1)}`, { ...note('b'), baseVersion: 1 })
    const lost = await s.call('PUT', `/notes/${id(1)}`, { ...note('c'), baseVersion: 1, keep: true })
    expect(lost.status).toBe(409)
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toEqual([])
    expect(s.usage()).toBe(0)
  })
})

describe('version history: the routes', () => {
  it('list newest first without ciphertext, get, delete one and all; nobody else sees them', async () => {
    const s = setup()
    await history(s, 1, ['b', 'c', 'd'])
    const list = (await s.call('GET', `/notes/${id(1)}/revisions`)).body as NoteRevisionInfo[]
    expect(list.map((r) => r.version)).toEqual([3, 2, 1])
    expect(list.every((r) => !('ciphertext' in r) && r.keptAt > 0)).toBe(true)
    expect((await s.call('GET', `/notes/${id(1)}/revisions/9`)).status).toBe(404)
    expect((await s.call('GET', `/notes/${id(1)}/revisions/0`)).status).toBe(400)
    expect((await s.call('GET', `/notes/${id(1)}/revisions/x`)).status).toBe(400)

    const other = s.as('other@example.com')
    expect((await other('GET', `/notes/${id(1)}/revisions`)).body).toEqual([])
    expect((await other('GET', `/notes/${id(1)}/revisions/2`)).status).toBe(404)
    expect((await other('DELETE', `/notes/${id(1)}/revisions/2`)).status).toBe(404)
    expect((await other('POST', `/notes/${id(1)}/revisions`, { version: 4 })).status).toBe(404)

    expect((await s.call('DELETE', `/notes/${id(1)}/revisions/2`)).status).toBe(204)
    expect((await s.call('DELETE', `/notes/${id(1)}/revisions/2`)).status).toBe(404)
    expect(((await s.call('GET', `/notes/${id(1)}/revisions`)).body as NoteRevisionInfo[]).map((r) => r.version)).toEqual([3, 1])
    expect((await s.call('DELETE', `/notes/${id(1)}/revisions`)).status).toBe(204)
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toEqual([])
  })

  it('are refused to an API token, whose saves still keep versions', async () => {
    const s = setup()
    const token = generateToken()
    s.sqlite
      .prepare('INSERT INTO api_tokens (id, user_id, name, prefix, hash, scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id(99), ME, 'cli', token.slice(0, 8), await hashToken(token), 'write', Date.now())
    const auth = { Authorization: `Bearer ${token}` }
    await s.call('PUT', `/notes/${id(1)}`, { ...note('a'), baseVersion: 0 })
    expect((await s.call('PUT', `/v1/notes/${id(1)}`, { ...note('b'), baseVersion: 1, keep: true }, auth)).status).toBe(200)
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toHaveLength(1)
    for (const [method, path, body] of [
      ['GET', `/v1/notes/${id(1)}/revisions`],
      ['POST', `/v1/notes/${id(1)}/revisions`, { version: 2 }],
      ['GET', `/v1/notes/${id(1)}/revisions/1`],
      ['DELETE', `/v1/notes/${id(1)}/revisions/1`],
      ['DELETE', `/v1/notes/${id(1)}/revisions`],
    ] as const) {
      expect((await s.call(method, path, body, auth)).status, `${method} ${path}`).toBe(403)
    }
  })

  it('keep now: 201, then 200, 409 at another version, 404 without a note, whatever the spacing', async () => {
    const s = setup()
    await s.call('PUT', `/notes/${id(1)}`, { ...note('a'), baseVersion: 0 })
    await s.call('PUT', `/notes/${id(1)}`, { ...note('b'), baseVersion: 1, keep: true }) // keeps 1 just now
    const kept = await s.call('POST', `/notes/${id(1)}/revisions`, { version: 2 })
    expect(kept.status).toBe(201)
    expect(kept.body).toMatchObject({ version: 2, ciphertext: b64('b') })
    expect((await s.call('POST', `/notes/${id(1)}/revisions`, { version: 2 })).status).toBe(200)
    expect((await s.call('POST', `/notes/${id(1)}/revisions`, { version: 5 })).status).toBe(409)
    expect((await s.call('POST', `/notes/${id(2)}/revisions`, { version: 1 })).status).toBe(404)
    expect((await s.call('POST', `/notes/${id(1)}/revisions`, { version: 'x' })).status).toBe(400)
    expect(((await s.call('GET', `/notes/${id(1)}/revisions`)).body as NoteRevisionInfo[]).map((r) => r.version)).toEqual([2, 1])
  })
})

describe('version history: where versions go', () => {
  it('with the note, deleted forever or purged from the trash', async () => {
    const s = setup()
    const v = await history(s, 1, ['b', 'c'])
    await history(s, 2, ['b'])
    expect(s.usage()).toBeGreaterThan(0)
    await s.call('PUT', `/notes/${id(1)}`, { ...note('c', { trashedAt: 1 }), baseVersion: v })
    expect((await s.call('DELETE', `/notes/${id(1)}`)).status).toBe(204)
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toEqual([])
    const left = s.usage()
    expect(left).toBe(b64('v1').length + 16)

    // The daily purge: note 2 has been in the trash for 31 days.
    await s.call('PUT', `/notes/${id(2)}`, { ...note('b', { trashedAt: 1 }), baseVersion: 2 })
    s.sqlite.prepare('UPDATE notes SET trashed_at = ? WHERE id = ?').run(Date.now() - 31 * DAY, id(2))
    await worker.scheduled({ cron: '0 3 * * *' } as never, s.env(ME), ctx)
    expect((await s.call('GET', `/notes/${id(2)}`)).status).toBe(404)
    expect(s.sqlite.prepare('SELECT COUNT(*) AS n FROM note_revisions').get()).toEqual({ n: 0 })
    expect(s.usage()).toBe(0) // the recount after
  })

  it('are kept apart in Protected, and go when a note moves in or out', async () => {
    const s = setup()
    const v = await history(s, 1, ['b'])
    const pv = await history(s, 2, ['b'], '/protected')
    expect((await s.call('GET', `/protected/${id(1)}/revisions`)).body).toEqual([])
    expect((await s.call('GET', `/notes/${id(2)}/revisions`)).body).toEqual([])
    expect((await s.call('GET', `/protected/${id(2)}/revisions`)).body).toHaveLength(1)

    // A move that conflicts deletes nothing.
    const move = (to: string, n: number, baseVersion: number) => s.call('POST', '/protected/move', { id: id(n), to, baseVersion, ciphertext: b64('moved'), iv: 'aXZpdml2aXZpdml2' })
    expect((await move('protected', 1, v + 5)).status).toBe(409)
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toHaveLength(1)

    expect((await move('protected', 1, v)).status).toBe(200)
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toEqual([])
    expect((await s.call('GET', `/protected/${id(1)}/revisions`)).body).toEqual([])
    expect((await move('notes', 2, pv)).status).toBe(200)
    expect((await s.call('GET', `/protected/${id(2)}/revisions`)).body).toEqual([])
    expect(s.sqlite.prepare('SELECT COUNT(*) AS n FROM note_revisions').get()).toEqual({ n: 0 })
    expect(s.usage()).toBe(0)
  })
})

// ---------------------------------------------------------------- shared notebooks

const SPACE = '7d4e2f10-3c5b-4a6d-8e9f-0a1b2c3d4e5f'
const ITEM = '11111111-2222-4333-8444-555555555555'
const dek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
const shared = (title: string) => ({ title, body: `${title} body`, color: 'default' as const, labels: [] })

async function family() {
  const s = setup()
  const person = async (email: string) => {
    const call = s.as(email)
    const ident: Identity = await createIdentity(await dek())
    expect((await call('PUT', '/keys/me', { publicKey: ident.publicKey, wrappedPrivate: ident.wrappedPrivate })).status).toBe(201)
    return { email, call, id: ident }
  }
  const alice = await person('alice@example.com')
  const bob = await person('bob@example.com')
  const carol = await person('carol@example.com')
  const v1 = await createSpaceKey()
  const meta = await encryptSpaceMeta(v1.key, SPACE, { name: 'Family' })
  expect((await alice.call('POST', '/spaces', { id: SPACE, meta, wrappedKey: await wrapSpaceKey(v1.raw, SPACE, 1, alice.email, alice.id.publicKey) })).status).toBe(201)
  for (const [who, role] of [
    [bob, 'editor'],
    [carol, 'viewer'],
  ] as const) {
    const r = await alice.call('POST', `/spaces/${SPACE}/members`, { email: who.email, role, keyVersion: 1, wrappedKey: await wrapSpaceKey(v1.raw, SPACE, 1, who.email, who.id.publicKey) })
    expect(r.status).toBe(201)
  }
  const base = `/spaces/${SPACE}/items/${ITEM}`
  const put = async (who: { call: typeof alice.call }, key: CryptoKey, title: string, baseVersion: number, keyVersion = 1, keep = true) =>
    who.call('PUT', base, { ...(await encryptSpaceItem(key, SPACE, ITEM, shared(title))), keyVersion, baseVersion, trashedAt: null, ...(keep && { keep: true }) })
  return { s, alice, bob, carol, v1, meta, base, put }
}

describe('version history in a shared notebook', () => {
  it('records who saved each and charges whoever kept it; viewers read, strangers see nothing', async () => {
    const { s, alice, bob, carol, v1, base, put } = await family()
    expect((await put(alice, v1.key, 'Groceries', 0)).status).toBe(200)
    expect((await put(bob, v1.key, 'Groceries and milk', 1)).status).toBe(200)
    const list = (await carol.call('GET', `${base}/revisions`)).body as NoteRevisionInfo[]
    expect(list).toEqual([expect.objectContaining({ version: 1, savedBy: 'alice@example.com', keyVersion: 1 })])
    expect(s.usage('bob@example.com')).toBe(list[0].size)
    expect(s.usage('alice@example.com')).toBe(0)

    const got = (await carol.call('GET', `${base}/revisions/1`)).body as NoteRevision
    expect(await decryptSpaceItem(v1.key, SPACE, ITEM, got.ciphertext, got.iv)).toMatchObject({ title: 'Groceries' })
    expect((await carol.call('POST', `${base}/revisions`, { version: 2 })).status).toBe(403)
    expect((await carol.call('DELETE', `${base}/revisions/1`)).status).toBe(403)
    expect((await carol.call('DELETE', `${base}/revisions`)).status).toBe(403)

    const dave = s.as('dave@example.com')
    for (const [m, p] of [
      ['GET', `${base}/revisions`],
      ['GET', `${base}/revisions/1`],
      ['POST', `${base}/revisions`],
      ['DELETE', `${base}/revisions/1`],
      ['DELETE', `${base}/revisions`],
    ] as const) {
      expect((await dave(m, p, m === 'POST' ? { version: 2 } : undefined)).status, `${m} ${p}`).toBe(404)
    }

    // Keep now ignores the spacing; then delete one, and everything.
    expect((await alice.call('POST', `${base}/revisions`, { version: 2 })).status).toBe(201)
    expect((await alice.call('POST', `${base}/revisions`, { version: 2 })).status).toBe(200)
    expect((await alice.call('POST', `${base}/revisions`, { version: 3 })).status).toBe(409)
    expect(s.usage('alice@example.com')).toBeGreaterThan(0)
    expect((await bob.call('DELETE', `${base}/revisions/1`)).status).toBe(204)
    expect(s.usage('bob@example.com')).toBe(0)
    expect((await bob.call('DELETE', `${base}/revisions`)).status).toBe(204)
    expect(s.usage('alice@example.com')).toBe(0)
    expect((await bob.call('GET', `${base}/revisions`)).body).toEqual([])
  })

  it('a viewer or a save under an old key keeps nothing; after a rotation old versions still open', async () => {
    const { s, alice, bob, carol, v1, base, put } = await family()
    await put(alice, v1.key, 'Before', 0)
    expect((await put(carol, v1.key, 'Viewer', 1)).status).toBe(403)
    expect((await carol.call('GET', `${base}/revisions`)).body).toEqual([])

    const v2 = await createSpaceKey()
    const keys = [alice, carol].map(async (p) => ({ email: p.email, wrappedKey: await wrapSpaceKey(v2.raw, SPACE, 2, p.email, p.id.publicKey) }))
    const rotated = await alice.call('POST', `/spaces/${SPACE}/rotate`, {
      keyVersion: 2,
      meta: await encryptSpaceMeta(v2.key, SPACE, { name: 'Family' }),
      previous: await sealPreviousKey(v2.key, SPACE, 1, v1.raw),
      keys: await Promise.all(keys),
      remove: [bob.email],
    })
    expect(rotated.status).toBe(200)
    expect((await put(alice, v1.key, 'Stale', 1, 1)).status).toBe(409)
    expect((await alice.call('GET', `${base}/revisions`)).body).toEqual([])
    expect((await put(alice, v2.key, 'After', 1, 2)).status).toBe(200)

    const [space] = (await carol.call('GET', '/spaces')).body as SpaceInfo[]
    const now = await unwrapSpaceKey(space.wrappedKey, SPACE, 2, carol.email, carol.id.privateKey)
    const chain = (await carol.call('GET', `/spaces/${SPACE}/keys`)).body as SpaceKeyLink[]
    const was = await openPreviousKey(now.key, SPACE, 1, chain[0].sealed)
    const [info] = (await carol.call('GET', `${base}/revisions`)).body as NoteRevisionInfo[]
    expect(info.keyVersion).toBe(1)
    const got = (await carol.call('GET', `${base}/revisions/${info.version}`)).body as NoteRevision
    expect(await decryptSpaceItem(was.key, SPACE, ITEM, got.ciphertext, got.iv)).toMatchObject({ title: 'Before' })
    expect(s.sqlite.prepare('SELECT COUNT(*) AS n FROM space_item_revisions').get()).toEqual({ n: 1 })
  })

  it('go with the note, and with the notebook', async () => {
    const { s, alice, bob, v1, base, put } = await family()
    await put(alice, v1.key, 'A', 0)
    await put(bob, v1.key, 'B', 1)
    s.backdate()
    await alice.call('PUT', base, { ...(await encryptSpaceItem(v1.key, SPACE, ITEM, shared('B'))), keyVersion: 1, baseVersion: 2, trashedAt: 1, keep: true })
    expect((await alice.call('GET', `${base}/revisions`)).body).toHaveLength(2)
    expect((await bob.call('DELETE', base)).status).toBe(204)
    expect(s.sqlite.prepare('SELECT COUNT(*) AS n FROM space_item_revisions').get()).toEqual({ n: 0 })
    expect(s.usage('alice@example.com')).toBe(0)
    expect(s.usage('bob@example.com')).toBe(0)

    await put(alice, v1.key, 'Again', 0)
    await put(alice, v1.key, 'Again 2', 1)
    expect(s.sqlite.prepare('SELECT COUNT(*) AS n FROM space_item_revisions').get()).toEqual({ n: 1 })
    expect((await alice.call('DELETE', `/spaces/${SPACE}`)).status).toBe(204)
    expect(s.sqlite.prepare('SELECT COUNT(*) AS n FROM space_item_revisions').get()).toEqual({ n: 0 })
  })
})

// ---------------------------------------------------------------- the daily cron

describe('version history: thinning and expiry', () => {
  it('keeps the last day whole, the first kept of each older day, nothing past 90 days, in both tables', async () => {
    const s = setup()
    const now = Date.UTC(2026, 10, 30, 12, 0)
    const at = (daysAgo: number, h: number) => Date.UTC(2026, 10, 30 - daysAgo, h, 0)
    const own = s.sqlite.prepare(
      "INSERT INTO note_revisions (user_id, scope, note_id, note_version, ciphertext, iv, size, saved_at, created_at) VALUES (?, 'notes', ?, ?, 'Y3Q=', 'aXY=', 10, ?, ?)",
    )
    const sp = s.sqlite.prepare(
      "INSERT INTO space_item_revisions (space_id, item_id, item_version, ciphertext, iv, key_version, size, saved_by, kept_by, saved_at, created_at) VALUES (?, ?, ?, 'Y3Q=', 'aXY=', 1, 10, 'a@x', ?, ?, ?)",
    )
    // [version, created_at]
    const rows: [number, number][] = [
      [1, at(100, 9)], // past 90 days
      [2, at(3, 9)], // first of its day
      [3, at(3, 10)],
      [4, at(3, 23)],
      [5, at(2, 1)], // first of the next day
      [6, at(2, 2)],
      [7, at(1, 8)], // yesterday: its day ended only 12 hours ago, so it isn't thinned yet
      [8, at(1, 9)],
      [9, at(0, 11)], // today
      [10, at(0, 11.5)],
    ]
    for (const [v, t] of rows) {
      own.run(ME, id(1), v, t, t)
      sp.run(SPACE, ITEM, v, ME, t, t)
    }
    own.run(ME, id(2), 1, at(3, 12), at(3, 12)) // another note on the same day keeps its own
    await dailyRevisions(s.db as never, now)
    const left = (table: string, col: string, note: string, key: string) =>
      (s.sqlite.prepare(`SELECT ${col} AS v FROM ${table} WHERE ${key} = ? ORDER BY ${col}`).all(note) as { v: number }[]).map((r) => r.v)
    expect(left('note_revisions', 'note_version', id(1), 'note_id')).toEqual([2, 5, 7, 8, 9, 10])
    expect(left('note_revisions', 'note_version', id(2), 'note_id')).toEqual([1])
    expect(left('space_item_revisions', 'item_version', ITEM, 'item_id')).toEqual([2, 5, 7, 8, 9, 10])
    // Counted again: 7 of mine plus 6 shared ones I kept, 10 bytes each.
    expect(s.usage()).toBe(130)

    // A day later, yesterday's day is whole and thinned too; running again changes nothing more.
    await dailyRevisions(s.db as never, now + DAY)
    expect(left('note_revisions', 'note_version', id(1), 'note_id')).toEqual([2, 5, 7, 9, 10])
    await dailyRevisions(s.db as never, now + DAY)
    expect(left('note_revisions', 'note_version', id(1), 'note_id')).toEqual([2, 5, 7, 9, 10])
  })
})

// ---------------------------------------------------------------- storage

describe('version history and storage', () => {
  it('counts toward the limit: uploads are refused over it, saves never', async () => {
    const s = setup({ quotaMb: '1', bucket: true })
    await history(s, 1, ['b'])
    const one = b64('v1').length + 16
    expect(s.usage()).toBe(one)
    expect(((await s.call('GET', '/storage')).body as StorageInfo).versions).toBe(one)

    // Pretend the versions take 2 MB.
    s.sqlite.prepare('UPDATE storage_usage SET revision_bytes = ? WHERE user_id = ?').run(2 * MB, ME)
    const upload = await s.call('POST', '/files', { id: id(50), size: 1000, key: btoa('k'.repeat(60)), header: btoa('h'.repeat(100)) })
    expect(upload.status).toBe(507)
    expect(upload.body.message).toMatch(/earlier versions/)
    s.backdate()
    expect((await s.call('PUT', `/notes/${id(1)}`, { ...note('c'), baseVersion: 2, keep: true })).status).toBe(200)
    expect((await s.call('GET', `/notes/${id(1)}/revisions`)).body).toHaveLength(2)
    expect(s.usage()).toBe(2 * MB + b64('b').length + 16)
    const info = (await s.call('GET', '/storage')).body as StorageInfo
    expect(info.versions).toBe(2 * MB + b64('b').length + 16)
    expect(info.used).toBe(0)

    // Deleting lowers it; the daily recount puts the right number back.
    await s.call('DELETE', `/notes/${id(1)}/revisions/2`)
    expect(s.usage()).toBe(2 * MB)
    await dailyRevisions(s.db as never)
    expect(s.usage()).toBe(one)
    expect((await s.call('POST', '/files', { id: id(50), size: 1000, key: btoa('k'.repeat(60)), header: btoa('h'.repeat(100)) })).status).toBe(201)
  })
})

describe('version history before the migration ran', () => {
  it('saves, deletes, moves and the cron still work', async () => {
    const s = setup()
    s.sqlite.exec('DROP TABLE note_revisions')
    await s.call('PUT', `/notes/${id(1)}`, { ...note('a'), baseVersion: 0 })
    const saved = await s.call('PUT', `/notes/${id(1)}`, { ...note('b'), baseVersion: 1, keep: true })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ version: 2, ciphertext: b64('b') })
    expect((await s.call('POST', '/protected/move', { id: id(1), to: 'protected', baseVersion: 2, ciphertext: b64('m'), iv: 'aXZpdml2aXZpdml2' })).status).toBe(200)
    await s.call('PUT', `/protected/${id(1)}`, { ...note('m', { trashedAt: 1 }), baseVersion: 1, keep: true })
    expect((await s.call('DELETE', `/protected/${id(1)}`)).status).toBe(204)
    await s.call('PUT', `/notes/${id(2)}`, { ...note('a', { trashedAt: 1 }), baseVersion: 0 })
    s.sqlite.prepare('UPDATE notes SET trashed_at = ?').run(Date.now() - 31 * DAY)
    await worker.scheduled({ cron: '0 3 * * *' } as never, s.env(ME), ctx)
    expect((await s.call('GET', `/notes/${id(2)}`)).status).toBe(404)
  })
})
