import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { ApiError } from '../src/lib/api'
import { createIdentity, type Identity } from '../src/lib/crypto'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { createLocalStore } from '../src/lib/sync/localStore'
import type { NoteSync } from '../src/lib/sync/engine'
import { SpacesManager, type SpacesHttp } from '../src/lib/sync/spaces'
import type { SpaceItem } from '../shared/types'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

let dbCount = 0
const hooks = { onConflict() {}, onMerged() {}, onRejected() {}, onDeletedForever() {}, onLoadFailed() {}, conflictTitle: (t: string) => `${t} (conflict)` }

/** The app's /api calls for one person, answered by the real Worker. */
function httpFor(db: ReturnType<typeof sqliteD1>, user: string): SpacesHttp {
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, DB: db } as never
  const req = async <T,>(method: string, path: string, json?: unknown): Promise<T> => {
    const res = await worker.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: json !== undefined ? { 'Content-Type': 'application/json' } : {},
        body: json !== undefined ? JSON.stringify(json) : undefined,
      }) as never,
      env,
      { waitUntil() {} } as never,
    )
    if (res.status === 204) return undefined as T
    const body = await res.json().catch(() => null)
    if (!res.ok) throw new ApiError(res.status, body)
    return body as T
  }
  return {
    listSpaces: () => req('GET', '/spaces'),
    createSpace: (b) => req('POST', '/spaces', b),
    updateSpace: (id, meta) => req('PATCH', `/spaces/${id}`, { meta }),
    deleteSpace: (id) => req('DELETE', `/spaces/${id}`),
    addSpaceMember: (id, b) => req('POST', `/spaces/${id}/members`, b),
    setSpaceRole: (id, email, role) => req('PATCH', `/spaces/${id}/members/${encodeURIComponent(email)}`, { role }),
    leaveSpace: (id) => req('DELETE', `/spaces/${id}/members/me`),
    rotateSpace: (id, b) => req('POST', `/spaces/${id}/rotate`, b),
    spaceKeyChain: (id) => req('GET', `/spaces/${id}/keys`),
    listSpaceItems: (id, since = 0, page) => req('GET', `/spaces/${id}/items?since=${since}${page ? `&limit=${page.limit}${page.after ? `&after=${page.after}` : ''}` : ''}`),
    spaceItemIndex: (id) => req('GET', `/spaces/${id}/items/index`),
    getSpaceItem: (id, item) => req('GET', `/spaces/${id}/items/${item}`),
    putSpaceItem: (id, item, b) => req('PUT', `/spaces/${id}/items/${item}`, b),
    deleteSpaceItem: (id, item) => req('DELETE', `/spaces/${id}/items/${item}`),
    putSpaceItemFlags: (id, item, f) => req('PUT', `/spaces/${id}/items/${item}/flags`, f),
    getUserKey: (email) => req('GET', `/keys/${encodeURIComponent(email)}`),
  } as SpacesHttp
}

async function person(db: ReturnType<typeof sqliteD1>, email: string) {
  const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const identity: Identity = await createIdentity(dek)
  const http = httpFor(db, email)
  // As the app does at its first unlock.
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: email, DB: db } as never
  await worker.fetch(
    new Request('http://localhost/api/keys/me', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ publicKey: identity.publicKey, wrappedPrivate: identity.wrappedPrivate }) }) as never,
    env,
    {} as never,
  )
  const run = ++dbCount
  const manager = new SpacesManager({ me: email, identity, http, storeFor: (id) => createLocalStore(`space-${run}-${id}`), hooks })
  return { email, identity, http, manager }
}

const settle = async (e: NoteSync | null) => {
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 5))
    await e?.flush()
  }
}
const notesOf = (m: SpacesManager, id: string) => [...(m.engine(id)?.getSnapshot().notes.values() ?? [])].filter((n) => !n.trashedAt)
const note = (title: string, body = ''): Note => ({ ...emptyNote(), title, body })

describe('shared notebooks, synced', () => {
  async function setup() {
    const db = sqliteD1()
    const alice = await person(db, 'alice@example.com')
    const bob = await person(db, 'bob@example.com')
    const carol = await person(db, 'carol@example.com')
    const id = await alice.manager.create({ name: 'Family', color: 'sage' })
    await alice.manager.addMember(id, bob.email, 'editor')
    await alice.manager.addMember(id, carol.email, 'viewer')
    await bob.manager.refresh()
    await carol.manager.refresh()
    return { db, alice, bob, carol, id }
  }
  const items = (http: SpacesHttp, id: string) => http.listSpaceItems(id, 0) as Promise<SpaceItem[]>

  it('opens for each member with its name, and carries notes and edits between them', async () => {
    const { alice, bob, carol, id } = await setup()
    expect(bob.manager.getSnapshot().map((v) => [v.meta?.name, v.info.role])).toEqual([['Family', 'editor']])
    expect(carol.manager.getSnapshot()[0].info.role).toBe('viewer')

    const groceries = note('Groceries', 'eggs\nmilk')
    alice.manager.engine(id)!.upsert(groceries, { immediate: true })
    await settle(alice.manager.engine(id))
    await bob.manager.sync(id)
    expect(notesOf(bob.manager, id).map((n) => [n.title, n.body, n.updatedBy])).toEqual([['Groceries', 'eggs\nmilk', 'alice@example.com']])

    // Both edit at once, different parts: both changes survive, as between your own devices.
    bob.manager.engine(id)!.update(groceries.id, { title: 'Groceries (Sat)' }, { immediate: true })
    // Bob's own edit makes him the last editor on his device straight away.
    expect(bob.manager.engine(id)!.getSnapshot().notes.get(groceries.id)?.updatedBy).toBeUndefined()
    alice.manager.engine(id)!.update(groceries.id, { body: 'eggs\nmilk\nbread' }, { immediate: true })
    await settle(bob.manager.engine(id))
    await settle(alice.manager.engine(id))
    for (const p of [alice, bob, carol]) await p.manager.sync(id)
    await settle(alice.manager.engine(id))
    await settle(bob.manager.engine(id))
    for (const p of [alice, bob, carol]) await p.manager.sync(id)
    for (const p of [alice, bob, carol]) {
      expect(notesOf(p.manager, id).map((n) => [n.title, n.body])).toEqual([['Groceries (Sat)', 'eggs\nmilk\nbread']])
    }
  })

  it('keeps a pin to the person who pinned, without counting as an edit', async () => {
    const { alice, bob, id } = await setup()
    const n = note('Recipes')
    alice.manager.engine(id)!.upsert(n, { immediate: true })
    await settle(alice.manager.engine(id))
    await bob.manager.sync(id)
    const before = (await items(alice.http, id))[0]
    bob.manager.engine(id)!.update(n.id, { pinned: true }, { immediate: true })
    await settle(bob.manager.engine(id))
    const after = (await items(alice.http, id))[0]
    expect(after).toMatchObject({ version: before.version, updatedBy: 'alice@example.com', pinned: false })
    expect((await items(bob.http, id))[0].pinned).toBe(true)
  })

  it('refuses a viewer’s edit and keeps it on their device', async () => {
    const { alice, carol, id } = await setup()
    const n = note('Plan')
    alice.manager.engine(id)!.upsert(n, { immediate: true })
    await settle(alice.manager.engine(id))
    await carol.manager.sync(id)
    carol.manager.engine(id)!.update(n.id, { title: 'Hijacked' }, { immediate: true })
    await settle(carol.manager.engine(id))
    expect(carol.manager.engine(id)!.getSnapshot().status.rejected.map((r) => r.status)).toEqual([403])
    expect((await items(alice.http, id))[0].version).toBe(1)
  })

  it('removes a member by moving to a new key; the others re-encrypt old notes and keep working', async () => {
    const { alice, bob, carol, id } = await setup()
    const n = note('Before the move')
    alice.manager.engine(id)!.upsert(n, { immediate: true })
    await settle(alice.manager.engine(id))

    await alice.manager.removeMember(id, carol.email)
    await carol.manager.refresh()
    expect(carol.manager.getSnapshot()).toEqual([])
    expect(alice.manager.getSnapshot()[0].info.keyVersion).toBe(2)
    // Alice's app saves the old note again under the new key.
    await settle(alice.manager.engine(id))
    expect((await items(alice.http, id))[0].keyVersion).toBe(2)

    // Bob's app hasn't heard yet and writes under the old key: it opens the new one and sends again.
    bob.manager.engine(id)!.upsert(note('Written on v1'), { immediate: true })
    await settle(bob.manager.engine(id))
    const all = await items(alice.http, id)
    expect(all.map((i) => i.keyVersion)).toEqual([2, 2])
    await alice.manager.sync(id)
    expect(notesOf(alice.manager, id).map((x) => x.title).sort()).toEqual(['Before the move', 'Written on v1'])
    expect(bob.manager.getSnapshot()[0].info.keyVersion).toBe(2)
  })

  it('passes keep on a text edit, also when it is sent again under a new key', async () => {
    const { db, alice, bob, carol, id } = await setup()
    const sent: { keyVersion: number; keep?: boolean }[] = []
    const put = bob.http.putSpaceItem
    bob.http.putSpaceItem = (space, item, b) => {
      sent.push({ keyVersion: b.keyVersion, keep: b.keep })
      return put(space, item, b)
    }
    const n = note('Plan', 'one')
    alice.manager.engine(id)!.upsert(n, { immediate: true })
    await settle(alice.manager.engine(id))
    await bob.manager.sync(id)
    bob.manager.engine(id)!.update(n.id, { body: 'two' }, { immediate: true })
    await settle(bob.manager.engine(id))
    expect(sent).toEqual([{ keyVersion: 1, keep: true }])

    // The notebook moves to a new key; Bob's app hasn't heard and edits under the old one.
    await alice.manager.removeMember(id, carol.email)
    await settle(alice.manager.engine(id))
    sent.length = 0
    bob.manager.engine(id)!.update(n.id, { body: 'three' }, { immediate: true })
    await settle(bob.manager.engine(id))
    expect(sent.slice(0, 2)).toEqual([
      { keyVersion: 1, keep: true },
      { keyVersion: 2, keep: true },
    ])
    expect(sent.every((x) => x.keep)).toBe(true)
    // The server kept the first edit's copy (the second came within 5 minutes), counted as Bob's.
    expect(db.sqlite.prepare('SELECT item_version, saved_by, kept_by FROM space_item_revisions').all()).toEqual([{ item_version: 1, saved_by: 'alice@example.com', kept_by: 'bob@example.com' }])
  })

  it('moves to a new key on its own after someone leaves', async () => {
    const { alice, bob, id } = await setup()
    await bob.manager.leave(id)
    expect(bob.manager.getSnapshot()).toEqual([])
    await alice.manager.refresh()
    const [space] = alice.manager.getSnapshot()
    expect(space.info.keyVersion).toBe(2)
    expect(space.info.rotateNeeded).toBe(false)
    expect(space.info.members.map((m) => m.email)).toEqual(['alice@example.com', 'carol@example.com'])
  })
})
