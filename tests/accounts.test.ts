/**
 * Built-in sign-in, phase 4 (docs/LOGIN-PLAN.md): invites, sign-in links, the setup code, and the
 * lists of signed-in and trusted browsers. Sign-in keys are random 32-byte values: the server never
 * checks how they were made.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { clearSettingsCache } from '../worker/setup'
import { createSession, SESSION_COOKIE } from '../worker/sessions'
import { DEVICE_COOKIE } from '../worker/signIn'
import { JOIN_TTL_MS, SIGNIN_LINK_TTL_MS } from '../worker/invites'
import { hashToken } from '../worker/tokens'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const HOST = 'https://notes.example.com'
const ADMIN = 'owner@example.com'
const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as never
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const key = () => b64(crypto.getRandomValues(new Uint8Array(32)))
const vault = () => ({
  kdf: { name: 'argon2id', salt: b64(new Uint8Array(16).fill(5)), memoryKiB: 65536, iterations: 3, parallelism: 1 },
  wrappedDek: b64(new Uint8Array(60).fill(1)),
  recoveryDek: b64(new Uint8Array(60).fill(2)),
  version: 0,
})

function deployment(vars: Record<string, unknown> = {}) {
  const db = sqliteD1()
  const env: Record<string, unknown> = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: ADMIN, AUTH_MODE: 'builtin', DB: db, ...vars }
  const call = async (method: string, path: string, json?: unknown, cookie?: string) => {
    const headers: Record<string, string> = { Origin: HOST }
    if (json !== undefined) headers['Content-Type'] = 'application/json'
    if (cookie) headers.Cookie = cookie
    const res = await worker.fetch(new Request(`${HOST}${path}`, { method, headers, body: json !== undefined ? JSON.stringify(json) : undefined }) as never, env as never, CTX)
    const text = await res.text()
    let body: any = null
    try {
      body = JSON.parse(text)
    } catch {
      /* empty */
    }
    return { status: res.status, body, text, cookies: res.headers.getSetCookie() }
  }
  const sessionFor = async (email: string) => `${SESSION_COOKIE}=${(await createSession(db as never, email)).token}`
  const addVault = (email: string) =>
    db.sqlite.prepare(`INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES (?, '{}', 'AA==', 'AA==', 1, 0, 0)`).run(email)
  const setupCode = () => (db.sqlite.prepare(`SELECT value FROM settings WHERE key = 'setup_code'`).get() as { value: string } | undefined)?.value
  return { db, env, call, sessionFor, addVault, setupCode }
}
type D = ReturnType<typeof deployment>

/** An administrator with a vault and a session. */
async function admin(d: D) {
  d.addVault(ADMIN)
  return d.sessionFor(ADMIN)
}

beforeEach(() => clearSettingsCache())

describe('invites', () => {
  it('adding someone by address returns a link to join, once; the list shows it, never its token', async () => {
    const d = deployment()
    const me = await admin(d)
    const res = await d.call('POST', '/api/people', { email: 'Sam@Example.com' }, me)
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ email: 'sam@example.com', invite: { kind: 'join' } })
    expect(res.body.invite.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(res.body.invite.expiresAt - Date.now()).toBeGreaterThan(JOIN_TTL_MS - 60_000)
    const list = await d.call('GET', '/api/people', undefined, me)
    expect(list.body.invites).toEqual([expect.objectContaining({ email: 'sam@example.com', kind: 'join', usedAt: null })])
    expect(list.text).not.toContain(res.body.invite.token)
    expect(JSON.stringify(d.db.sqlite.prepare('SELECT * FROM invites').all())).not.toContain(res.body.invite.token)
  })

  it('a "@domain" entry gets no link: it lets nobody in by itself', async () => {
    const d = deployment()
    const res = await d.call('POST', '/api/people', { email: '@family.org' }, await admin(d))
    expect(res.status).toBe(201)
    expect(res.body.invite).toBeUndefined()
  })

  it('in Access mode, adding someone is as before: no link', async () => {
    const d = deployment({ AUTH_MODE: 'access', DEV_USER_EMAIL: ADMIN })
    const res = await worker.fetch(
      new Request('http://localhost/api/people', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'sam@example.com' }) }) as never,
      d.env as never,
      CTX,
    )
    expect(Object.keys(await res.json()).sort()).toEqual(['addedAt', 'addedBy', 'email'])
    expect((await d.call('POST', '/api/auth/invite/check', { token: 'x' })).status).toBe(404)
  })

  it('joining: the link says who it is for; redeeming it with a new vault makes the account, signs in and trusts the browser', async () => {
    const d = deployment()
    const { token } = (await d.call('POST', '/api/people', { email: 'sam@example.com' }, await admin(d))).body.invite
    expect((await d.call('POST', '/api/auth/invite/check', { token })).body).toEqual({ email: 'sam@example.com', hasVault: false })
    const keys = { authKey: key(), recoveryAuthKey: key() }
    const res = await d.call('POST', '/api/auth/invite/redeem', { token, vault: vault(), ...keys })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ version: 1, signIn: { passphrase: true, recovery: true, device: true } })
    expect(res.cookies.map((c) => c.split('=')[0]).sort()).toEqual([DEVICE_COOKIE, SESSION_COOKIE].sort())
    const session = res.cookies.find((c) => c.startsWith(SESSION_COOKIE))!.split(';')[0]
    expect((await d.call('GET', '/api/me', undefined, session)).body).toMatchObject({ email: 'sam@example.com', hasVault: true })
    // Their passphrase now signs in on this browser.
    const login = await d.call('POST', '/api/auth/login', { email: 'sam@example.com', authKey: keys.authKey }, res.cookies.find((c) => c.startsWith(DEVICE_COOKIE))!.split(';')[0])
    expect(login.status).toBe(200)
  })

  it('is single use', async () => {
    const d = deployment()
    const { token } = (await d.call('POST', '/api/people', { email: 'sam@example.com' }, await admin(d))).body.invite
    expect((await d.call('POST', '/api/auth/invite/redeem', { token, vault: vault(), authKey: key(), recoveryAuthKey: key() })).status).toBe(200)
    expect((await d.call('POST', '/api/auth/invite/redeem', { token })).body).toEqual({ error: 'invalid_link' })
    expect((await d.call('POST', '/api/auth/invite/check', { token })).body).toEqual({ error: 'invalid_link' })
  })

  it('two redemptions at once: exactly one gets in', async () => {
    const d = deployment({ ALLOWED_EMAILS: `${ADMIN}, sam@example.com` })
    const me = await admin(d)
    d.addVault('sam@example.com')
    const { token } = (await d.call('POST', '/api/people/sam%40example.com/link', {}, me)).body
    const results = await Promise.all([1, 2, 3].map(() => d.call('POST', '/api/auth/invite/redeem', { token })))
    expect(results.map((r) => r.status).sort()).toEqual([200, 404, 404])
  })

  it('a bad request does not use the link up', async () => {
    const d = deployment()
    const { token } = (await d.call('POST', '/api/people', { email: 'sam@example.com' }, await admin(d))).body.invite
    expect((await d.call('POST', '/api/auth/invite/redeem', { token })).body).toEqual({ error: 'vault_required' })
    expect((await d.call('POST', '/api/auth/invite/redeem', { token, vault: { ...vault(), kdf: { ...vault().kdf, memoryKiB: 1024 } }, authKey: key(), recoveryAuthKey: key() })).status).toBe(400)
    expect((await d.call('POST', '/api/auth/invite/redeem', { token, vault: vault(), authKey: key(), recoveryAuthKey: key() })).status).toBe(200)
  })

  it('expires: 7 days to join', async () => {
    const d = deployment()
    const { token } = (await d.call('POST', '/api/people', { email: 'sam@example.com' }, await admin(d))).body.invite
    d.db.sqlite.prepare('UPDATE invites SET expires_at = ?').run(Date.now() - 1)
    expect((await d.call('POST', '/api/auth/invite/check', { token })).status).toBe(404)
    expect((await d.call('POST', '/api/auth/invite/redeem', { token, vault: vault(), authKey: key(), recoveryAuthKey: key() })).status).toBe(404)
  })

  it('is bound to its address: it makes that account and no other, and stops when they are removed', async () => {
    const d = deployment()
    const me = await admin(d)
    const { token } = (await d.call('POST', '/api/people', { email: 'sam@example.com' }, me)).body.invite
    await d.call('POST', '/api/auth/invite/redeem', { token, email: 'eve@example.com', vault: vault(), authKey: key(), recoveryAuthKey: key() })
    expect(d.db.sqlite.prepare(`SELECT user_id FROM vaults WHERE user_id != ?`).all(ADMIN)).toEqual([{ user_id: 'sam@example.com' }])
    const second = (await d.call('POST', '/api/people', { email: 'kim@example.com' }, me)).body.invite.token
    await d.call('DELETE', '/api/people/kim%40example.com', undefined, me)
    expect((await d.call('POST', '/api/auth/invite/redeem', { token: second, vault: vault(), authKey: key(), recoveryAuthKey: key() })).body).toEqual({
      error: 'not_allowed',
      email: 'kim@example.com',
    })
  })

  it('"New link" replaces an unused one, which stops working', async () => {
    const d = deployment()
    const me = await admin(d)
    const first = (await d.call('POST', '/api/people', { email: 'sam@example.com' }, me)).body.invite.token
    const next = await d.call('POST', '/api/people/sam%40example.com/link', {}, me)
    expect(next.status).toBe(201)
    expect((await d.call('POST', '/api/auth/invite/check', { token: first })).status).toBe(404)
    expect((await d.call('POST', '/api/auth/invite/check', { token: next.body.token })).status).toBe(200)
  })
})

describe('sign-in links', () => {
  it('for someone with a vault: 24 hours, signs them in once, changes nothing in their vault', async () => {
    const d = deployment({ ALLOWED_EMAILS: `${ADMIN}, sam@example.com` })
    const me = await admin(d)
    d.addVault('sam@example.com')
    const before = d.db.sqlite.prepare(`SELECT * FROM vaults WHERE user_id = 'sam@example.com'`).get()
    const link = (await d.call('POST', '/api/people/sam%40example.com/link', {}, me)).body
    expect(link.kind).toBe('signin')
    expect(link.expiresAt - Date.now()).toBeLessThanOrEqual(SIGNIN_LINK_TTL_MS)
    expect((await d.call('POST', '/api/auth/invite/check', { token: link.token })).body).toEqual({ email: 'sam@example.com', hasVault: true })
    const res = await d.call('POST', '/api/auth/invite/redeem', { token: link.token, vault: vault(), authKey: key(), recoveryAuthKey: key() })
    expect(res.status).toBe(200)
    expect(d.db.sqlite.prepare(`SELECT * FROM vaults WHERE user_id = 'sam@example.com'`).get()).toEqual(before)
    expect((await d.call('POST', '/api/auth/invite/redeem', { token: link.token })).status).toBe(404)
  })

  it('only administrators make links, only for someone allowed, only in built-in mode', async () => {
    const d = deployment({ ALLOWED_EMAILS: `${ADMIN}` })
    const me = await admin(d)
    await d.call('POST', '/api/people', { email: 'sam@example.com' }, me)
    const sam = await d.sessionFor('sam@example.com')
    d.addVault('sam@example.com')
    expect((await d.call('POST', '/api/people/owner%40example.com/link', {}, sam)).body).toEqual({ error: 'admin_only' })
    expect((await d.call('POST', '/api/people/stranger%40example.com/link', {}, me)).body).toEqual({ error: 'not_allowed' })
    expect((await d.call('POST', '/api/people/%40example.com/link', {}, me)).body).toEqual({ error: 'invalid_email' })
    d.env.AUTH_MODE = 'access'
    d.env.DEV_USER_EMAIL = ADMIN
    const res = await worker.fetch(new Request('http://localhost/api/people/sam%40example.com/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }) as never, d.env as never, CTX)
    expect(res.status).toBe(404)
  })
})

describe('the setup code', () => {
  it('a fresh deployment: 401 says first run; the code is made, to be read from D1', async () => {
    const d = deployment()
    expect(d.setupCode()).toBeUndefined()
    const res = await d.call('GET', '/api/me')
    expect(res.body).toEqual({ error: 'unauthorized', login: 'builtin', firstRun: true })
    expect(d.setupCode()).toMatch(/^[0-9a-f]{64}$/)
    expect(res.text).not.toContain(d.setupCode()!)
  })

  it('with no administrators, the first-run screen is told to say so', async () => {
    const d = deployment({ ALLOWED_EMAILS: '' })
    expect((await d.call('GET', '/api/me')).body).toEqual({ error: 'unauthorized', login: 'builtin', firstRun: true, noAdmins: true })
  })

  it('the first administrator: the code, then a new vault; the code is replaced after use', async () => {
    const d = deployment()
    await d.call('GET', '/api/me')
    const code = d.setupCode()!
    // First call: the code is right, there's no vault yet: say so, without using the code up.
    expect((await d.call('POST', '/api/auth/bootstrap', { email: ADMIN, setupCode: code })).status).toBe(409)
    expect(d.setupCode()).toBe(code)
    const res = await d.call('POST', '/api/auth/bootstrap', { email: ' Owner@Example.com ', setupCode: code.toUpperCase(), vault: vault(), authKey: key(), recoveryAuthKey: key() })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ version: 1, signIn: { passphrase: true, recovery: true, device: true } })
    expect(d.setupCode()).toMatch(/^[0-9a-f]{64}$/)
    expect(d.setupCode()).not.toBe(code)
    expect((await d.call('POST', '/api/auth/bootstrap', { email: ADMIN, setupCode: code })).body).toEqual({ error: 'invalid_credentials' })
  })

  it('an administrator who is locked out signs in with it; their vault is untouched', async () => {
    const d = deployment()
    d.addVault(ADMIN)
    await d.call('GET', '/api/me')
    const before = d.db.sqlite.prepare('SELECT * FROM vaults').get()
    const res = await d.call('POST', '/api/auth/bootstrap', { email: ADMIN, setupCode: d.setupCode() })
    expect(res.status).toBe(200)
    expect(d.db.sqlite.prepare('SELECT * FROM vaults').get()).toEqual(before)
  })

  it('only for addresses named in ALLOWED_EMAILS: not a "@domain" match, not someone added, not a wrong code', async () => {
    const d = deployment({ ALLOWED_EMAILS: `${ADMIN}, @family.org` })
    await d.call('GET', '/api/me')
    const code = d.setupCode()!
    d.db.sqlite.prepare(`INSERT INTO allowed_people (email, added_by, added_at) VALUES ('sam@example.com', ?, 0)`).run(ADMIN)
    const refused = { error: 'invalid_credentials' }
    for (const email of ['kim@family.org', 'sam@example.com', 'stranger@example.com']) {
      expect((await d.call('POST', '/api/auth/bootstrap', { email, setupCode: code, vault: vault(), authKey: key(), recoveryAuthKey: key() })).body).toEqual(refused)
    }
    expect((await d.call('POST', '/api/auth/bootstrap', { email: ADMIN, setupCode: '0'.repeat(64) })).body).toEqual(refused)
    expect((await d.call('POST', '/api/auth/bootstrap', { email: ADMIN, setupCode: code.slice(0, 63) })).body).toEqual(refused)
    expect((await d.call('POST', '/api/auth/bootstrap', { email: ADMIN })).body).toEqual(refused)
    expect(d.setupCode()).toBe(code)
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM vaults').get()).toEqual({ n: 0 })
  })

  it('with no administrator named anywhere, the code names the first one, saved in D1, once', async () => {
    const d = deployment({ ALLOWED_EMAILS: '' })
    await d.call('GET', '/api/me')
    const code = d.setupCode()!
    const saved = () => d.db.sqlite.prepare(`SELECT value FROM settings WHERE key = 'allowed_emails'`).get()
    // A wrong code names nobody; the first call with the right one doesn't use it up or save anything.
    expect((await d.call('POST', '/api/auth/bootstrap', { email: 'kim@example.com', setupCode: '0'.repeat(64), vault: vault(), authKey: key(), recoveryAuthKey: key() })).body).toEqual({ error: 'invalid_credentials' })
    expect((await d.call('POST', '/api/auth/bootstrap', { email: 'kim@example.com', setupCode: code })).status).toBe(409)
    expect(saved()).toBeUndefined()
    expect(d.setupCode()).toBe(code)
    const res = await d.call('POST', '/api/auth/bootstrap', { email: ' Kim@Example.com ', setupCode: code, vault: vault(), authKey: key(), recoveryAuthKey: key() })
    expect(res.status).toBe(200)
    expect(saved()).toEqual({ value: 'kim@example.com' })
    expect(d.setupCode()).not.toBe(code)
    // Their very next request sees it: signed in, and an administrator.
    const cookie = res.cookies.map((c) => c.split(';')[0]).join('; ')
    expect((await d.call('GET', '/api/me', undefined, cookie)).body).toMatchObject({ email: 'kim@example.com', admin: true })
    // From now on the rule is the usual one: the new code works only for the administrator.
    expect((await d.call('GET', '/api/me')).body).toEqual({ error: 'unauthorized', login: 'builtin' })
    const next = d.setupCode()!
    expect((await d.call('POST', '/api/auth/bootstrap', { email: 'sam@example.com', setupCode: next, vault: vault(), authKey: key(), recoveryAuthKey: key() })).body).toEqual({ error: 'invalid_credentials' })
    expect(saved()).toEqual({ value: 'kim@example.com' })
  })

  it('a first administrator named meanwhile (in D1) wins over a code used at the same time', async () => {
    const d = deployment({ ALLOWED_EMAILS: '' })
    await d.call('GET', '/api/me')
    const code = d.setupCode()!
    // This isolate still thinks nobody is named, but another request named kim a moment ago.
    d.db.sqlite.prepare(`INSERT INTO settings (key, value) VALUES ('allowed_emails', 'kim@example.com')`).run()
    const res = await d.call('POST', '/api/auth/bootstrap', { email: 'sam@example.com', setupCode: code, vault: vault(), authKey: key(), recoveryAuthKey: key() })
    expect(res.body).toEqual({ error: 'invalid_credentials' })
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM vaults').get()).toEqual({ n: 0 })
  })

  it('is 404 in Access mode', async () => {
    const d = deployment({ AUTH_MODE: 'access' })
    expect((await d.call('POST', '/api/auth/bootstrap', { email: ADMIN, setupCode: 'x' })).status).toBe(404)
  })
})

describe('signed-in and trusted browsers', () => {
  it('lists your sessions with this one marked; ends one, or every other', async () => {
    const d = deployment()
    const me = await admin(d)
    const other = await d.sessionFor(ADMIN)
    const third = await d.sessionFor(ADMIN)
    const theirs = await d.sessionFor('sam@example.com')
    const list = (await d.call('GET', '/api/auth/sessions', undefined, me)).body
    expect(list).toHaveLength(3)
    expect(list.filter((s: { current: boolean }) => s.current)).toHaveLength(1)
    const otherId = (d.db.sqlite.prepare('SELECT id FROM sessions WHERE hash = ?').get(await hashToken(other.split('=')[1])) as { id: string }).id
    const theirId = (d.db.sqlite.prepare('SELECT id FROM sessions WHERE hash = ?').get(await hashToken(theirs.split('=')[1])) as { id: string }).id
    expect((await d.call('DELETE', `/api/auth/sessions/${theirId}`, undefined, me)).status).toBe(404) // not yours
    expect((await d.call('DELETE', `/api/auth/sessions/${otherId}`, undefined, me)).status).toBe(204)
    expect((await d.call('GET', '/api/me', undefined, other)).status).toBe(401)
    expect((await d.call('DELETE', '/api/auth/sessions', undefined, me)).status).toBe(204)
    expect((await d.call('GET', '/api/me', undefined, third)).status).toBe(401)
    expect((await d.call('GET', '/api/me', undefined, me)).status).toBe(200)
    expect((await d.call('GET', '/api/me', undefined, theirs)).status).not.toBe(401)
  })

  it('lists trusted browsers with this one marked; Forget means the passphrase alone no longer signs in there', async () => {
    const d = deployment()
    const keys = { authKey: key(), recoveryAuthKey: key() }
    await d.call('GET', '/api/me')
    const made = await d.call('POST', '/api/auth/bootstrap', { email: ADMIN, setupCode: d.setupCode(), vault: vault(), ...keys })
    const cookies = made.cookies.map((c) => c.split(';')[0]).join('; ')
    const list = (await d.call('GET', '/api/auth/devices', undefined, cookies)).body
    expect(list).toEqual([expect.objectContaining({ current: true })])
    expect((await d.call('DELETE', `/api/auth/devices/${list[0].id}`, undefined, cookies)).status).toBe(204)
    const device = made.cookies.find((c) => c.startsWith(DEVICE_COOKIE))!.split(';')[0]
    expect((await d.call('POST', '/api/auth/login', { email: ADMIN, authKey: keys.authKey }, device)).body).toEqual({ error: 'second_factor_required', methods: [] })
  })
})
