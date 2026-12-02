/**
 * Built-in sign-in, phase 1 (docs/LOGIN-PLAN.md): AUTH_MODE, sessions, the origin check, the
 * sign-in routes' gate, sign-out and the clean-up. Access mode must behave exactly as before.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import worker from '../worker/index'
import { clearSettingsCache, explicitAuthMode, resolveAuthMode } from '../worker/setup'
import {
  clearSessionCache,
  clearSessionCookie,
  createSession,
  LOCAL_SESSION_COOKIE,
  readSessionToken,
  SESSION_CACHE_MS,
  SESSION_COOKIE,
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
  SESSION_SEEN_RESOLUTION_MS,
  sessionCookie,
  verifySession,
} from '../worker/sessions'
import { generateToken, hashToken } from '../worker/tokens'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const HOST = 'https://notes.example.com'
const ADMIN = 'owner@example.com'
const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as never
const DAY = 24 * 60 * 60 * 1000

type Db = ReturnType<typeof sqliteD1>
type Opts = { method?: string; cookie?: string; origin?: string | null; json?: unknown; headers?: Record<string, string>; base?: string }

/** A deployment with the given vars; `call` sends one request to it. */
function deployment(vars: Record<string, unknown> = {}) {
  const db = sqliteD1()
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: ADMIN, DB: db, ...vars }
  const call = (path: string, o: Opts = {}) => {
    const base = o.base ?? HOST
    const method = o.method ?? 'GET'
    const headers: Record<string, string> = { ...o.headers }
    if (o.json !== undefined || method === 'POST') headers['Content-Type'] = 'application/json'
    // Like a browser: same-origin requests other than GET carry Origin. `origin: null` sends none.
    if (o.origin !== null && (o.origin !== undefined || method !== 'GET')) headers.Origin = o.origin ?? base
    if (o.cookie) headers.Cookie = o.cookie
    return worker.fetch(
      new Request(`${base}${path}`, { method, headers, body: o.json !== undefined ? JSON.stringify(o.json) : undefined }) as never,
      env as never,
      CTX,
    )
  }
  return { db, env, call }
}
const builtin = (vars: Record<string, unknown> = {}) => deployment({ AUTH_MODE: 'builtin', ...vars })

async function signIn(db: Db, user: string, now = Date.now()) {
  const s = await createSession(db as never, user, 'Chrome', now)
  return { ...s, cookie: `${SESSION_COOKIE}=${s.token}`, local: `${LOCAL_SESSION_COOKIE}=${s.token}` }
}
const addVault = (db: Db, user: string) =>
  db.sqlite.prepare(`INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES (?, '{}', 'AA==', 'AA==', 1, 0, 0)`).run(user)
const sessionRows = (db: Db) => db.sqlite.prepare('SELECT * FROM sessions ORDER BY created_at').all() as { id: string; user_id: string; hash: string; last_seen_at: number; created_at: number }[]
const json = async (res: Response) => (await res.json()) as Record<string, unknown>

beforeEach(() => clearSettingsCache())

describe('AUTH_MODE', () => {
  it('"builtin" or "access" decides; unset, "todo" or anything else follows whether Access is set up', () => {
    expect(explicitAuthMode(' Builtin ')).toBe('builtin')
    expect(explicitAuthMode('ACCESS')).toBe('access')
    for (const v of [undefined, '', 'todo', 'built-in']) expect(explicitAuthMode(v)).toBeNull()
    expect(resolveAuthMode({ AUTH_MODE: 'builtin' }, true)).toBe('builtin')
    expect(resolveAuthMode({ AUTH_MODE: 'access' }, false)).toBe('access')
    expect(resolveAuthMode({}, true)).toBe('access')
    expect(resolveAuthMode({}, false)).toBe('builtin')
    expect(resolveAuthMode({ AUTH_MODE: 'todo' }, false)).toBe('builtin')
    expect(resolveAuthMode({ AUTH_MODE: 'buitlin' }, true)).toBe('access')
  })

  // Phase 5: unset means Access only where Access is set up; a new deployment signs people in itself.
  const me = (vars: Record<string, unknown>, base = HOST) => deployment({ ALLOWED_EMAILS: ADMIN, ...vars }).call('/api/me', { base })
  it('unset, with nothing set up: built-in sign-in', async () => {
    expect(await json(await me({}))).toMatchObject({ error: 'unauthorized', login: 'builtin' })
  })
  it('unset, with the Access variables: Access, as before', async () => {
    expect(await json(await me({ ACCESS_TEAM_DOMAIN: 'https://demo.cloudflareaccess.com', ACCESS_AUD: 'aud' }))).toEqual({ error: 'unauthorized', reason: 'access_not_set_up' })
  })
  it('unset, with Access values the old in-app setup saved in D1: Access, as before (a typo in AUTH_MODE too)', async () => {
    for (const AUTH_MODE of [undefined, 'buitlin']) {
      clearSettingsCache()
      const d = deployment({ ALLOWED_EMAILS: ADMIN, AUTH_MODE })
      d.db.sqlite.exec(`INSERT INTO settings (key, value) VALUES ('access_team_domain', 'https://demo.cloudflareaccess.com'), ('access_aud', 'aud')`)
      expect(await json(await d.call('/api/me'))).toEqual({ error: 'unauthorized', reason: 'access_not_set_up' })
    }
  })
  it('unset, in local development (DEV_USER_EMAIL on localhost): Access dev mode, as before; elsewhere it is ignored', async () => {
    expect(await json(await me({ DEV_USER_EMAIL: ADMIN }, 'http://localhost:8787'))).toMatchObject({ email: ADMIN })
    expect(await json(await me({ DEV_USER_EMAIL: ADMIN }))).toMatchObject({ error: 'unauthorized', login: 'builtin' })
  })
  it('"access" set, with nothing set up: Access, which says it is not set up', async () => {
    expect(await json(await me({ AUTH_MODE: 'access' }))).toEqual({ error: 'unauthorized', reason: 'access_not_set_up' })
  })
  it('unset and built-in by default: with no administrators nobody is allowed, on the public sign-in routes too', async () => {
    const d = deployment({ ALLOWED_EMAILS: '' })
    d.db.sqlite.prepare(`INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES (?, ?, 'AA==', 'AA==', 1, 0, 0)`).run(
      'anyone@example.com',
      JSON.stringify({ name: 'argon2id', salt: 'AwMDAwMDAwMDAwMDAwMDAw==', memoryKiB: 65536, iterations: 3, parallelism: 1 }),
    )
    const res = await d.call('/api/auth/prelogin', { method: 'POST', json: { email: 'anyone@example.com' } })
    expect(res.status).toBe(200)
    // Not allowed, so the real salt is not served: a fake one is.
    expect(((await json(res)).kdf as { salt: string }).salt).not.toBe('AwMDAwMDAwMDAwMDAwMDAw==')
    const s = await signIn(d.db, 'anyone@example.com')
    expect((await d.call('/api/me', { cookie: s.cookie })).status).toBe(403)
  })
})

describe('built-in mode: who you are comes from the session cookie (phase 1 "done when")', () => {
  it('no session: 401 with login "builtin", and firstRun while no vault exists', async () => {
    const d = builtin()
    const res = await d.call('/api/me')
    expect(res.status).toBe(401)
    expect(await json(res)).toEqual({ error: 'unauthorized', login: 'builtin', firstRun: true })
    expect(res.headers.get('Set-Cookie')).toBeNull()
    addVault(d.db, ADMIN)
    expect(await json(await d.call('/api/me'))).toEqual({ error: 'unauthorized', login: 'builtin' })
  })

  it('a session row gets through, as that person, the same as a web session', async () => {
    const d = builtin()
    const s = await signIn(d.db, ADMIN)
    const res = await d.call('/api/me', { cookie: s.cookie })
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ email: ADMIN, auth: 'session', scope: 'write', admin: true })
    // `via` is 'session', so the web-app-only routes work.
    expect((await d.call('/api/tokens', { cookie: s.cookie })).status).toBe(200)
  })

  it('a cookie that no longer signs in gets 401 and is removed', async () => {
    const d = builtin()
    const res = await d.call('/api/me', { cookie: `${SESSION_COOKIE}=${'A'.repeat(43)}` })
    expect(res.status).toBe(401)
    expect(res.headers.get('Set-Cookie')).toBe(`${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Secure`)
  })

  it('takes the session only from the Cookie header, under this host\'s cookie name', async () => {
    const d = builtin()
    const s = await signIn(d.db, ADMIN)
    expect((await d.call('/api/me', { headers: { Authorization: `Bearer ${s.token}` } })).status).toBe(401)
    expect((await d.call(`/api/me?session=${s.token}&${SESSION_COOKIE}=${s.token}`)).status).toBe(401)
    expect((await d.call('/api/me', { headers: { 'X-Session': s.token } })).status).toBe(401)
    // Over https only the __Host- cookie counts; on localhost only the plain one.
    expect((await d.call('/api/me', { cookie: s.local })).status).toBe(401)
    expect((await d.call('/api/me', { cookie: s.cookie, base: 'http://localhost:8787' })).status).toBe(401)
    expect((await d.call('/api/me', { cookie: s.local, base: 'http://localhost:8787' })).status).toBe(200)
    expect((await d.call('/api/me', { cookie: `a=1; ${s.cookie}; b=2` })).status).toBe(200)
  })

  it('ignores an Access JWT, and DEV_USER_EMAIL on localhost', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256')
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchSpy)
    try {
      const TEAM = 'https://demo.cloudflareaccess.com'
      const jwt = await new SignJWT({ email: ADMIN }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(TEAM).setAudience('aud')
        .setIssuedAt().setExpirationTime('5m').sign(privateKey)
      const access = deployment({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: 'aud' })
      expect((await access.call('/api/me', { headers: { 'Cf-Access-Jwt-Assertion': jwt } })).status).toBe(200) // the JWT is good
      const d = builtin({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: 'aud' })
      for (const headers of [{ 'Cf-Access-Jwt-Assertion': jwt }, { Cookie: `CF_Authorization=${jwt}` }]) {
        const res = await d.call('/api/me', { headers })
        expect(res.status).toBe(401)
        expect(await json(res)).toMatchObject({ login: 'builtin' })
      }
    } finally {
      vi.unstubAllGlobals()
    }
    const dev = builtin({ DEV_USER_EMAIL: ADMIN })
    expect((await dev.call('/api/me', { base: 'http://localhost:8787' })).status).toBe(401)
  })

  it('takes the administrators from D1 (allowed_emails) when wrangler.jsonc names none', async () => {
    const d = builtin({ ALLOWED_EMAILS: undefined })
    d.db.sqlite.prepare(`INSERT INTO settings (key, value) VALUES ('allowed_emails', ?)`).run(ADMIN)
    const s = await signIn(d.db, ADMIN)
    expect(await json(await d.call('/api/me', { cookie: s.cookie }))).toMatchObject({ email: ADMIN, admin: true })
    const other = await signIn(d.db, 'sam@example.com')
    expect((await d.call('/api/me', { cookie: other.cookie })).status).toBe(403)
  })

  it('lets nobody in when there are no administrators and nobody was added', async () => {
    const d = builtin({ ALLOWED_EMAILS: '' })
    const s = await signIn(d.db, 'anyone@example.com')
    const res = await d.call('/api/me', { cookie: s.cookie })
    expect(res.status).toBe(403)
    expect(await json(res)).toEqual({ error: 'not_allowed', email: 'anyone@example.com' })
  })

  it('a session for someone not on the list is refused (403 not_allowed, naming only them)', async () => {
    const d = builtin()
    const s = await signIn(d.db, 'sam@example.com')
    expect(await json(await d.call('/api/me', { cookie: s.cookie }))).toEqual({ error: 'not_allowed', email: 'sam@example.com' })
  })

  it('/api/setup (the old in-app Access setup) is gone', async () => {
    const d = builtin({ ALLOWED_EMAILS: ADMIN })
    expect((await json(await d.call('/api/setup'))).needed).toBeUndefined()
    expect((await d.call('/api/setup', { method: 'POST', json: { token: 'x', emails: ADMIN } })).status).not.toBe(200)
  })
})

describe('access mode is unchanged', () => {
  it('ignores a session cookie: no Access token is 401 without "login", and dev mode is who DEV_USER_EMAIL says', async () => {
    const d = deployment({ ACCESS_TEAM_DOMAIN: 'https://demo.cloudflareaccess.com', ACCESS_AUD: 'aud' })
    const s = await signIn(d.db, ADMIN)
    const res = await d.call('/api/me', { cookie: s.cookie })
    expect(res.status).toBe(401)
    expect(await json(res)).toEqual({ error: 'unauthorized', reason: 'access_not_set_up' })
    expect(res.headers.get('Set-Cookie')).toBeNull()

    const dev = deployment({ DEV_USER_EMAIL: 'sam@example.com', ALLOWED_EMAILS: '' })
    const t = await signIn(dev.db, ADMIN)
    const me = await json(await dev.call('/api/me', { cookie: t.local, base: 'http://localhost:8787' }))
    expect(me).toMatchObject({ email: 'sam@example.com' })
  })

  it('needs no Origin on writes (dev mode)', async () => {
    const d = deployment({ DEV_USER_EMAIL: ADMIN })
    const res = await d.call('/api/people', { method: 'POST', json: { email: 'sam@example.com' }, origin: null, base: 'http://localhost:8787' })
    expect(res.status).toBe(201)
  })

  it('has no session sign-out', async () => {
    const d = deployment({ DEV_USER_EMAIL: ADMIN })
    expect((await d.call('/api/auth/signout', { method: 'POST', base: 'http://localhost:8787' })).status).toBe(404)
  })
})

describe('the sign-in routes a stranger may call', () => {
  const PUBLIC = ['/prelogin', '/login', '/recover', '/passkey/options', '/passkey/verify', '/invite/check', '/invite/redeem', '/bootstrap']

  it('are 404 in Access mode, before any limit or D1 work', async () => {
    const limiter = { limit: vi.fn(async () => ({ success: false })) }
    const cases: [Record<string, unknown>, string][] = [
      [{ ACCESS_TEAM_DOMAIN: 'https://demo.cloudflareaccess.com', ACCESS_AUD: 'aud' }, HOST],
      [{ DEV_USER_EMAIL: ADMIN }, 'http://localhost:8787'],
      [{ AUTH_MODE: 'access' }, HOST],
    ]
    for (const [vars, base] of cases) {
      const d = deployment({ ...vars, AUTH_LIMITER: limiter })
      for (const p of PUBLIC) {
        const res = await d.call(`/api/auth${p}`, { method: 'POST', json: {}, base })
        expect(res.status).toBe(404)
        expect(res.headers.get('Cache-Control')).toBe('no-store')
      }
    }
    expect(limiter.limit).not.toHaveBeenCalled()
  })

  it('pass the per-IP AUTH_LIMITER first in built-in mode, with no session needed', async () => {
    const limiter = { limit: vi.fn(async () => ({ success: false })) }
    const d = builtin({ AUTH_LIMITER: limiter })
    for (const p of PUBLIC) {
      const res = await d.call(`/api/auth${p}`, { method: 'POST', json: {}, headers: { 'CF-Connecting-IP': '203.0.113.9' } })
      expect(res.status).toBe(429)
      expect(res.headers.get('Retry-After')).toBe('60')
      expect(res.headers.get('Cache-Control')).toBe('no-store')
    }
    expect(limiter.limit).toHaveBeenCalledTimes(PUBLIC.length)
    expect(limiter.limit).toHaveBeenCalledWith({ key: '203.0.113.9' })
    // Under the limit, they reach their handlers without a session: login answers an empty body with 400, not 401.
    const open = builtin({ AUTH_LIMITER: { limit: async () => ({ success: true }) } })
    const res = await open.call('/api/auth/login', { method: 'POST', json: {} })
    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })

  it('need the origin check and JSON in built-in mode', async () => {
    const d = builtin()
    expect((await d.call('/api/auth/login', { method: 'POST', json: {}, origin: 'https://evil.example' })).status).toBe(403)
    expect((await d.call('/api/auth/login', { method: 'POST', json: {}, origin: null })).status).toBe(403)
    const res = await worker.fetch(
      new Request(`${HOST}/api/auth/login`, { method: 'POST', headers: { Origin: HOST, 'Content-Type': 'text/plain' }, body: '{}' }) as never,
      d.env as never,
      CTX,
    )
    expect(res.status).toBe(415)
  })

  it('are never served on the share host, nor under /api/v1', async () => {
    const d = builtin({ SHARE_HOST: 'share.example.com', AUTH_LIMITER: { limit: async () => ({ success: false }) } })
    for (const p of [...PUBLIC, '/signout']) {
      const res = await d.call(`/api/auth${p}`, { method: 'POST', json: {}, base: 'https://share.example.com' })
      expect(res.status).toBe(404)
      expect(await res.text()).toBe('Not found')
      expect((await d.call(`/api/v1/auth${p}`, { method: 'POST', json: {} })).status).toBe(404)
    }
  })
})

describe('the origin check (built-in mode)', () => {
  it('refuses a write without our own Origin; reads need none', async () => {
    const d = builtin()
    const s = await signIn(d.db, ADMIN)
    const add = (origin: string | null) => d.call('/api/people', { method: 'POST', json: { email: 'sam@example.com' }, cookie: s.cookie, origin })
    for (const origin of [null, 'https://evil.example', 'http://notes.example.com', 'https://notes.example.com.evil.example', 'null']) {
      const res = await add(origin)
      expect(res.status).toBe(403)
      expect(await json(res)).toMatchObject({ error: 'forbidden' })
    }
    expect((await d.call('/api/people/sam%40example.com', { method: 'DELETE', cookie: s.cookie, origin: null })).status).toBe(403)
    expect(sessionRows(d.db)).toHaveLength(1)
    expect((await add(HOST)).status).toBe(201)
    expect((await d.call('/api/people', { cookie: s.cookie, origin: null })).status).toBe(200)
  })

  it('takes a page on another localhost port in development (Vite on :5173, the Worker on :8787)', async () => {
    const d = builtin()
    const s = await signIn(d.db, ADMIN)
    const add = (origin: string, email: string) =>
      d.call('/api/people', { method: 'POST', json: { email }, cookie: s.local, origin, base: 'http://localhost:8787' })
    expect((await add('http://localhost:5173', 'a@example.com')).status).toBe(201)
    expect((await add('http://127.0.0.1:5173', 'b@example.com')).status).toBe(201)
    expect((await add('https://evil.example', 'c@example.com')).status).toBe(403)
  })
})

describe('live sync only connects from our own pages', () => {
  it('a socket upgrade needs our exact origin: an http page on the same host is refused over https', async () => {
    const d = builtin()
    const s = await signIn(d.db, ADMIN)
    const live = (path: string, origin: string | null) => d.call(path, { cookie: s.cookie, origin, headers: { Upgrade: 'websocket' } })
    for (const path of ['/api/live', '/api/live/notes']) {
      for (const origin of ['http://notes.example.com', 'https://notes.example.com:8443', 'https://evil.example', null]) {
        expect((await live(path, origin)).status, `${path} from ${origin}`).toBe(403)
      }
      // Our own origin gets past the check (then there's no live binding in tests).
      expect((await live(path, HOST)).status, path).not.toBe(403)
    }
  })
})

describe('/api/v1 ignores cookies', () => {
  it('a session cookie is no API token, and a token still works in built-in mode', async () => {
    const d = builtin()
    const s = await signIn(d.db, ADMIN)
    const res = await d.call('/api/v1/notes', { cookie: s.cookie })
    expect(res.status).toBe(401)
    expect(await json(res)).toMatchObject({ error: 'unauthorized' })
    expect((await d.call('/api/v1/notes', { headers: { Authorization: `Bearer ${s.token}` } })).status).toBe(401)

    const token = generateToken()
    d.db.sqlite
      .prepare(`INSERT INTO api_tokens (id, user_id, name, prefix, hash, scope, created_at) VALUES ('t1', ?, 'cli', 'nf_x', ?, 'write', 0)`)
      .run(ADMIN, await hashToken(token))
    // No Origin is needed on /api/v1, where cookies never count.
    const viaToken = await d.call('/api/v1/notes', { headers: { Authorization: `Bearer ${token}` }, origin: null })
    expect(viaToken.status).toBe(200)
  })
})

describe('session cookies', () => {
  it('are __Host-, Secure, HttpOnly, SameSite=Strict at Path=/; plain on localhost', () => {
    const req = new Request(`${HOST}/api/auth/login`)
    expect(sessionCookie(req, 'TOKEN')).toBe(`__Host-nf_session=TOKEN; Path=/; Max-Age=${SESSION_MAX_MS / 1000}; HttpOnly; SameSite=Strict; Secure`)
    expect(clearSessionCookie(req)).toBe('__Host-nf_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Secure')
    for (const host of ['http://localhost:8787', 'http://127.0.0.1:8787', 'http://[::1]:8787']) {
      const local = new Request(`${host}/api/me`)
      expect(sessionCookie(local, 'TOKEN')).toBe(`nf_session=TOKEN; Path=/; Max-Age=${SESSION_MAX_MS / 1000}; HttpOnly; SameSite=Strict`)
    }
  })

  it('hold a random 256-bit token; D1 keeps only its SHA-256', async () => {
    const d = builtin()
    const a = await signIn(d.db, ADMIN)
    const b = await signIn(d.db, ADMIN)
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(a.token).not.toBe(b.token)
    const rows = sessionRows(d.db)
    expect(rows.map((r) => r.hash)).toEqual([await hashToken(a.token), await hashToken(b.token)])
    expect(JSON.stringify(rows)).not.toContain(a.token)
    expect(readSessionToken(new Request(HOST, { headers: { Cookie: `${SESSION_COOKIE}=${a.token}x` } }))).toBeNull()
  })
})

describe('session lifetime', () => {
  it('ends 30 days after last use', async () => {
    const d = builtin()
    const t0 = 1_000_000_000_000
    const s = await signIn(d.db, ADMIN, t0)
    expect(await verifySession(d.db as never, s.token, undefined, t0 + SESSION_IDLE_MS - 1)).toEqual({ id: s.id, user: ADMIN })
    clearSessionCache(d.db as never)
    // That use moved last_seen_at, so it lasts another 30 days from then.
    expect(await verifySession(d.db as never, s.token, undefined, t0 + 2 * SESSION_IDLE_MS - 2)).not.toBeNull()
    clearSessionCache(d.db as never)
    expect(await verifySession(d.db as never, s.token, undefined, t0 + 3 * SESSION_IDLE_MS)).toBeNull()
  })

  it('ends 180 days after it began, however often it is used', async () => {
    const d = builtin()
    const t0 = 1_000_000_000_000
    const s = await signIn(d.db, ADMIN, t0)
    for (let t = t0; t < t0 + SESSION_MAX_MS; t += 10 * DAY) {
      clearSessionCache(d.db as never)
      expect(await verifySession(d.db as never, s.token, undefined, t)).not.toBeNull()
    }
    clearSessionCache(d.db as never)
    expect(await verifySession(d.db as never, s.token, undefined, t0 + SESSION_MAX_MS)).toBeNull()
  })

  it('through the routes: an idle or too-old session is 401, and its cookie removed', async () => {
    const d = builtin()
    const idle = await signIn(d.db, ADMIN, Date.now() - SESSION_IDLE_MS - 1000)
    const old = await signIn(d.db, ADMIN)
    d.db.sqlite.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(Date.now() - SESSION_MAX_MS - 1000, old.id)
    for (const s of [idle, old]) {
      const res = await d.call('/api/me', { cookie: s.cookie })
      expect(res.status).toBe(401)
      expect(res.headers.get('Set-Cookie')).toContain('Max-Age=0')
    }
  })

  it('writes last_seen_at at most every 10 minutes', async () => {
    const d = builtin()
    const t0 = 1_000_000_000_000
    const s = await signIn(d.db, ADMIN, t0)
    const seen = () => sessionRows(d.db)[0].last_seen_at
    await verifySession(d.db as never, s.token, undefined, t0 + SESSION_SEEN_RESOLUTION_MS - 1)
    expect(seen()).toBe(t0)
    clearSessionCache(d.db as never)
    await verifySession(d.db as never, s.token, undefined, t0 + SESSION_SEEN_RESOLUTION_MS)
    expect(seen()).toBe(t0 + SESSION_SEEN_RESOLUTION_MS)
  })

  it('an isolate trusts its copy for 30 seconds at most', async () => {
    const d = builtin()
    const t0 = 1_000_000_000_000
    const s = await signIn(d.db, ADMIN, t0)
    expect(await verifySession(d.db as never, s.token, undefined, t0)).not.toBeNull()
    d.db.sqlite.prepare('DELETE FROM sessions').run() // ended from another isolate
    expect(await verifySession(d.db as never, s.token, undefined, t0 + SESSION_CACHE_MS - 1)).not.toBeNull()
    expect(await verifySession(d.db as never, s.token, undefined, t0 + SESSION_CACHE_MS)).toBeNull()
  })

  it('a cached copy still honours both expiries', async () => {
    const d = builtin()
    const t0 = 1_000_000_000_000
    const s = await signIn(d.db, ADMIN, t0)
    d.db.sqlite.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(t0 - SESSION_MAX_MS + 5, s.id)
    expect(await verifySession(d.db as never, s.token, undefined, t0)).not.toBeNull()
    expect(await verifySession(d.db as never, s.token, undefined, t0 + 5)).toBeNull()
  })
})

describe('signing out', () => {
  it('deletes this session and clears its cookie; other sessions keep working', async () => {
    const d = builtin()
    const mine = await signIn(d.db, ADMIN)
    const other = await signIn(d.db, ADMIN)
    const res = await d.call('/api/auth/signout', { method: 'POST', cookie: mine.cookie })
    expect(res.status).toBe(204)
    expect(res.headers.get('Set-Cookie')).toBe('__Host-nf_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Secure')
    expect(res.headers.get('Clear-Site-Data')).toBe('"cache"')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(sessionRows(d.db).map((r) => r.id)).toEqual([other.id])
    expect((await d.call('/api/me', { cookie: mine.cookie })).status).toBe(401)
    expect((await d.call('/api/me', { cookie: other.cookie })).status).toBe(200)
  })

  it('needs the session, our Origin and JSON', async () => {
    const d = builtin()
    const s = await signIn(d.db, ADMIN)
    expect((await d.call('/api/auth/signout', { method: 'POST' })).status).toBe(401)
    expect((await d.call('/api/auth/signout', { method: 'POST', cookie: s.cookie, origin: 'https://evil.example' })).status).toBe(403)
    expect(sessionRows(d.db)).toHaveLength(1)
  })
})

describe('removing someone in Settings → People', () => {
  it('ends their sessions at once', async () => {
    const d = builtin()
    const admin = await signIn(d.db, ADMIN)
    expect((await d.call('/api/people', { method: 'POST', json: { email: 'sam@example.com' }, cookie: admin.cookie })).status).toBe(201)
    const sam = await signIn(d.db, 'sam@example.com')
    expect((await d.call('/api/me', { cookie: sam.cookie })).status).toBe(200)
    expect((await d.call('/api/people/sam%40example.com', { method: 'DELETE', cookie: admin.cookie })).status).toBe(204)
    expect(sessionRows(d.db).map((r) => r.user_id)).toEqual([ADMIN])
    expect((await d.call('/api/me', { cookie: sam.cookie })).status).toBe(401)
  })

  it('removing an @domain ends only the sessions of those it covered who are no longer allowed', async () => {
    const d = builtin()
    const admin = await signIn(d.db, ADMIN)
    for (const email of ['@family.org', 'kim@family.org']) await d.call('/api/people', { method: 'POST', json: { email }, cookie: admin.cookie })
    const kim = await signIn(d.db, 'kim@family.org')
    const lee = await signIn(d.db, 'lee@family.org')
    const eve = await signIn(d.db, 'eve@evilfamily.org')
    expect((await d.call('/api/people/%40family.org', { method: 'DELETE', cookie: admin.cookie })).status).toBe(204)
    expect(sessionRows(d.db).map((r) => r.id).sort()).toEqual([admin.id, kim.id, eve.id].sort())
    expect((await d.call('/api/me', { cookie: kim.cookie })).status).toBe(200)
    expect((await d.call('/api/me', { cookie: lee.cookie })).status).toBe(401)
  })

  it('a removed person is refused even before their session rows go (another isolate)', async () => {
    const d = builtin()
    const admin = await signIn(d.db, ADMIN)
    await d.call('/api/people', { method: 'POST', json: { email: 'sam@example.com' }, cookie: admin.cookie })
    const sam = await signIn(d.db, 'sam@example.com')
    d.db.sqlite.prepare(`DELETE FROM allowed_people WHERE email = 'sam@example.com'`).run()
    const { clearPeopleCache } = await import('../worker/auth')
    clearPeopleCache(d.db as never)
    expect((await d.call('/api/me', { cookie: sam.cookie })).status).toBe(403)
  })
})

describe('the daily clean-up', () => {
  it('deletes expired sessions, challenges, trusted devices, invites and stale counters', async () => {
    const d = builtin()
    const now = Date.now()
    const live = await signIn(d.db, ADMIN)
    await signIn(d.db, ADMIN, now - SESSION_IDLE_MS - 1000)
    const old = await signIn(d.db, ADMIN)
    d.db.sqlite.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(now - SESSION_MAX_MS - 1000, old.id)
    const q = (sql: string, ...v: (string | number | null)[]) => d.db.sqlite.prepare(sql).run(...v)
    q(`INSERT INTO auth_challenges (challenge, purpose, user_id, expires_at) VALUES ('old', 'signin', NULL, ?), ('new', 'signin', NULL, ?)`, now - 1, now + 60_000)
    q(`INSERT INTO trusted_devices (id, user_id, hash, created_at, expires_at) VALUES ('d1', ?, 'h1', 0, ?), ('d2', ?, 'h2', 0, ?)`, ADMIN, now - 1, ADMIN, now + DAY)
    q(`INSERT INTO invites (id, hash, email, created_by, created_at, expires_at) VALUES ('i1', 'h1', 'a@x.y', ?, 0, ?), ('i2', 'h2', 'b@x.y', ?, 0, ?)`, ADMIN, now - 1, ADMIN, now + DAY)
    q(`INSERT INTO auth_throttle (key, failures, blocked_until, updated_at) VALUES ('stale', 3, 0, ?), ('blocked', 9, ?, ?), ('fresh', 2, 0, ?)`, now - 2 * DAY, now + 60_000, now - 2 * DAY, now)

    await worker.scheduled({ cron: '17 3 * * *' } as never, d.env as never, CTX)

    const ids = (sql: string) => (d.db.sqlite.prepare(sql).all() as { k: string }[]).map((r) => r.k).sort()
    expect(ids('SELECT id AS k FROM sessions')).toEqual([live.id])
    expect(ids('SELECT challenge AS k FROM auth_challenges')).toEqual(['new'])
    expect(ids('SELECT id AS k FROM trusted_devices')).toEqual(['d2'])
    expect(ids('SELECT id AS k FROM invites')).toEqual(['i2'])
    expect(ids('SELECT key AS k FROM auth_throttle')).toEqual(['blocked', 'fresh'])
  })
})

describe('before the migration is applied', () => {
  let d: ReturnType<typeof deployment>
  beforeAll(() => {
    d = builtin()
    d.db.sqlite.exec('DROP TABLE sessions')
  })
  afterAll(() => clearSessionCache(d.db as never))

  it('a session cookie simply doesn\'t sign in, and removing someone still works in Access mode', async () => {
    expect((await d.call('/api/me', { cookie: `${SESSION_COOKIE}=${'A'.repeat(43)}` })).status).toBe(401)
    const dev = deployment({ DEV_USER_EMAIL: ADMIN })
    dev.db.sqlite.exec('DROP TABLE sessions')
    const local = { base: 'http://localhost:8787' }
    expect((await dev.call('/api/people', { method: 'POST', json: { email: 'sam@example.com' }, ...local })).status).toBe(201)
    expect((await dev.call('/api/people/sam%40example.com', { method: 'DELETE', ...local })).status).toBe(204)
  })
})
