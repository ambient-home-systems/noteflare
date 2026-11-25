import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { createIdentity, createSpaceKey, encryptSpaceMeta, wrapSpaceKey, type Identity } from '../packages/client/src/keys'
import { MAX_SPACE_INVITES, type SpaceInvite } from '../shared/types'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const SPACE = '7d4e2f10-3c5b-4a6d-8e9f-0a1b2c3d4e5f'
const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as never
const dek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

/** A deployment in dev mode; `admins` is ALLOWED_EMAILS (empty: everyone may sign in). */
function deployment(admins = '') {
  const db = sqliteD1()
  const as = (user: string) => {
    const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, ALLOWED_EMAILS: admins, DB: db } as never
    return (method: string, path: string, json?: unknown) =>
      worker.fetch(
        new Request(`http://localhost/api${path}`, {
          method,
          headers: json !== undefined ? { 'Content-Type': 'application/json' } : {},
          body: json !== undefined ? JSON.stringify(json) : undefined,
        }) as never,
        env,
        CTX,
      )
  }
  return { db, as }
}
type Call = ReturnType<ReturnType<typeof deployment>['as']>
const body = async <T,>(res: Response) => (await res.json()) as T

async function publish(call: Call): Promise<Identity> {
  const id = await createIdentity(await dek())
  expect((await call('PUT', '/keys/me', { publicKey: id.publicKey, wrappedPrivate: id.wrappedPrivate })).status).toBe(201)
  return id
}

/** Alice owns a space; Bob is an editor in it. */
async function setup(admins = '') {
  const d = deployment(admins)
  const alice = d.as('alice@example.com')
  const bob = d.as('bob@example.com')
  const aliceId = await publish(alice)
  const bobId = await publish(bob)
  const v1 = await createSpaceKey()
  const meta = await encryptSpaceMeta(v1.key, SPACE, { name: 'Family' })
  expect((await alice('POST', '/spaces', { id: SPACE, meta, wrappedKey: await wrapSpaceKey(v1.raw, SPACE, 1, 'alice@example.com', aliceId.publicKey) })).status).toBe(201)
  const addMember = async (email: string, publicKey: string, role: 'editor' | 'viewer') =>
    alice('POST', `/spaces/${SPACE}/members`, { email, role, keyVersion: 1, wrappedKey: await wrapSpaceKey(v1.raw, SPACE, 1, email, publicKey) })
  expect((await addMember('bob@example.com', bobId.publicKey, 'editor')).status).toBe(201)
  return { d, alice, bob, addMember }
}

const invite = (call: Call, email: unknown, role: unknown = 'viewer') => call('POST', `/spaces/${SPACE}/invites`, { email, role })
const invites = async (call: Call) => body<SpaceInvite[]>(await call('GET', `/spaces/${SPACE}/invites`))

describe('pending invites to a shared notebook', () => {
  it('the owner creates, lists and removes them; the email is normalised and the role kept', async () => {
    const { alice } = await setup()
    const made = await invite(alice, '  Gran@Example.com ')
    expect(made.status).toBe(201)
    expect(await body(made)).toMatchObject({ spaceId: SPACE, email: 'gran@example.com', role: 'viewer', invitedBy: 'alice@example.com', ready: false })
    // Inviting again changes the role, and doesn't make a second row.
    expect((await invite(alice, 'gran@example.com', 'editor')).status).toBe(200)
    const list = await invites(alice)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ email: 'gran@example.com', role: 'editor', ready: false })
    expect(await body<SpaceInvite[]>(await alice('GET', '/space-invites'))).toHaveLength(1)

    expect((await alice('DELETE', `/spaces/${SPACE}/invites/${encodeURIComponent('Gran@example.com')}`)).status).toBe(204)
    expect(await invites(alice)).toEqual([])
    expect((await alice('DELETE', `/spaces/${SPACE}/invites/gran%40example.com`)).status).toBe(404)
  })

  it('refuses bad input, yourself, members and more than the cap', async () => {
    const { alice } = await setup()
    for (const bad of [null, { email: 'not-an-email', role: 'editor' }, { email: 'x@example.com', role: 'owner' }, { email: 'x@example.com' }, { email: 42, role: 'viewer' }]) {
      expect((await alice('POST', `/spaces/${SPACE}/invites`, bad)).status).toBe(400)
    }
    expect((await invite(alice, 'alice@example.com')).status).toBe(400)
    const member = await invite(alice, 'bob@example.com')
    expect(member.status).toBe(409)
    expect(await body(member)).toMatchObject({ error: 'already_member' })

    for (let i = 0; i < MAX_SPACE_INVITES; i++) expect((await invite(alice, `p${i}@example.com`)).status).toBe(201)
    const over = await invite(alice, 'one-more@example.com')
    expect(over.status).toBe(409)
    expect(await body(over)).toMatchObject({ error: 'too_many_invites' })
    // Changing the role of one already there still works at the cap.
    expect((await invite(alice, 'p0@example.com', 'editor')).status).toBe(200)
  })

  it('is for the owner only: other members get 403, anyone else 404', async () => {
    const { alice, d, bob } = await setup()
    await invite(alice, 'gran@example.com')
    const eve = d.as('eve@example.com')
    expect((await bob('GET', `/spaces/${SPACE}/invites`)).status).toBe(403)
    expect((await invite(bob, 'x@example.com')).status).toBe(403)
    expect((await bob('DELETE', `/spaces/${SPACE}/invites/gran%40example.com`)).status).toBe(403)
    expect((await eve('GET', `/spaces/${SPACE}/invites`)).status).toBe(404)
    expect((await invite(eve, 'x@example.com')).status).toBe(404)
    expect((await eve('DELETE', `/spaces/${SPACE}/invites/gran%40example.com`)).status).toBe(404)
    // Their own lists of invites hold nothing of Alice's.
    expect(await body(await bob('GET', '/space-invites'))).toEqual([])
    expect(await body(await eve('GET', '/space-invites'))).toEqual([])
    expect(await invites(alice)).toHaveLength(1)
  })

  it('turns ready once the invitee has set up NoteFlare, and goes when they are added', async () => {
    const { alice, d, addMember } = await setup()
    await invite(alice, 'gran@example.com')
    expect((await invites(alice))[0].ready).toBe(false)

    const granId = await publish(d.as('gran@example.com'))
    expect((await invites(alice))[0].ready).toBe(true)
    expect((await body<SpaceInvite[]>(await alice('GET', '/space-invites')))[0]).toMatchObject({ email: 'gran@example.com', ready: true })

    expect((await addMember('gran@example.com', granId.publicKey, 'viewer')).status).toBe(201)
    expect(await invites(alice)).toEqual([])
  })

  it('go with the notebook when it is deleted', async () => {
    const { alice, d } = await setup()
    await invite(alice, 'gran@example.com')
    expect((await alice('DELETE', `/spaces/${SPACE}`)).status).toBe(204)
    expect(await d.db.prepare('SELECT COUNT(*) AS n FROM space_invites').first<{ n: number }>()).toEqual({ n: 0 })
    expect(await body(await alice('GET', '/space-invites'))).toEqual([])
  })

  it('says when the address may not sign in to NoteFlare, to the owner only', async () => {
    const { alice, bob } = await setup('alice@example.com, bob@example.com')
    const refused = await invite(alice, 'stranger@example.com')
    expect(refused.status).toBe(403)
    expect(await body(refused)).toEqual({ error: 'not_allowed' })
    // A member who isn't the owner learns nothing about the list.
    expect(await body(await invite(bob, 'stranger@example.com'))).toEqual({ error: 'owner_only' })
    expect((await alice('POST', '/people', { email: 'stranger@example.com' })).status).toBe(201)
    expect((await invite(alice, 'stranger@example.com')).status).toBe(201)
  })
})
