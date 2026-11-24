import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { SpaceRoom } from '../worker/roomObject'
import { addEntry, listEntries, purgeNoteUpdates, type LiveScope } from '../worker/spaceLive'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const SPACE = '11111111-2222-4333-8444-555555555555'
const ITEM = '6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a'
const OTHER = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const OWNER = 'alice@example.com'
const EDITOR = 'bob@example.com'
const VIEWER = 'carol@example.com'
const STRANGER = 'dave@example.com'
const IV = btoa('i'.repeat(12))
const sealed = (ct = 'Y2lwaGVy', keyVersion = 1) => ({ keyVersion, iv: IV, ciphertext: ct })
const IN_SPACE: LiveScope = { space: SPACE }
const MINE: LiveScope = { user: OWNER }

function setup() {
  const db = sqliteD1()
  db.sqlite.prepare('INSERT INTO spaces (id, owner_id, meta, key_version, created_at, updated_at) VALUES (?, ?, ?, 1, 1, 1)').run(SPACE, OWNER, 'bWV0YQ==')
  for (const [user, role] of [[OWNER, 'owner'], [EDITOR, 'editor'], [VIEWER, 'viewer']] as const) {
    db.sqlite.prepare('INSERT INTO space_members (space_id, user_id, role, wrapped_key, key_version, added_by, added_at) VALUES (?, ?, ?, ?, 1, ?, 1)').run(SPACE, user, role, 'd3JhcA==', OWNER)
  }
  for (const id of [ITEM, OTHER]) {
    db.sqlite
      .prepare('INSERT INTO space_items (space_id, id, ciphertext, iv, version, key_version, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, 1, 1, 1, 1, ?)')
      .run(SPACE, id, 'Y3Q=', IV, OWNER)
  }
  for (const id of [ITEM, OTHER]) {
    db.sqlite
      .prepare("INSERT INTO notes (id, user_id, ciphertext, iv, version, created_at, updated_at) VALUES (?, ?, 'Y3Q=', ?, 1, 1, 1)")
      .run(id, OWNER, IV)
  }
  const call = (user: string, method: string, path: string, json?: unknown, headers: Record<string, string> = {}) =>
    worker.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: { ...(json !== undefined && { 'Content-Type': 'application/json' }), ...headers },
        body: json !== undefined ? JSON.stringify(json) : undefined,
      }) as never,
      { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, DB: db } as never,
      { waitUntil() {} } as never,
    )
  return { db, call }
}

describe('a note’s live document on the server', () => {
  it('takes one seed per note, keeps the order, and is read by members only', async () => {
    const { db, call } = setup()
    expect(await addEntry(db as never, IN_SPACE, ITEM, 'seed', sealed('c2VlZA=='), OWNER)).toMatchObject({ kind: 'seed', seq: 1 })
    // A second app seeding the same note at once is refused; updates keep coming.
    expect(await addEntry(db as never, IN_SPACE, ITEM, 'seed', sealed('b3RoZXI='), EDITOR)).toBeNull()
    await addEntry(db as never, IN_SPACE, ITEM, 'update', sealed('dXAx'), EDITOR)
    await addEntry(db as never, IN_SPACE, OTHER, 'seed', sealed(), OWNER)
    const res = await call(VIEWER, 'GET', `/spaces/${SPACE}/items/${ITEM}/live`)
    expect(res.status).toBe(200)
    const { entries } = (await res.json()) as { entries: { seq: number; kind: string; by: string }[] }
    // The refused seed took no place in the order.
    expect(entries.map((e) => [e.seq, e.kind, e.by])).toEqual([
      [1, 'seed', OWNER],
      [2, 'update', EDITOR],
    ])
    expect(((await (await call(VIEWER, 'GET', `/spaces/${SPACE}/items/${ITEM}/live?after=1`)).json()) as { entries: unknown[] }).entries).toHaveLength(1)
    expect((await call(STRANGER, 'GET', `/spaces/${SPACE}/items/${ITEM}/live`)).status).toBe(404)
  })

  it('goes with its note and with the notebook', async () => {
    const { db, call } = setup()
    await addEntry(db as never, IN_SPACE, ITEM, 'seed', sealed(), OWNER)
    await addEntry(db as never, IN_SPACE, OTHER, 'seed', sealed(), OWNER)
    db.sqlite.prepare('UPDATE space_items SET trashed_at = 1 WHERE id = ?').run(ITEM)
    expect((await call(OWNER, 'DELETE', `/spaces/${SPACE}/items/${ITEM}`)).status).toBe(204)
    expect(await listEntries(db as never, IN_SPACE, ITEM)).toEqual([])
    expect(await listEntries(db as never, IN_SPACE, OTHER)).toHaveLength(1)
    expect((await call(OWNER, 'DELETE', `/spaces/${SPACE}`)).status).toBe(204)
    expect(db.sqlite.prepare('SELECT COUNT(*) AS n FROM space_updates').get()).toEqual({ n: 0 })
  })

  it('lets only members open the room, from our own pages', async () => {
    const { call } = setup()
    const ws = { Upgrade: 'websocket', Origin: 'http://localhost' }
    expect((await call(STRANGER, 'GET', `/spaces/${SPACE}/live`, undefined, ws)).status).toBe(404)
    expect((await call(OWNER, 'GET', `/spaces/${SPACE}/live`, undefined, { ...ws, Origin: 'https://evil.example' })).status).toBe(403)
    // No ROOMS binding here: members get as far as that.
    expect((await call(OWNER, 'GET', `/spaces/${SPACE}/live`, undefined, ws)).status).toBe(501)
  })
})

/** A socket as the room sees it, recording what's sent to it. */
class FakeSocket {
  sent: Record<string, unknown>[] = []
  closed: number | null = null
  private attachment: unknown = null
  constructor(readonly tags: string[]) {}
  send(text: string) {
    if (this.closed !== null) throw new Error('closed')
    this.sent.push(text === 'pong' ? { t: 'pong' } : JSON.parse(text))
  }
  close(code: number) {
    this.closed ??= code
  }
  serializeAttachment(a: unknown) {
    this.attachment = structuredClone(a)
  }
  deserializeAttachment() {
    return this.attachment
  }
  last(t: string) {
    return [...this.sent].reverse().find((m) => m.t === t)
  }
}

function room(db: ReturnType<typeof sqliteD1>, scope: LiveScope = IN_SPACE) {
  const sockets: FakeSocket[] = []
  const r = new SpaceRoom() as unknown as SpaceRoom & { ctx: unknown; env: unknown; rate: Map<string, unknown> }
  r.ctx = {
    acceptWebSocket: (ws: FakeSocket, tags: string[]) => {
      Object.assign(ws, { tags })
      sockets.push(ws)
    },
    getWebSockets: () => sockets.filter((s) => s.closed === null),
    blockConcurrencyWhile: <T>(fn: () => Promise<T>) => fn(),
  }
  r.env = { DB: db }
  Object.assign(r, { rate: new Map(), lastJoin: 0 })
  const connect = (user: string, role: string, keyVersion = 1) => {
    const ws = new FakeSocket([user])
    ;(r.ctx as { acceptWebSocket: (ws: FakeSocket, tags: string[]) => void }).acceptWebSocket(ws, [user])
    ws.serializeAttachment({ conn: `${user}-${sockets.length}`, user, role, keyVersion, scope, items: {} })
    return ws
  }
  const say = (ws: FakeSocket, msg: unknown) => r.webSocketMessage(ws as never, JSON.stringify(msg))
  /** The session a socket was last told about. */
  const session = (ws: FakeSocket) => (ws.last('peers') as { session: string | null } | undefined)?.session ?? null
  return { r, connect, say, sockets, session }
}

describe('a shared notebook’s live editing room', () => {
  it('makes the first editor to open a note its writer, and moves that on when they leave', async () => {
    const { db } = setup()
    const { r, connect, say } = room(db)
    const carol = connect(VIEWER, 'viewer')
    const bob = connect(EDITOR, 'editor')
    const alice = connect(OWNER, 'owner')
    await say(carol, { t: 'join', item: ITEM })
    await say(bob, { t: 'join', item: ITEM })
    await say(alice, { t: 'join', item: ITEM })
    const peers = alice.last('peers') as { peers: { user: string }[]; writer: string; me: string }
    expect(peers.peers.map((p) => p.user)).toEqual([VIEWER, EDITOR, OWNER])
    // A viewer opened it first but can't write: Bob is its writer.
    expect(peers.writer).toBe((bob.last('peers') as { me: string }).me)
    await r.webSocketClose(bob as never, 1000)
    expect((alice.last('peers') as { writer: string; me: string }).writer).toBe((alice.last('peers') as { me: string }).me)
    // A note that isn't in the notebook can't be opened.
    await say(alice, { t: 'join', item: '22222222-3333-4444-8555-666666666666' })
    expect(alice.last('error')).toMatchObject({ error: 'not_found' })
  })

  it('goes live only while two apps have a note open, each session starting from nothing', async () => {
    const { db } = setup()
    const { connect, say, session } = room(db)
    const alice = connect(OWNER, 'owner')
    const bob = connect(EDITOR, 'editor')
    const carol = connect(VIEWER, 'viewer')
    await say(alice, { t: 'join', item: ITEM })
    // Alone: no session, and nothing can be written.
    expect(session(alice)).toBeNull()
    await say(alice, { t: 'seed', item: ITEM, s: 'made-up', kv: 1, iv: IV, ct: 'c2VlZA==', ref: 'a0' })
    expect(alice.last('error')).toMatchObject({ ref: 'a0', error: 'stale_session' })
    // Left over from an earlier session: goes when the next one starts.
    await addEntry(db as never, IN_SPACE, ITEM, 'seed', sealed('b2xk'), OWNER)
    await say(bob, { t: 'join', item: ITEM })
    const first = session(alice)
    expect(first).toBeTruthy()
    expect(session(bob)).toBe(first)
    expect(await listEntries(db as never, IN_SPACE, ITEM)).toEqual([])
    await say(alice, { t: 'seed', item: ITEM, s: first, kv: 1, iv: IV, ct: 'c2VlZA==', ref: 'a1' })
    expect(alice.last('ack')).toMatchObject({ ref: 'a1', seq: 2 })
    // A third app joins the same session.
    await say(carol, { t: 'join', item: ITEM })
    expect(session(carol)).toBe(first)
    expect(await listEntries(db as never, IN_SPACE, ITEM)).toHaveLength(1)
    // Down to one editor and a viewer: still two apps, still the same session.
    await say(bob, { t: 'leave', item: ITEM })
    expect(session(alice)).toBe(first)
    // Down to one: the session ends and leaves nothing behind.
    await say(carol, { t: 'leave', item: ITEM })
    expect(session(alice)).toBeNull()
    expect(await listEntries(db as never, IN_SPACE, ITEM)).toEqual([])
    await say(alice, { t: 'up', item: ITEM, s: first, kv: 1, iv: IV, ct: 'eA==', ref: 'a2' })
    expect(alice.last('error')).toMatchObject({ ref: 'a2', error: 'stale_session' })
    // The next time is a new session.
    await say(bob, { t: 'join', item: ITEM })
    expect(session(alice)).toBeTruthy()
    expect(session(alice)).not.toBe(first)
    // Two viewers alone can't edit anything: no session for them.
    const dave = connect(VIEWER, 'viewer')
    await say(carol, { t: 'join', item: OTHER })
    await say(dave, { t: 'join', item: OTHER })
    expect(session(dave)).toBeNull()
  })

  it('stores edits before relaying them, to the others with the note open only', async () => {
    const { db } = setup()
    const { connect, say, session } = room(db)
    const alice = connect(OWNER, 'owner')
    const bob = connect(EDITOR, 'editor')
    const carol = connect(VIEWER, 'viewer')
    const elsewhere = connect(EDITOR, 'editor')
    for (const ws of [alice, bob, carol]) await say(ws, { t: 'join', item: ITEM })
    await say(elsewhere, { t: 'join', item: OTHER })
    const s = session(alice)
    await say(alice, { t: 'seed', item: ITEM, s, kv: 1, iv: IV, ct: 'c2VlZA==', ref: 'a1' })
    expect(alice.last('ack')).toMatchObject({ ref: 'a1', seq: 1 })
    await say(bob, { t: 'seed', item: ITEM, s, kv: 1, iv: IV, ct: 'b3RoZXI=', ref: 'b1' })
    expect(bob.last('seeded')).toMatchObject({ ref: 'b1' })
    await say(bob, { t: 'up', item: ITEM, s, kv: 1, iv: IV, ct: 'dXAx', ref: 'b2' })
    expect(bob.last('ack')).toMatchObject({ ref: 'b2', seq: 2 })
    expect(alice.last('entry')).toMatchObject({ item: ITEM, entry: { seq: 2, kind: 'update', ciphertext: 'dXAx', by: EDITOR } })
    expect(carol.last('entry')).toMatchObject({ entry: { seq: 2 } })
    // Bob doesn't hear his own edit back; someone with another note open hears nothing.
    expect(bob.sent.filter((m) => m.t === 'entry')).toHaveLength(1) // Alice's seed
    expect(elsewhere.sent.filter((m) => m.t === 'entry')).toEqual([])
    // A viewer can't write; nor can anyone under an old key, or into a note they haven't opened.
    await say(carol, { t: 'up', item: ITEM, s, kv: 1, iv: IV, ct: 'eA==', ref: 'c1' })
    expect(carol.last('error')).toMatchObject({ ref: 'c1', error: 'read_only' })
    await say(alice, { t: 'up', item: ITEM, s, kv: 2, iv: IV, ct: 'eA==', ref: 'a2' })
    expect(alice.last('error')).toMatchObject({ ref: 'a2', error: 'stale_key' })
    await say(elsewhere, { t: 'up', item: ITEM, s, kv: 1, iv: IV, ct: 'eA==', ref: 'e1' })
    expect(elsewhere.last('error')).toMatchObject({ error: 'not_joined' })
    expect((await listEntries(db as never, IN_SPACE, ITEM)).map((e) => e.seq)).toEqual([1, 2])
    // Cursors go to the others, not stored.
    await say(carol, { t: 'aware', item: ITEM, iv: IV, ct: 'Y3Vyc29y' })
    expect(alice.last('aware')).toMatchObject({ user: VIEWER, ct: 'Y3Vyc29y' })
    expect(carol.last('aware')).toBeUndefined()
  })

  it('takes a snapshot from an editor in the session, replacing what it stands for', async () => {
    const { db } = setup()
    const { connect, say, session } = room(db)
    const alice = connect(OWNER, 'owner')
    const carol = connect(VIEWER, 'viewer')
    await say(alice, { t: 'join', item: ITEM })
    await say(carol, { t: 'join', item: ITEM })
    const s = session(alice)
    for (const [t, ct] of [['seed', 'c2VlZA=='], ['up', 'dXAx'], ['up', 'dXAy']]) await say(alice, { t, item: ITEM, s, kv: 1, iv: IV, ct, ref: ct.slice(0, 4) })
    await say(carol, { t: 'snap', item: ITEM, s, upTo: 2, kv: 1, iv: IV, ct: 'c25hcA==' })
    expect(carol.last('error')).toMatchObject({ error: 'read_only' })
    await say(alice, { t: 'snap', item: ITEM, s, upTo: 'x', kv: 1, iv: IV, ct: 'c25hcA==' })
    expect(alice.last('error')).toMatchObject({ error: 'bad_request' })
    await say(alice, { t: 'snap', item: ITEM, s: 'old', upTo: 2, kv: 1, iv: IV, ct: 'c25hcA==' })
    expect(alice.last('error')).toMatchObject({ error: 'stale_session' })
    await say(alice, { t: 'snap', item: ITEM, s, upTo: 2, kv: 1, iv: IV, ct: 'c25hcA==' })
    // Entries 1 and 2 are gone; 3 (after the snapshot's point) stays; the snapshot is newest.
    expect((await listEntries(db as never, IN_SPACE, ITEM)).map((e) => [e.seq, e.kind])).toEqual([
      [3, 'update'],
      [4, 'snapshot'],
    ])
  })

  it('closes everyone’s sockets when access changes, and slows down a flood', async () => {
    const { db } = setup()
    const { r, connect, say } = room(db)
    const alice = connect(OWNER, 'owner')
    const bob = connect(EDITOR, 'editor')
    await r.fetch(new Request('https://room/kick', { method: 'POST', body: JSON.stringify({ users: [EDITOR] }) }))
    expect(bob.closed).toBe(4001)
    expect(alice.closed).toBeNull()
    for (let i = 0; i < 70; i++) await say(alice, { t: 'aware', item: ITEM, iv: IV, ct: 'eA==' })
    expect(alice.closed).toBe(1008)
  })
})

describe('live editing of your own notes between your devices', () => {
  it('has a room of your own, from our own pages only', async () => {
    const { call } = setup()
    const ws = { Upgrade: 'websocket', Origin: 'http://localhost' }
    expect((await call(OWNER, 'GET', '/live/notes', undefined, { ...ws, Origin: 'https://evil.example' })).status).toBe(403)
    expect((await call(OWNER, 'GET', '/live/notes')).status).toBe(426)
    // No ROOMS binding here: you get as far as that.
    expect((await call(OWNER, 'GET', '/live/notes', undefined, ws)).status).toBe(501)
  })

  it('keeps a note’s live document with your notes, readable by you only', async () => {
    const { db, call } = setup()
    const { connect, say, session } = room(db, MINE)
    const laptop = connect(OWNER, 'owner')
    const phone = connect(OWNER, 'owner')
    await say(laptop, { t: 'join', item: ITEM })
    await say(phone, { t: 'join', item: ITEM })
    const s = session(laptop)
    expect(s).toBeTruthy()
    await say(laptop, { t: 'seed', item: ITEM, s, kv: 1, iv: IV, ct: 'c2VlZA==', ref: 'l1' })
    expect(phone.last('entry')).toMatchObject({ entry: { kind: 'seed', by: OWNER } })
    expect((await listEntries(db as never, MINE, ITEM)).map((e) => e.kind)).toEqual(['seed'])
    // Kept apart from the shared notebook's documents, and from other people.
    expect(await listEntries(db as never, IN_SPACE, ITEM)).toEqual([])
    const res = await call(OWNER, 'GET', `/notes/${ITEM}/live`)
    expect(((await res.json()) as { entries: unknown[] }).entries).toHaveLength(1)
    expect(((await (await call(EDITOR, 'GET', `/notes/${ITEM}/live`)).json()) as { entries: unknown[] }).entries).toEqual([])
    // A note that isn't yours (or isn't there) can't be opened.
    const other = connect(OWNER, 'owner')
    await say(other, { t: 'join', item: '22222222-3333-4444-8555-666666666666' })
    expect(other.last('error')).toMatchObject({ error: 'not_found' })
  })

  it('goes when the note is deleted for good or moved to Protected, and in the daily clean-up', async () => {
    const { db, call } = setup()
    const third = '33333333-4444-4555-8666-777777777777'
    db.sqlite.prepare("INSERT INTO notes (id, user_id, ciphertext, iv, version, created_at, updated_at) VALUES (?, ?, 'Y3Q=', ?, 1, 1, 1)").run(third, OWNER, IV)
    for (const id of [ITEM, OTHER, third]) await addEntry(db as never, MINE, id, 'seed', sealed(), OWNER)
    db.sqlite.prepare('UPDATE notes SET trashed_at = 1 WHERE id = ?').run(ITEM)
    expect((await call(OWNER, 'DELETE', `/notes/${ITEM}`)).status).toBe(204)
    expect(await listEntries(db as never, MINE, ITEM)).toEqual([])
    const moved = await call(OWNER, 'POST', '/protected/move', { id: OTHER, to: 'protected', baseVersion: 1, ciphertext: 'bmV3', iv: IV })
    expect(moved.status).toBe(200)
    expect(await listEntries(db as never, MINE, OTHER)).toEqual([])
    expect(await listEntries(db as never, MINE, third)).toHaveLength(1)
    // A note that went some other way (its row is gone): the daily clean-up takes what's left.
    db.sqlite.prepare('DELETE FROM notes WHERE id = ?').run(third)
    await purgeNoteUpdates(db as never)
    expect(db.sqlite.prepare('SELECT COUNT(*) AS n FROM note_updates').get()).toEqual({ n: 0 })
  })
})
