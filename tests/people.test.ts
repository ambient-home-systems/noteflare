import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { allowedPeople, isAllowed, PEOPLE_TTL_MS } from '../worker/auth'
import { normalizeEntry } from '../worker/people'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const ADMIN = 'owner@example.com'
const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as never

/** A deployment in dev mode (no Access), with ALLOWED_EMAILS as given; `as(email)` calls /api as that person. */
function deployment(admins = ADMIN) {
  const db = sqliteD1()
  const envFor = (user: string) => ({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, ALLOWED_EMAILS: admins, DB: db }) as never
  const as = (user: string) => (method: string, path: string, json?: unknown, headers: Record<string, string> = {}) =>
    worker.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: { ...(json !== undefined && { 'Content-Type': 'application/json' }), ...headers },
        body: json !== undefined ? JSON.stringify(json) : undefined,
      }) as never,
      envFor(user),
      CTX,
    )
  return { db, as }
}
const json = async <T,>(res: Response) => (await res.json()) as T

describe('who may use NoteFlare', () => {
  it('administrators always; people they add; @domain entries; nobody else (403 not_allowed, naming only them)', async () => {
    const d = deployment()
    expect((await d.as(ADMIN)('GET', '/me')).status).toBe(200)
    const sam = d.as('sam@example.com')
    const refused = await sam('GET', '/me')
    expect(refused.status).toBe(403)
    expect(await json(refused)).toEqual({ error: 'not_allowed', email: 'sam@example.com' })

    expect((await d.as(ADMIN)('POST', '/people', { email: ' Sam@Example.com ' })).status).toBe(201)
    expect((await sam('GET', '/me')).status).toBe(200)

    expect((await d.as('kim@family.org')('GET', '/me')).status).toBe(403)
    expect((await d.as(ADMIN)('POST', '/people', { email: '@family.org' })).status).toBe(201)
    expect((await d.as('kim@family.org')('GET', '/me')).status).toBe(200)
    expect((await d.as('kim@evilfamily.org')('GET', '/me')).status).toBe(403)
  })

  it('stays open to everyone Access lets in when there are no administrators and nobody was added', async () => {
    const d = deployment('')
    expect((await d.as('anyone@example.com')('GET', '/me')).status).toBe(200)
    const me = await json<{ admin: boolean; peopleManaged: boolean }>(await d.as('anyone@example.com')('GET', '/me'))
    expect(me).toMatchObject({ admin: false, peopleManaged: false })
    // Nobody can manage the list then.
    expect((await d.as('anyone@example.com')('GET', '/people')).status).toBe(403)
  })

  it('tells the web app whether you are an administrator', async () => {
    const d = deployment()
    expect(await json(await d.as(ADMIN)('GET', '/me'))).toMatchObject({ admin: true, peopleManaged: true })
    await d.as(ADMIN)('POST', '/people', { email: 'sam@example.com' })
    expect(await json(await d.as('sam@example.com')('GET', '/me'))).toMatchObject({ admin: false, peopleManaged: true })
  })
})

describe('/api/people', () => {
  it('is for administrators only: everyone else gets 403 on every route', async () => {
    const d = deployment()
    await d.as(ADMIN)('POST', '/people', { email: 'sam@example.com' })
    const sam = d.as('sam@example.com')
    expect((await sam('GET', '/people')).status).toBe(403)
    expect((await sam('POST', '/people', { email: 'eve@example.com' })).status).toBe(403)
    expect((await sam('DELETE', '/people/sam%40example.com')).status).toBe(403)
    expect(await json(await sam('GET', '/people'))).toEqual({ error: 'admin_only' })
  })

  it('lists administrators and people, with who added them and when', async () => {
    const d = deployment(`${ADMIN}, @example.org`)
    await d.as(ADMIN)('POST', '/people', { email: 'sam@example.com' })
    const list = await json<{ admins: string[]; people: { email: string; addedBy: string; addedAt: number }[]; editable: boolean }>(await d.as(ADMIN)('GET', '/people'))
    expect(list.admins).toEqual([ADMIN, '@example.org'])
    expect(list.people).toEqual([{ email: 'sam@example.com', addedBy: ADMIN, addedAt: expect.any(Number) }])
    expect(list.editable).toBe(true)
  })

  it('checks what is added: a plausible address or @domain, no duplicates, no administrators', async () => {
    const d = deployment(`${ADMIN}, @boss.com`)
    const add = (email: unknown) => d.as(ADMIN)('POST', '/people', { email })
    for (const bad of ['', 'sam', 'sam@', 'sam@localhost', 'a b@c.com', `${'x'.repeat(250)}@a.com`, 42])
      expect(await json(await add(bad)), String(bad)).toEqual({ error: 'invalid_email' })
    expect((await add('sam@example.com')).status).toBe(201)
    expect(await json(await add('SAM@example.com'))).toEqual({ error: 'already_added' })
    expect(await json(await add(ADMIN))).toEqual({ error: 'is_admin' })
    expect(await json(await add('anyone@boss.com'))).toEqual({ error: 'is_admin' })
    expect(await json(await add('@boss.com'))).toEqual({ error: 'is_admin' })
  })

  it('removes people but never an administrator; removing keeps their data and stops sign-in', async () => {
    const d = deployment()
    await d.as(ADMIN)('POST', '/people', { email: 'sam@example.com' })
    const sam = d.as('sam@example.com')
    await d.db.prepare('INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').bind('sam@example.com', '{}', 'x', 'y').run()
    expect(await json(await sam('GET', '/me'))).toMatchObject({ hasVault: true })
    expect(await json(await d.as(ADMIN)('DELETE', `/people/${encodeURIComponent(ADMIN)}`))).toEqual({ error: 'is_admin' })
    expect((await d.as(ADMIN)('DELETE', '/people/sam%40example.com')).status).toBe(204)
    expect((await sam('GET', '/me')).status).toBe(403)
    expect(await d.db.prepare('SELECT 1 FROM vaults WHERE user_id = ?').bind('sam@example.com').first()).not.toBeNull()
    expect((await d.as(ADMIN)('DELETE', '/people/sam%40example.com')).status).toBe(404)
    // Added again, they're back with what they had.
    await d.as(ADMIN)('POST', '/people', { email: 'sam@example.com' })
    expect(await json(await sam('GET', '/me'))).toMatchObject({ hasVault: true })
  })

  it("stops a removed person's API tokens", async () => {
    const d = deployment()
    await d.as(ADMIN)('POST', '/people', { email: 'sam@example.com' })
    const { token } = await json<{ token: string }>(await d.as('sam@example.com')('POST', '/tokens', { name: 'cli', scope: 'read', expiresInDays: 30 }))
    const v1 = () =>
      worker.fetch(
        new Request('http://localhost/api/v1/me', { headers: { Authorization: `Bearer ${token}` } }) as never,
        { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: ADMIN, DB: d.db } as never,
        CTX,
      )
    const ok = await v1()
    expect(ok.status).toBe(200)
    // The SDK's answer is unchanged: no web-app-only fields.
    expect(await json(ok)).not.toHaveProperty('admin')
    await d.as(ADMIN)('DELETE', '/people/sam%40example.com')
    expect((await v1()).status).toBe(401)
  })

  it('keeps the JSON-only rule for adding (CSRF)', async () => {
    const d = deployment()
    const res = await worker.fetch(
      new Request('http://localhost/api/people', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"email":"x@y.com"}' }) as never,
      { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: ADMIN, ALLOWED_EMAILS: ADMIN, DB: d.db } as never,
      CTX,
    )
    expect(res.status).toBe(415)
  })
})

describe('the people cache', () => {
  it('is kept for 30 seconds per isolate and cleared by a write in the same isolate', async () => {
    const d = deployment()
    const env = { ALLOWED_EMAILS: ADMIN }
    expect(await isAllowed('sam@example.com', env, d.db as never)).toBe(false)
    // A write from elsewhere (another isolate) shows up only once the cache is older than the TTL.
    await d.db.prepare('INSERT INTO allowed_people (email, added_by, added_at) VALUES (?, ?, ?)').bind('sam@example.com', ADMIN, 1).run()
    expect(await isAllowed('sam@example.com', env, d.db as never)).toBe(false)
    expect(await allowedPeople(d.db as never, Date.now() + PEOPLE_TTL_MS + 1)).toEqual(['sam@example.com'])
    // A write through the API in this isolate clears it straight away.
    expect((await d.as(ADMIN)('DELETE', '/people/sam%40example.com')).status).toBe(204)
    expect(await isAllowed('sam@example.com', env, d.db as never)).toBe(false)
    expect((await d.as(ADMIN)('POST', '/people', { email: 'sam@example.com' })).status).toBe(201)
    expect(await isAllowed('sam@example.com', env, d.db as never)).toBe(true)
  })
})

describe('adding someone to a shared notebook', () => {
  it('says when the address may not use NoteFlare, apart from not having set it up yet', async () => {
    const d = deployment()
    await d.as(ADMIN)('POST', '/people', { email: 'sam@example.com' })
    expect(await json(await d.as(ADMIN)('GET', '/keys/eve%40example.com'))).toEqual({ error: 'not_allowed' })
    const notYet = await d.as(ADMIN)('GET', '/keys/sam%40example.com')
    expect(notYet.status).toBe(404)
  })
})

describe('normalizeEntry', () => {
  it('lowercases and trims addresses and @domains, and refuses the rest', () => {
    expect(normalizeEntry(' Sam@Example.COM ')).toBe('sam@example.com')
    expect(normalizeEntry('@Family.org')).toBe('@family.org')
    expect(normalizeEntry('family.org')).toBeNull()
    expect(normalizeEntry('a@b@c.com')).toBeNull()
  })
})

describe('before the allowed_people migration is applied', () => {
  it('lets administrators in, and stays open with no administrators, instead of failing every request', async () => {
    const broken = { prepare: () => ({ all: async () => { throw new Error('no such table: allowed_people') } }) } as never
    expect(await isAllowed(ADMIN, { ALLOWED_EMAILS: ADMIN }, broken)).toBe(true)
    expect(await isAllowed('sam@example.com', { ALLOWED_EMAILS: ADMIN }, broken)).toBe(false)
    expect(await isAllowed('sam@example.com', { ALLOWED_EMAILS: '' }, broken)).toBe(true)
  })
})
