import { describe, expect, it } from 'vitest'
import { LiveDoc, type LiveEntry, type LiveKeys, type RoomMessage } from '../src/lib/live/liveDoc'
import { applyTextChange, shiftIndex, textHash } from '../src/lib/live/text'
import * as Y from 'yjs'

const SPACE = '11111111-2222-4333-8444-555555555555'
const ITEM = '6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a'
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
/** Long enough for edits to be batched, sealed, stored and relayed. */
const settle = async () => {
  for (let i = 0; i < 12; i++) await tick(25)
}

/** The room and the stored log, as worker/roomObject.ts and worker/spaceLive.ts behave. */
function server(keys: LiveKeys) {
  let seq = 0
  let log: LiveEntry[] = []
  const people = new Map<string, { doc: LiveDoc; user: string; role: string; joined: number; up: boolean; dropAcks?: boolean }>()
  let joins = 0
  const deliver = (conn: string, msg: RoomMessage) => {
    const p = people.get(conn)
    if (p?.up) queueMicrotask(() => p.doc.handle(msg))
  }
  const here = () => [...people.entries()].filter(([, p]) => p.up && p.joined).sort((a, b) => a[1].joined - b[1].joined)
  const announce = () => {
    const peers = here().map(([conn, p]) => ({ conn, user: p.user, role: p.role }))
    const writer = here().find(([, p]) => p.role !== 'viewer')?.[0] ?? null
    for (const [conn] of here()) deliver(conn, { t: 'peers', item: ITEM, peers, writer, me: conn })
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
    } else if (msg.t === 'seed' || msg.t === 'up') {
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
  const open = (conn: string, user: string, role: string, initial: { title: string; body: string }) => {
    const doc = new LiveDoc(
      {
        space: SPACE,
        item: ITEM,
        keys: () => keys,
        fetchEntries: async (after) => (await tick(5), log.filter((e) => e.seq > after)),
        postSnapshot: async (upTo, sealed) => {
          log = log.filter((e) => e.seq > upTo)
          log.push({ seq: ++seq, kind: 'snapshot', ...sealed, by: user })
        },
        send: (msg) => receive(conn, msg as Record<string, unknown>),
      },
      initial,
    )
    people.set(conn, { doc, user, role, joined: 0, up: true })
    doc.roomOpen()
    return doc
  }
  return {
    open,
    log: () => log,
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
  it('seed from the note once, then merge two people typing at the same time', async () => {
    const s = server(await notebookKeys())
    const note = { title: 'Groceries', body: 'eggs\nmilk' }
    const alice = s.open('a', 'alice', 'editor', note)
    await settle()
    expect(alice.seeded).toBe(true)
    expect(alice.writer).toBe(true)
    const bob = s.open('b', 'bob', 'editor', note)
    await settle()
    expect(bob.text('body')).toBe('eggs\nmilk')
    expect(s.log().map((e) => e.kind)).toEqual(['seed'])

    // Both type before seeing the other's edit.
    alice.edit('body', 'eggs\nmilk\nbread')
    bob.edit('body', 'butter\neggs\nmilk')
    bob.edit('title', 'Groceries!')
    await settle()
    expect(alice.text('body')).toBe('butter\neggs\nmilk\nbread')
    expect(bob.text('body')).toBe(alice.text('body'))
    expect(alice.text('title')).toBe('Groceries!')
    // Nothing on the server is readable: every entry is ciphertext.
    expect(JSON.stringify(s.log())).not.toMatch(/eggs|bread|butter|Groceries/)
  })

  it('never doubles the text when two apps try to seed the same note', async () => {
    const s = server(await notebookKeys())
    const note = { title: 'Plan', body: 'one line' }
    const alice = s.open('a', 'alice', 'editor', note)
    const bob = s.open('b', 'bob', 'editor', note)
    await settle()
    // Bob's room said Alice is the writer; force Bob to try anyway, as after a writer hand-over.
    bob.writer = true
    ;(bob as unknown as { seed: () => Promise<void> }).seed()
    await settle()
    expect(alice.text('body')).toBe('one line')
    expect(bob.text('body')).toBe('one line')
    expect(s.log().filter((e) => e.kind === 'seed')).toHaveLength(1)
  })

  it('catch up after a dropped connection, and send what was typed meanwhile', async () => {
    const s = server(await notebookKeys())
    const note = { title: 'T', body: 'a' }
    const alice = s.open('a', 'alice', 'editor', note)
    await settle()
    const bob = s.open('b', 'bob', 'editor', note)
    await settle()
    s.drop('b')
    bob.edit('body', 'a b')
    alice.edit('body', 'z a')
    await settle()
    expect(bob.unsent).toBe(true)
    expect(alice.text('body')).toBe('z a')
    s.back('b')
    await settle()
    expect(bob.unsent).toBe(false)
    expect(alice.text('body')).toBe('z a b')
    expect(bob.text('body')).toBe('z a b')
  })

  it('send an edit again when its confirmation got lost, without doubling it', async () => {
    const s = server(await notebookKeys())
    const alice = s.open('a', 'alice', 'editor', { title: '', body: 'x' })
    await settle()
    const bob = s.open('b', 'bob', 'editor', { title: '', body: 'x' })
    await settle()
    s.dropAcks('b', true)
    bob.edit('body', 'x!')
    await settle()
    expect(bob.unsent).toBe(true) // stored, but Bob doesn't know
    s.dropAcks('b', false)
    s.drop('b')
    s.back('b')
    await settle()
    expect(bob.unsent).toBe(false)
    expect(alice.text('body')).toBe('x!')
    // A fresh app reading the log (which has the edit twice) gets it once.
    const carol = s.open('c', 'carol', 'viewer', { title: '', body: 'x' })
    await settle()
    expect(carol.text('body')).toBe('x!')
  })

  it('compact: the writer stores a snapshot and later readers get the same text from it', async () => {
    const s = server(await notebookKeys())
    const alice = s.open('a', 'alice', 'editor', { title: 'Log', body: '' })
    await settle()
    for (let i = 0; i < 205; i++) {
      alice.edit('body', alice.text('body') + i)
      await (alice as unknown as { flush: () => Promise<void> }).flush()
    }
    await settle()
    const kinds = s.log().map((e) => e.kind)
    expect(kinds).toContain('snapshot')
    expect(s.log().length).toBeLessThan(20)
    const bob = s.open('b', 'bob', 'editor', { title: 'Log', body: '' })
    await settle()
    expect(bob.text('body')).toBe(alice.text('body'))
  })

  it('show others’ cursors where they are, and keep them in place as the text changes', async () => {
    const s = server(await notebookKeys())
    const alice = s.open('a', 'alice', 'editor', { title: '', body: 'hello world' })
    await settle()
    const bob = s.open('b', 'bob', 'editor', { title: '', body: 'hello world' })
    await settle()
    alice.setCursor({ field: 'body', anchor: 6, head: 11 })
    await settle()
    expect(bob.remoteCursors()).toEqual([{ conn: 'a', user: 'alice', at: { field: 'body', anchor: 6, head: 11 } }])
    bob.edit('body', '>> hello world')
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
