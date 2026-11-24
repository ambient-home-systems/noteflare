import { describe, expect, it } from 'vitest'
import { LiveDoc, type LiveEntry, type LiveKeys, type RoomMessage, type SessionEnd } from '../src/lib/live/liveDoc'
import { applyTextChange, shiftIndex, textHash } from '../src/lib/live/text'
import { isLiveSave, mergeNotes, type MergeSide } from '../packages/client/src/merge'
import * as Y from 'yjs'

const NOTE = 'space:11111111-2222-4333-8444-555555555555:item:6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a'
const ITEM = '6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a'
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
/** Long enough for edits to be batched, sealed, stored and relayed. */
const settle = async () => {
  for (let i = 0; i < 12; i++) await tick(25)
}

type Text = { title: string; body: string }

/** The room and the stored log, as worker/roomObject.ts and worker/spaceLive.ts behave. */
function server(keys: LiveKeys) {
  let seq = 0
  let log: LiveEntry[] = []
  let session: string | null = null
  let sessions = 0
  const people = new Map<string, { doc: LiveDoc; user: string; role: string; joined: number; up: boolean; dropAcks?: boolean; text: Text; ended: SessionEnd[] }>()
  let joins = 0
  const deliver = (conn: string, msg: RoomMessage) => {
    const p = people.get(conn)
    if (p?.up) queueMicrotask(() => p.doc.handle(msg))
  }
  const here = () => [...people.entries()].filter(([, p]) => p.up && p.joined).sort((a, b) => a[1].joined - b[1].joined)
  /** Someone came or went: a session while two or more have the note open, each starting from nothing. */
  const announce = () => {
    const h = here()
    const writer = h.find(([, p]) => p.role !== 'viewer')?.[0] ?? null
    const next = h.length >= 2 && writer ? (session ?? `session-${++sessions}`) : null
    if (next !== session) log = []
    session = next
    const peers = h.map(([conn, p]) => ({ conn, user: p.user, role: p.role }))
    for (const [conn] of h) deliver(conn, { t: 'peers', item: ITEM, peers, writer, session, me: conn })
  }
  const receive = (conn: string, msg: Record<string, unknown>) => {
    const p = people.get(conn)!
    if (!p.up) return false
    if (msg.t === 'join') {
      p.joined = ++joins
      announce()
    } else if (msg.t === 'leave') {
      p.joined = 0
      announce()
    } else if (msg.t === 'seed' || msg.t === 'up' || msg.t === 'snap') {
      if (!p.joined || !session || msg.s !== session) return void deliver(conn, { t: 'error', item: ITEM, ref: msg.ref as string, error: 'stale_session' }), true
      if (msg.t === 'snap') {
        log = log.filter((e) => e.seq > (msg.upTo as number))
        log.push({ seq: ++seq, kind: 'snapshot', keyVersion: msg.kv as number, iv: msg.iv as string, ciphertext: msg.ct as string, by: p.user })
        return true
      }
      if (msg.t === 'seed' && log.length) return void deliver(conn, { t: 'seeded', item: ITEM, ref: msg.ref as string }), true
      const entry: LiveEntry = { seq: ++seq, kind: msg.t === 'seed' ? 'seed' : 'update', keyVersion: msg.kv as number, iv: msg.iv as string, ciphertext: msg.ct as string, by: p.user }
      log.push(entry)
      if (!p.dropAcks) deliver(conn, { t: 'ack', item: ITEM, ref: msg.ref as string, seq: entry.seq })
      for (const [other] of here()) if (other !== conn) deliver(other, { t: 'entry', item: ITEM, entry })
    } else if (msg.t === 'aware') {
      for (const [other] of here()) if (other !== conn) deliver(other, { t: 'aware', item: ITEM, conn, user: p.user, iv: msg.iv as string, ct: msg.ct as string })
    }
    return true
  }
  /** An app opens the note with this text in its editor. */
  const open = (conn: string, user: string, role: string, text: Text) => {
    const ended: SessionEnd[] = []
    const doc = new LiveDoc(
      {
        note: NOTE,
        item: ITEM,
        keys: () => keys,
        text: () => ({ ...people.get(conn)!.text }),
        fetchEntries: async (after) => (await tick(5), log.filter((e) => e.seq > after)),
        send: (msg) => receive(conn, msg as Record<string, unknown>),
      },
      {
        // As the editor does: others' edits show in it.
        onRemote: (field, value) => (people.get(conn)!.text[field] = value),
        onSessionEnd: (end) => ended.push(end),
      },
    )
    people.set(conn, { doc, user, role, joined: 0, up: true, text: { ...text }, ended })
    doc.roomOpen()
    return doc
  }
  return {
    open,
    log: () => log,
    session: () => session,
    /** Type into an app's editor (the editor's text, and the live document if there's a session). */
    type: (conn: string, field: 'title' | 'body', value: string) => {
      const p = people.get(conn)!
      p.text[field] = value
      p.doc.edit(field, value)
    },
    ended: (conn: string) => people.get(conn)!.ended,
    drop: (conn: string) => {
      const p = people.get(conn)!
      p.up = false
      p.joined = 0
      p.doc.roomClosed()
      announce()
    },
    back: (conn: string) => {
      const p = people.get(conn)!
      p.up = true
      p.doc.roomOpen()
    },
    dropAcks: (conn: string, on: boolean) => (people.get(conn)!.dropAcks = on),
  }
}

async function notebookKeys(): Promise<LiveKeys> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  return { version: 1, key, byVersion: (v) => (v === 1 ? key : undefined) }
}

describe('live documents', () => {
  it('stay out of the way while one app has the note open, and go live when a second opens it', async () => {
    const s = server(await notebookKeys())
    const alice = s.open('a', 'alice', 'editor', { title: 'Groceries', body: 'eggs\nmilk' })
    await settle()
    // Alone: no session, nothing stored, typing doesn't go anywhere.
    expect(alice.status).toBeNull()
    expect(alice.session).toBeNull()
    s.type('a', 'body', 'eggs\nmilk\ntea')
    await settle()
    expect(s.log()).toEqual([])

    // Bob opens it: Alice (there first) seeds the session with the text she has now.
    const bob = s.open('b', 'bob', 'editor', { title: 'Groceries', body: 'eggs\nmilk\ntea' })
    await settle()
    expect(alice.session).toBe(s.session())
    expect(alice.writer).toBe(true)
    expect(alice.status).toBe('live')
    expect(bob.text('body')).toBe('eggs\nmilk\ntea')
    expect(s.log().map((e) => e.kind)).toEqual(['seed'])

    // Both type before seeing the other's edit.
    s.type('a', 'body', 'eggs\nmilk\ntea\nbread')
    s.type('b', 'body', 'butter\neggs\nmilk\ntea')
    s.type('b', 'title', 'Groceries!')
    await settle()
    expect(alice.text('body')).toBe('butter\neggs\nmilk\ntea\nbread')
    expect(bob.text('body')).toBe(alice.text('body'))
    expect(alice.text('title')).toBe('Groceries!')
    // Nothing on the server is readable: every entry is ciphertext.
    expect(JSON.stringify(s.log())).not.toMatch(/eggs|bread|butter|Groceries/)
  })

  it('end the session when one app is left, which keeps the text; the next session starts afresh', async () => {
    const s = server(await notebookKeys())
    const alice = s.open('a', 'alice', 'editor', { title: 'T', body: 'one' })
    const bob = s.open('b', 'bob', 'editor', { title: 'T', body: 'one' })
    await settle()
    s.type('b', 'body', 'one two')
    await settle()
    const first = alice.session
    expect(await alice.close()).toMatchObject({ body: 'one two', writer: true, unsent: false })
    await settle()
    // Bob is alone: his session ended, he keeps the text, and the server keeps nothing.
    expect(bob.session).toBeNull()
    expect(bob.status).toBeNull()
    expect(s.ended('b')).toEqual([{ title: 'T', body: 'one two', writer: false, unsent: false }])
    expect(s.log()).toEqual([])
    // Typed alone, then Alice comes back: a new session, seeded from what Bob has now.
    s.type('b', 'body', 'one two three')
    const again = s.open('a2', 'alice', 'editor', { title: 'T', body: 'one two' })
    await settle()
    expect(bob.session).not.toBe(first)
    expect(bob.writer).toBe(true)
    expect(again.text('body')).toBe('one two three')
  })

  it('never doubles the text when two apps try to seed the same note', async () => {
    const s = server(await notebookKeys())
    const note = { title: 'Plan', body: 'one line' }
    const alice = s.open('a', 'alice', 'editor', note)
    const bob = s.open('b', 'bob', 'editor', note)
    await settle()
    // Bob's room said Alice is the writer; force Bob to try anyway, as after a writer hand-over.
    bob.writer = true
    const internal = bob as unknown as { seed: (s: unknown) => Promise<void>; s: unknown }
    void internal.seed(internal.s)
    await settle()
    expect(alice.text('body')).toBe('one line')
    expect(bob.text('body')).toBe('one line')
    expect(s.log().filter((e) => e.kind === 'seed')).toHaveLength(1)
  })

  it('catch up after a dropped connection, and send what was typed meanwhile', async () => {
    const s = server(await notebookKeys())
    const note = { title: 'T', body: 'a' }
    const alice = s.open('a', 'alice', 'editor', note)
    const bob = s.open('b', 'bob', 'editor', note)
    s.open('c', 'carol', 'viewer', note)
    await settle()
    // Bob drops; Alice and Carol are still two, so the session goes on.
    s.drop('b')
    s.type('b', 'body', 'a b')
    s.type('a', 'body', 'z a')
    await settle()
    expect(bob.unsent).toBe(true)
    expect(alice.text('body')).toBe('z a')
    s.back('b')
    await settle()
    expect(bob.unsent).toBe(false)
    expect(alice.text('body')).toBe('z a b')
    expect(bob.text('body')).toBe('z a b')
  })

  it('hand back the edits a session never got, when it ended while this app was cut off', async () => {
    const s = server(await notebookKeys())
    const alice = s.open('a', 'alice', 'editor', { title: 'T', body: 'a' })
    const bob = s.open('b', 'bob', 'editor', { title: 'T', body: 'a' })
    await settle()
    s.drop('b')
    s.type('b', 'body', 'a b')
    await settle()
    // Alice was left alone: her session ended. Bob reconnects into a new one.
    expect(alice.session).toBeNull()
    s.back('b')
    await settle()
    expect(s.ended('b')).toEqual([{ title: 'T', body: 'a b', writer: false, unsent: true }])
    // An edit for a session that's over is refused, never mixed into the new one.
    expect(alice.text('body')).toBe('a')
    expect(s.log().filter((e) => e.kind === 'update')).toEqual([])
  })

  it('send an edit again when its confirmation got lost, without doubling it', async () => {
    const s = server(await notebookKeys())
    const alice = s.open('a', 'alice', 'editor', { title: '', body: 'x' })
    const bob = s.open('b', 'bob', 'editor', { title: '', body: 'x' })
    s.open('c', 'carol', 'viewer', { title: '', body: 'x' })
    await settle()
    s.dropAcks('b', true)
    s.type('b', 'body', 'x!')
    await settle()
    expect(bob.unsent).toBe(true) // stored, but Bob doesn't know
    s.dropAcks('b', false)
    s.drop('b')
    s.back('b')
    await settle()
    expect(bob.unsent).toBe(false)
    expect(alice.text('body')).toBe('x!')
    // A fresh app reading the log (which has the edit twice) gets it once.
    const dave = s.open('d', 'dave', 'viewer', { title: '', body: 'x' })
    await settle()
    expect(dave.text('body')).toBe('x!')
  })

  it('compact: the writer stores a snapshot and later readers get the same text from it', async () => {
    const s = server(await notebookKeys())
    const alice = s.open('a', 'alice', 'editor', { title: 'Log', body: '' })
    s.open('b', 'bob', 'editor', { title: 'Log', body: '' })
    await settle()
    for (let i = 0; i < 205; i++) {
      s.type('a', 'body', alice.text('body') + i)
      alice.flushNow()
      await tick()
    }
    await settle()
    const kinds = s.log().map((e) => e.kind)
    expect(kinds).toContain('snapshot')
    expect(s.log().length).toBeLessThan(20)
    const carol = s.open('c', 'carol', 'editor', { title: 'Log', body: '' })
    await settle()
    expect(carol.text('body')).toBe(alice.text('body'))
  })

  it('show others’ cursors and selections where they are, and keep them in place as the text changes', async () => {
    const s = server(await notebookKeys())
    const alice = s.open('a', 'alice', 'editor', { title: '', body: 'hello world' })
    const bob = s.open('b', 'bob', 'editor', { title: '', body: 'hello world' })
    await settle()
    alice.setCursor({ field: 'body', anchor: 6, head: 11 })
    await settle()
    expect(bob.remoteCursors()).toEqual([{ conn: 'a', user: 'alice', at: { field: 'body', anchor: 6, head: 11 } }])
    s.type('b', 'body', '>> hello world')
    await settle()
    expect(bob.remoteCursors()[0].at).toEqual({ field: 'body', anchor: 9, head: 14 })
    // Gone when they close the note.
    await alice.close()
    await settle()
    expect(bob.remoteCursors()).toEqual([])
  })
})

describe('text helpers', () => {
  it('turn a new value into one small replace, and keep a cursor in place', () => {
    const doc = new Y.Doc()
    const t = doc.getText('t')
    t.insert(0, 'hello world')
    let delta: unknown[] = []
    t.observe((e) => (delta = e.delta))
    applyTextChange(t, 'hello brave world')
    expect(t.toString()).toBe('hello brave world')
    expect(delta).toEqual([{ retain: 6 }, { insert: 'brave ' }])
    applyTextChange(t, 'hi 👋 world')
    expect(t.toString()).toBe('hi 👋 world')
    expect(shiftIndex(5, [{ retain: 2 }, { insert: 'abc' }])).toBe(8)
    expect(shiftIndex(2, [{ retain: 2 }, { insert: 'abc' }])).toBe(2)
    expect(shiftIndex(5, [{ retain: 1 }, { delete: 2 }])).toBe(3)
    expect(shiftIndex(2, [{ delete: 5 }])).toBe(0)
    expect(textHash('a', 'b')).not.toBe(textHash('a\u0000', ''))
    expect(textHash('t', 'body')).toMatch(/^[0-9a-f]{16}$/)
  })
})

describe('merging a note edited live', () => {
  const side = (title: string, body: string, live: 'live' | 'stale' | 'plain'): MergeSide => ({
    title,
    body,
    color: 'default',
    labels: [],
    pinned: false,
    archived: false,
    trashedAt: null,
    position: 0,
    ...(live === 'live' && { format: 'yjs', yhash: textHash(title, body) }),
    ...(live === 'stale' && { format: 'yjs', yhash: textHash('older', 'text') }),
  })
  it('takes this side’s text when both are saves of the live document', () => {
    const merged = mergeNotes(side('T', 'a\nb', 'live'), side('T', 'a\nb\nc', 'live'), side('T', 'z\na\nb', 'live'))
    expect(merged?.body).toBe('a\nb\nc')
    expect(isLiveSave(side('T', 'x', 'live'))).toBe(true)
  })
  it('merges line by line when one side is an edit made elsewhere, even with an old live stamp', () => {
    const base = side('T', 'a\nb', 'live')
    expect(mergeNotes(base, side('T', 'a\nb\nc', 'live'), side('T', 'z\na\nb', 'stale'))?.body).toBe('z\na\nb\nc')
    expect(mergeNotes(base, side('T', 'a\nb\nc', 'plain'), side('T', 'z\na\nb', 'live'))?.body).toBe('z\na\nb\nc')
  })
})
