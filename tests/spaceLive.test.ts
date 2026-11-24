import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { SpaceRoom } from '../worker/roomObject'
import { addEntry, listEntries } from '../worker/spaceLive'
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
    expect(await addEntry(db as never, SPACE, ITEM, 'seed', sealed('c2VlZA=='), OWNER)).toMatchObject({ kind: 'seed', seq: 1 })
    // A second app seeding the same note at once is refused; updates keep coming.
    expect(await addEntry(db as never, SPACE, ITEM, 'seed', sealed('b3RoZXI='), EDITOR)).toBeNull()
    await addEntry(db as never, SPACE, ITEM, 'update', sealed('dXAx'), EDITOR)
    await addEntry(db as never, SPACE, OTHER, 'seed', sealed(), OWNER)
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

  it('takes a snapshot from an editor under the current key, replacing what it stands for', async () => {
    const { db, call } = setup()
    for (const ct of ['c2VlZA==', 'dXAx', 'dXAy']) await addEntry(db as never, SPACE, ITEM, ct === 'c2VlZA==' ? 'seed' : 'update', sealed(ct), OWNER)
    const snap = (user: string, body: unknown) => call(user, 'POST', `/spaces/${SPACE}/items/${ITEM}/live`, body)
    expect((await snap(VIEWER, { upTo: 2, ...sealed('c25hcA==') })).status).toBe(403)
    expect((await snap(EDITOR, { upTo: 2, ...sealed('c25hcA==', 2) })).status).toBe(409)
    expect((await snap(EDITOR, { upTo: 'x', ...sealed() })).status).toBe(400)
    expect((await snap(EDITOR, { upTo: 2, keyVersion: 1, iv: 'short', ciphertext: 'x' })).status).toBe(400)
    const ok = await snap(EDITOR, { upTo: 2, ...sealed('c25hcA==') })
    expect(ok.status).toBe(201)
    const entries = await listEntries(db as never, SPACE, ITEM)
    // Entries 1 and 2 are gone; 3 (after the snapshot's point) stays; the snapshot is newest.
    expect(entries.map((e) => [e.seq, e.kind])).toEqual([
      [3, 'update'],
      [4, 'snapshot'],
    ])
  })

  it('goes with its note and with the notebook', async () => {
    const { db, call } = setup()
    await addEntry(db as never, SPACE, ITEM, 'seed', sealed(), OWNER)
    await addEntry(db as never, SPACE, OTHER, 'seed', sealed(), OWNER)
    db.sqlite.prepare('UPDATE space_items SET trashed_at = 1 WHERE id = ?').run(ITEM)
    expect((await call(OWNER, 'DELETE', `/spaces/${SPACE}/items/${ITEM}`)).status).toBe(204)
    expect(await listEntries(db as never, SPACE, ITEM)).toEqual([])
    expect(await listEntries(db as never, SPACE, OTHER)).toHaveLength(1)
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

function room(db: ReturnType<typeof sqliteD1>) {
  const sockets: FakeSocket[] = []
  const r = new SpaceRoom() as unknown as SpaceRoom & { ctx: unknown; env: unknown; rate: Map<string, unknown> }
  r.ctx = {
    acceptWebSocket: (ws: FakeSocket, tags: string[]) => {
      Object.assign(ws, { tags })
      sockets.push(ws)
    },
    getWebSockets: () => sockets.filter((s) => s.closed === null),
  }
  r.env = { DB: db }
  Object.assign(r, { rate: new Map(), lastJoin: 0 })
  const connect = (user: string, role: string, keyVersion = 1) => {
    const ws = new FakeSocket([user])
    ;(r.ctx as { acceptWebSocket: (ws: FakeSocket, tags: string[]) => void }).acceptWebSocket(ws, [user])
    ws.serializeAttachment({ conn: `${user}-${sockets.length}`, user, role, keyVersion, space: SPACE, items: {} })
    return ws
  }
  const say = (ws: FakeSocket, msg: unknown) => r.webSocketMessage(ws as never, JSON.stringify(msg))
  return { r, connect, say, sockets }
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

  it('stores edits before relaying them, to the others with the note open only', async () => {
    const { db } = setup()
    const { connect, say } = room(db)
    const alice = connect(OWNER, 'owner')
    const bob = connect(EDITOR, 'editor')
    const carol = connect(VIEWER, 'viewer')
    const elsewhere = connect(EDITOR, 'editor')
    for (const ws of [alice, bob, carol]) await say(ws, { t: 'join', item: ITEM })
    await say(elsewhere, { t: 'join', item: OTHER })
    await say(alice, { t: 'seed', item: ITEM, kv: 1, iv: IV, ct: 'c2VlZA==', ref: 'a1' })
    expect(alice.last('ack')).toMatchObject({ ref: 'a1', seq: 1 })
    await say(bob, { t: 'seed', item: ITEM, kv: 1, iv: IV, ct: 'b3RoZXI=', ref: 'b1' })
    expect(bob.last('seeded')).toMatchObject({ ref: 'b1' })
    await say(bob, { t: 'up', item: ITEM, kv: 1, iv: IV, ct: 'dXAx', ref: 'b2' })
    expect(bob.last('ack')).toMatchObject({ ref: 'b2', seq: 2 })
    expect(alice.last('entry')).toMatchObject({ item: ITEM, entry: { seq: 2, kind: 'update', ciphertext: 'dXAx', by: EDITOR } })
    expect(carol.last('entry')).toMatchObject({ entry: { seq: 2 } })
    // Bob doesn't hear his own edit back; someone with another note open hears nothing.
    expect(bob.sent.filter((m) => m.t === 'entry')).toHaveLength(1) // Alice's seed
    expect(elsewhere.sent.filter((m) => m.t === 'entry')).toEqual([])
    // A viewer can't write; nor can anyone under an old key, or into a note they haven't opened.
    await say(carol, { t: 'up', item: ITEM, kv: 1, iv: IV, ct: 'eA==', ref: 'c1' })
    expect(carol.last('error')).toMatchObject({ ref: 'c1', error: 'read_only' })
    await say(alice, { t: 'up', item: ITEM, kv: 2, iv: IV, ct: 'eA==', ref: 'a2' })
    expect(alice.last('error')).toMatchObject({ ref: 'a2', error: 'stale_key' })
    await say(elsewhere, { t: 'up', item: ITEM, kv: 1, iv: IV, ct: 'eA==', ref: 'e1' })
    expect(elsewhere.last('error')).toMatchObject({ error: 'not_joined' })
    expect((await listEntries(db as never, SPACE, ITEM)).map((e) => e.seq)).toEqual([1, 2])
    // Cursors go to the others, not stored.
    await say(carol, { t: 'aware', item: ITEM, iv: IV, ct: 'Y3Vyc29y' })
    expect(alice.last('aware')).toMatchObject({ user: VIEWER, ct: 'Y3Vyc29y' })
    expect(carol.last('aware')).toBeUndefined()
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
