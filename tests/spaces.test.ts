import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { purgeSpaceTrash } from '../worker/spaces'
import {
  createIdentity,
  createSpaceKey,
  decryptSpaceItem,
  decryptSpaceMeta,
  encryptSpaceItem,
  encryptSpaceMeta,
  openPreviousKey,
  sealPreviousKey,
  unwrapSpaceKey,
  wrapSpaceKey,
  type Identity,
} from '../packages/client/src/keys'
import type { SpaceInfo, SpaceItem, SpaceKeyLink } from '../shared/types'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))
afterEach(() => vi.useRealTimers())

const SPACE = '7d4e2f10-3c5b-4a6d-8e9f-0a1b2c3d4e5f'
const ITEM = '11111111-2222-4333-8444-555555555555'
const ITEM2 = '22222222-3333-4444-8555-666666666666'
const dek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

function deployment() {
  const db = sqliteD1()
  const as = (user: string) => {
    const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, DB: db } as never
    return (method: string, path: string, json?: unknown) =>
      worker.fetch(
        new Request(`http://localhost/api${path}`, {
          method,
          headers: json !== undefined ? { 'Content-Type': 'application/json' } : {},
          body: json !== undefined ? JSON.stringify(json) : undefined,
        }) as never,
        env,
        {} as never,
      )
  }
  return { db, as }
}
const body = async <T,>(res: Response) => (await res.json()) as T

/** A person with a published identity key. */
async function person(d: ReturnType<typeof deployment>, email: string) {
  const call = d.as(email)
  const id: Identity = await createIdentity(await dek())
  expect((await call('PUT', '/keys/me', { publicKey: id.publicKey, wrappedPrivate: id.wrappedPrivate })).status).toBe(201)
  return { email, call, id }
}

const note = (title: string) => ({ title, body: `${title} body`, color: 'default' as const, labels: [] })

describe('identity keys', () => {
  it('are published once, can be re-wrapped but not replaced, and found by email', async () => {
    const d = deployment()
    const alice = await person(d, 'alice@example.com')
    const other = await createIdentity(await dek())
    expect((await alice.call('PUT', '/keys/me', { publicKey: other.publicKey, wrappedPrivate: other.wrappedPrivate })).status).toBe(409)
    expect((await alice.call('PUT', '/keys/me', { publicKey: alice.id.publicKey, wrappedPrivate: other.wrappedPrivate })).status).toBe(200)
    expect(await body(await alice.call('GET', '/keys/me'))).toMatchObject({ publicKey: alice.id.publicKey })
    expect(await body(await d.as('bob@example.com')('GET', '/keys/Alice%40Example.com'))).toEqual({ email: 'alice@example.com', publicKey: alice.id.publicKey })
    expect((await alice.call('GET', '/keys/nobody%40example.com')).status).toBe(404)
    expect((await d.as('new@example.com')('GET', '/keys/me')).status).toBe(404)
  })
})

describe('a shared notebook', () => {
  async function setup() {
    const d = deployment()
    const alice = await person(d, 'alice@example.com')
    const bob = await person(d, 'bob@example.com')
    const carol = await person(d, 'carol@example.com')
    const v1 = await createSpaceKey()
    const meta = await encryptSpaceMeta(v1.key, SPACE, { name: 'Family' })
    expect((await d.as('nokey@example.com')('POST', '/spaces', { id: SPACE, meta, wrappedKey: 'AAAA' })).status).toBe(409)
    const created = await alice.call('POST', '/spaces', { id: SPACE, meta, wrappedKey: await wrapSpaceKey(v1.raw, SPACE, 1, alice.email, alice.id.publicKey) })
    expect(created.status).toBe(201)
    const add = async (who: typeof bob, role: 'editor' | 'viewer') =>
      alice.call('POST', `/spaces/${SPACE}/members`, { email: who.email, role, keyVersion: 1, wrappedKey: await wrapSpaceKey(v1.raw, SPACE, 1, who.email, who.id.publicKey) })
    expect((await add(bob, 'editor')).status).toBe(201)
    expect((await add(carol, 'viewer')).status).toBe(201)
    return { d, alice, bob, carol, v1, meta, add }
  }

  it('reaches each member with the key wrapped for them, and they read what others write', async () => {
    const { alice, bob, v1, add } = await setup()
    expect((await add(bob, 'editor')).status).toBe(409)
    expect((await bob.call('POST', `/spaces/${SPACE}/members`, { email: 'x@example.com', role: 'editor', keyVersion: 1, wrappedKey: 'AAAA' })).status).toBe(403)
    expect((await alice.call('POST', `/spaces/${SPACE}/members`, { email: 'nokey@example.com', role: 'editor', keyVersion: 1, wrappedKey: 'AAAA' })).status).toBe(404)
    expect((await alice.call('POST', `/spaces/${SPACE}/members`, { email: 'nokey@example.com', role: 'editor', keyVersion: 7, wrappedKey: 'AAAA' })).status).toBe(409)

    const [space] = await body<SpaceInfo[]>(await bob.call('GET', '/spaces'))
    expect(space).toMatchObject({ id: SPACE, role: 'editor', owner: 'alice@example.com', keyVersion: 1, rotateNeeded: false })
    expect(space.members.map((m) => [m.email, m.role])).toEqual([
      ['alice@example.com', 'owner'],
      ['bob@example.com', 'editor'],
      ['carol@example.com', 'viewer'],
    ])
    const key = await unwrapSpaceKey(space.wrappedKey, SPACE, 1, bob.email, bob.id.privateKey)
    expect(key.raw).toEqual(v1.raw)
    expect(await decryptSpaceMeta(key.key, SPACE, space.meta)).toEqual({ name: 'Family' })

    // Alice writes, Bob reads and edits, and the server says who changed it last.
    const sealed = await encryptSpaceItem(v1.key, SPACE, ITEM, note('Groceries'))
    const made = await alice.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...sealed, keyVersion: 1, baseVersion: 0, trashedAt: null })
    expect(made.status).toBe(200)
    const [item] = await body<SpaceItem[]>(await bob.call('GET', `/spaces/${SPACE}/items?since=0`))
    expect(await decryptSpaceItem(key.key, SPACE, ITEM, item.ciphertext, item.iv)).toMatchObject({ title: 'Groceries' })
    const edit = await encryptSpaceItem(key.key, SPACE, ITEM, note('Groceries and milk'))
    const edited = await body<SpaceItem>(await bob.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...edit, keyVersion: 1, baseVersion: 1, trashedAt: null }))
    expect(edited).toMatchObject({ version: 2, updatedBy: 'bob@example.com' })
    // A write based on an old version is a conflict, with the current copy to merge with.
    const stale = await alice.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...sealed, keyVersion: 1, baseVersion: 1, trashedAt: null })
    expect(stale.status).toBe(409)
    expect(await body<{ current: SpaceItem }>(stale)).toMatchObject({ error: 'conflict', current: { version: 2 } })
  })

  it('lets viewers read but not write, and strangers see nothing', async () => {
    const { d, alice, carol, v1 } = await setup()
    const sealed = await encryptSpaceItem(v1.key, SPACE, ITEM, note('Plan'))
    await alice.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...sealed, keyVersion: 1, baseVersion: 0, trashedAt: null })
    expect(await body<unknown[]>(await carol.call('GET', `/spaces/${SPACE}/items?since=0`))).toHaveLength(1)
    expect((await carol.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...sealed, keyVersion: 1, baseVersion: 1, trashedAt: null })).status).toBe(403)
    expect((await carol.call('PUT', `/spaces/${SPACE}/items/${ITEM2}`, { ...sealed, keyVersion: 1, baseVersion: 0, trashedAt: null })).status).toBe(403)
    expect((await carol.call('PATCH', `/spaces/${SPACE}`, { meta: 'AAAA' })).status).toBe(403)
    const dave = d.as('dave@example.com')
    for (const [m, p] of [
      ['GET', `/spaces/${SPACE}/items?since=0`],
      ['GET', `/spaces/${SPACE}/items/${ITEM}`],
      ['GET', `/spaces/${SPACE}/items/index`],
      ['GET', `/spaces/${SPACE}/keys`],
    ]) {
      expect((await dave(m, p)).status, p).toBe(404)
    }
    expect((await dave('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...sealed, keyVersion: 1, baseVersion: 1, trashedAt: null })).status).toBe(404)
    expect(await body(await dave('GET', '/spaces'))).toEqual([])
  })

  it('keeps pin, archive and order to each person', async () => {
    const { alice, bob, carol, v1 } = await setup()
    await alice.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...(await encryptSpaceItem(v1.key, SPACE, ITEM, note('A'))), keyVersion: 1, baseVersion: 0, trashedAt: null })
    expect(await body(await alice.call('PUT', `/spaces/${SPACE}/items/${ITEM}/flags`, { pinned: true, archived: false, position: 5 }))).toMatchObject({ pinned: true, position: 5 })
    expect((await carol.call('PUT', `/spaces/${SPACE}/items/${ITEM}/flags`, { pinned: false, archived: true, position: 1 })).status).toBe(200)
    const [forBob] = await body<SpaceItem[]>(await bob.call('GET', `/spaces/${SPACE}/items?since=0`))
    expect(forBob).toMatchObject({ pinned: false, archived: false })
    const [forCarol] = await body<SpaceItem[]>(await carol.call('GET', `/spaces/${SPACE}/items?since=0`))
    expect(forCarol).toMatchObject({ pinned: false, archived: true, position: 1 })
  })

  it('removes a member by moving to a new key: they lose access, the rest keep reading old notes', async () => {
    const { alice, bob, carol, v1 } = await setup()
    const old = await encryptSpaceItem(v1.key, SPACE, ITEM, note('Before'))
    await alice.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...old, keyVersion: 1, baseVersion: 0, trashedAt: null })

    const v2 = await createSpaceKey()
    const rotate = async (keys: { email: string; wrappedKey: string }[], remove = ['bob@example.com'], keyVersion = 2) =>
      alice.call('POST', `/spaces/${SPACE}/rotate`, {
        keyVersion,
        meta: await encryptSpaceMeta(v2.key, SPACE, { name: 'Family' }),
        previous: await sealPreviousKey(v2.key, SPACE, 1, v1.raw),
        keys,
        remove,
      })
    const forAlice = { email: alice.email, wrappedKey: await wrapSpaceKey(v2.raw, SPACE, 2, alice.email, alice.id.publicKey) }
    const forCarol = { email: carol.email, wrappedKey: await wrapSpaceKey(v2.raw, SPACE, 2, carol.email, carol.id.publicKey) }
    const forBob = { email: bob.email, wrappedKey: await wrapSpaceKey(v2.raw, SPACE, 2, bob.email, bob.id.publicKey) }
    expect((await rotate([forAlice])).status).toBe(400) // Carol stays: she needs the new key
    expect((await rotate([forAlice, forCarol, forBob])).status).toBe(400) // Bob is leaving: he mustn't get it
    expect((await rotate([forAlice, forCarol], ['alice@example.com'])).status).toBe(400)
    expect((await rotate([forAlice, forCarol], ['bob@example.com'], 3)).status).toBe(409)
    expect((await bob.call('POST', `/spaces/${SPACE}/rotate`, {})).status).toBe(400)
    expect((await rotate([forAlice, forCarol])).status).toBe(200)

    // Bob is out; writes under the old key are refused.
    expect((await bob.call('GET', `/spaces/${SPACE}/items?since=0`)).status).toBe(404)
    expect(await body(await bob.call('GET', '/spaces'))).toEqual([])
    const late = await encryptSpaceItem(v1.key, SPACE, ITEM2, note('Late'))
    const refused = await alice.call('PUT', `/spaces/${SPACE}/items/${ITEM2}`, { ...late, keyVersion: 1, baseVersion: 0, trashedAt: null })
    expect(refused.status).toBe(409)
    expect(await body(refused)).toMatchObject({ error: 'stale_key', keyVersion: 2 })

    // Carol opens the new key, walks the chain back, and reads the note written under v1.
    const [space] = await body<SpaceInfo[]>(await carol.call('GET', '/spaces'))
    expect(space.keyVersion).toBe(2)
    const now = await unwrapSpaceKey(space.wrappedKey, SPACE, 2, carol.email, carol.id.privateKey)
    const chain = await body<SpaceKeyLink[]>(await carol.call('GET', `/spaces/${SPACE}/keys`))
    expect(chain.map((l) => l.version)).toEqual([1])
    const was = await openPreviousKey(now.key, SPACE, 1, chain[0].sealed)
    const [item] = await body<SpaceItem[]>(await carol.call('GET', `/spaces/${SPACE}/items?since=0`))
    expect(item.keyVersion).toBe(1)
    expect(await decryptSpaceItem(was.key, SPACE, ITEM, item.ciphertext, item.iv)).toMatchObject({ title: 'Before' })
  })

  it('lets a member leave (the owner then moves to a new key), and the owner delete it', async () => {
    const { alice, bob, carol } = await setup()
    expect((await alice.call('DELETE', `/spaces/${SPACE}/members/me`)).status).toBe(400)
    expect((await carol.call('DELETE', `/spaces/${SPACE}/members/me`)).status).toBe(204)
    const [space] = await body<SpaceInfo[]>(await alice.call('GET', '/spaces'))
    expect(space.rotateNeeded).toBe(true)
    expect(space.members.map((m) => m.email)).toEqual(['alice@example.com', 'bob@example.com'])
    expect((await alice.call('PATCH', `/spaces/${SPACE}/members/bob%40example.com`, { role: 'viewer' })).status).toBe(200)
    expect((await bob.call('DELETE', `/spaces/${SPACE}`)).status).toBe(403)
    expect((await alice.call('DELETE', `/spaces/${SPACE}`)).status).toBe(204)
    expect(await body(await bob.call('GET', '/spaces'))).toEqual([])
  })

  it('stamps the trash time, deletes only from the trash, and empties it after 30 days', async () => {
    const { d, alice, v1 } = await setup()
    const sealed = await encryptSpaceItem(v1.key, SPACE, ITEM, note('Old'))
    await alice.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...sealed, keyVersion: 1, baseVersion: 0, trashedAt: null })
    expect((await alice.call('DELETE', `/spaces/${SPACE}/items/${ITEM}`)).status).toBe(404)
    const trashed = await body<SpaceItem>(await alice.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...sealed, keyVersion: 1, baseVersion: 1, trashedAt: 1 }))
    expect(trashed.trashedAt).toBeGreaterThan(1_000_000)
    await purgeSpaceTrash(d.db as never)
    expect(await body<unknown[]>(await alice.call('GET', `/spaces/${SPACE}/items?since=0`))).toHaveLength(1)
    await purgeSpaceTrash(d.db as never, Date.now() + 31 * 86400_000)
    expect(await body<unknown[]>(await alice.call('GET', `/spaces/${SPACE}/items?since=0`))).toHaveLength(0)
  })
})

describe('live updates for shared notebooks', () => {
  it('tell every member when a shared note or the notebook changes, and only them', async () => {
    const db = sqliteD1()
    const heard: [string, unknown][] = []
    const LIVE = {
      idFromName: (n: string) => n,
      get: (id: string) => ({ fetch: async (_u: string, init: { body: string }) => (heard.push([id, JSON.parse(init.body)]), new Response(null)) }),
    }
    const waits: Promise<unknown>[] = []
    const as = (user: string) => (method: string, path: string, json?: unknown) =>
      worker.fetch(
        new Request(`http://localhost/api${path}`, { method, headers: json !== undefined ? { 'Content-Type': 'application/json' } : {}, body: json !== undefined ? JSON.stringify(json) : undefined }) as never,
        { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, DB: db, LIVE } as never,
        { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
      )
    const people = await Promise.all(['alice@example.com', 'bob@example.com'].map(async (email) => {
      const id = await createIdentity(await dek())
      await as(email)('PUT', '/keys/me', { publicKey: id.publicKey, wrappedPrivate: id.wrappedPrivate })
      return { email, id, call: as(email) }
    }))
    const [alice, bob] = people
    await as('outsider@example.com')('PUT', '/keys/me', { publicKey: (await createIdentity(await dek())).publicKey, wrappedPrivate: 'AAAA' })
    const k = await createSpaceKey()
    await alice.call('POST', '/spaces', { id: SPACE, meta: await encryptSpaceMeta(k.key, SPACE, { name: 'X' }), wrappedKey: await wrapSpaceKey(k.raw, SPACE, 1, alice.email, alice.id.publicKey) })
    heard.length = 0
    await alice.call('POST', `/spaces/${SPACE}/members`, { email: bob.email, role: 'editor', keyVersion: 1, wrappedKey: await wrapSpaceKey(k.raw, SPACE, 1, bob.email, bob.id.publicKey) })
    await Promise.all(waits)
    expect(heard.map(([who, m]) => [who, m])).toEqual([
      ['alice@example.com', { type: 'spaces' }],
      ['bob@example.com', { type: 'spaces' }],
    ])
    heard.length = 0
    const sealed = await encryptSpaceItem(k.key, SPACE, ITEM, note('Hi'))
    await bob.call('PUT', `/spaces/${SPACE}/items/${ITEM}`, { ...sealed, keyVersion: 1, baseVersion: 0, trashedAt: null })
    await Promise.all(waits)
    expect(heard.map(([who]) => who).sort()).toEqual(['alice@example.com', 'bob@example.com'])
    expect(heard[0][1]).toEqual({ type: 'changed', space: SPACE, notes: [{ id: ITEM, version: 1 }] })
    expect(JSON.stringify(heard)).not.toContain(sealed.ciphertext)
  })
})
