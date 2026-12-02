/**
 * Built-in sign-in, phase 2 (docs/LOGIN-PLAN.md): prelogin, passphrase and recovery-code sign-in,
 * trusted devices, the authenticator app, and the verifier rules on PUT /api/vault.
 * The server never checks how a sign-in key was made, so these use random 32-byte keys.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { clearSettingsCache } from '../worker/setup'
import { SESSION_COOKIE } from '../worker/sessions'
import { DEVICE_COOKIE, LOCAL_DEVICE_COOKIE } from '../worker/signIn'
import { base32Decode, hotp, totpStep } from '../worker/totp'
import { hashToken } from '../worker/tokens'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const HOST = 'https://notes.example.com'
const ME = 'owner@example.com'
const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as never

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const randomKey = () => b64(crypto.getRandomValues(new Uint8Array(32)))
const KDF = { name: 'argon2id' as const, salt: b64(new Uint8Array(16).fill(3)), memoryKiB: 65536, iterations: 3, parallelism: 1 }
const record = (version = 0, wrappedDek = b64(new Uint8Array(60).fill(1)), recoveryDek = b64(new Uint8Array(60).fill(2)), kdf = KDF) => ({ kdf, wrappedDek, recoveryDek, version })

/** A browser: keeps the cookies the server sets, and sends them back. */
class Browser {
  jar = new Map<string, string>()
  constructor(
    readonly env: Record<string, unknown>,
    readonly base = HOST,
  ) {}
  async call(method: string, path: string, json?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { ...headers }
    if (json !== undefined) h['Content-Type'] = 'application/json'
    if (method !== 'GET') h.Origin ??= this.base
    if (this.jar.size) h.Cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const res = await worker.fetch(
      new Request(`${this.base}${path}`, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : undefined }) as never,
      this.env as never,
      CTX,
    )
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split('; ')
      const [k, v] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]
      if (attrs.includes('Max-Age=0')) this.jar.delete(k)
      else this.jar.set(k, v)
    }
    const text = await res.text()
    let body: Record<string, unknown> | null = null
    try {
      body = JSON.parse(text)
    } catch {
      /* empty */
    }
    return { status: res.status, body: body as Record<string, any>, text, headers: res.headers }
  }
}

/** A deployment in the given mode, with ALLOWED_EMAILS = ME. */
function deployment(vars: Record<string, unknown> = {}) {
  const db = sqliteD1()
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: ME, AUTH_MODE: 'builtin', DB: db, ...vars }
  return { db, env, browser: (base = HOST) => new Browser(env, base) }
}

/** An account made the way the app makes one: a browser signed in (an Access-mode session here), PUT /api/vault. */
async function withAccount(d: ReturnType<typeof deployment>, opts: { totp?: boolean } = {}) {
  const keys = { authKey: randomKey(), recoveryAuthKey: randomKey() }
  // Created from a dev-mode (Access) session on localhost, as before the switch.
  const dev = new Browser({ ...d.env, AUTH_MODE: 'access', DEV_USER_EMAIL: ME }, 'http://localhost:8787')
  const made = await dev.call('PUT', '/api/vault', { ...record(0), ...keys })
  expect(made.status).toBe(200)
  let secret: string | null = null
  if (opts.totp) {
    secret = (await dev.call('POST', '/api/auth/totp', {})).body.secret as string
    expect((await dev.call('POST', '/api/auth/totp/confirm', { code: await hotp(base32Decode(secret), totpStep(Date.now()) - 1) })).status).toBe(200)
  }
  return { ...keys, dev, secret }
}
/** A code for the next time step, so it was never used before (each step is accepted once). */
const nextCode = (secret: string, offset = 1) => hotp(base32Decode(secret), totpStep(Date.now()) + offset)

beforeEach(() => clearSettingsCache())

describe('POST /api/auth/prelogin', () => {
  it('known and unknown addresses get answers of the same shape; an unknown one is stable', async () => {
    const d = deployment()
    await withAccount(d)
    const b = d.browser()
    const known = await b.call('POST', '/api/auth/prelogin', { email: ' Owner@Example.com ' })
    const unknown = await b.call('POST', '/api/auth/prelogin', { email: 'nobody@example.com' })
    expect(known.status).toBe(200)
    expect(unknown.status).toBe(200)
    expect(known.body).toEqual({ kdf: KDF })
    expect(Object.keys(unknown.body.kdf)).toEqual(Object.keys(KDF))
    expect(unknown.body.kdf).toMatchObject({ name: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 })
    expect(atob(unknown.body.kdf.salt)).toHaveLength(16)
    expect(unknown.body.kdf.salt).toHaveLength(KDF.salt.length)
    expect((await b.call('POST', '/api/auth/prelogin', { email: 'nobody@example.com' })).body).toEqual(unknown.body)
    expect((await b.call('POST', '/api/auth/prelogin', { email: 'other@example.com' })).body.kdf.salt).not.toBe(unknown.body.kdf.salt)
    expect(known.headers.get('Cache-Control')).toBe('no-store')
  })

  it('an account that may not sign in gets a fake salt too', async () => {
    const d = deployment()
    await withAccount(d)
    const removed = deployment({ ALLOWED_EMAILS: 'someone@else.com' })
    removed.db.sqlite.exec(`INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES ('${ME}', '${JSON.stringify(KDF)}', 'AA==', 'AA==', 1, 0, 0)`)
    const res = await removed.browser().call('POST', '/api/auth/prelogin', { email: ME })
    expect(res.body.kdf.salt).not.toBe(KDF.salt)
  })

  it('keeps its secret in D1 settings, made once', async () => {
    const d = deployment()
    await d.browser().call('POST', '/api/auth/prelogin', { email: 'a@example.com' })
    await d.browser().call('POST', '/api/auth/prelogin', { email: 'b@example.com' })
    expect(d.db.sqlite.prepare(`SELECT COUNT(*) AS n FROM settings WHERE key = 'auth_secret'`).get()).toEqual({ n: 1 })
  })
})

describe('POST /api/auth/login', () => {
  it('a new browser: right passphrase key, then a code, then signed in and trusted; the second time the passphrase alone', async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const b = d.browser()
    const first = await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey })
    expect(first.status).toBe(401)
    expect(first.body).toEqual({ error: 'second_factor_required', methods: ['totp'] })
    expect(b.jar.size).toBe(0)

    const ok = await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: await nextCode(acct.secret!) })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ kdf: KDF, version: 1, passkeys: [], signIn: { passphrase: true, recovery: true, totp: true, device: true } })
    expect(ok.body.wrappedDek).toBeTypeOf('string')
    expect([...b.jar.keys()].sort()).toEqual([DEVICE_COOKIE, SESSION_COOKIE].sort())
    const cookies = ok.headers.getSetCookie()
    expect(cookies.find((c) => c.startsWith(DEVICE_COOKIE))).toMatch(/; Path=\/; Max-Age=31536000; HttpOnly; SameSite=Strict; Secure$/)
    expect((await b.call('GET', '/api/me')).body).toMatchObject({ email: ME, login: 'builtin' })

    // Signed out, the same browser signs in with the passphrase alone.
    expect((await b.call('POST', '/api/auth/signout', {})).status).toBe(204)
    expect(b.jar.has(SESSION_COOKIE)).toBe(false)
    const again = await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey })
    expect(again.status).toBe(200)
    expect(again.headers.getSetCookie().some((c) => c.startsWith(DEVICE_COOKIE))).toBe(false)
    expect((await b.call('GET', '/api/me')).status).toBe(200)
  })

  it('unknown address and wrong key fail the same way; a second proof is asked only after a right key', async () => {
    const d = deployment()
    await withAccount(d, { totp: true })
    const b = d.browser()
    const unknown = await b.call('POST', '/api/auth/login', { email: 'nobody@example.com', authKey: randomKey() })
    const wrong = await b.call('POST', '/api/auth/login', { email: ME, authKey: randomKey() })
    const wrongWithCode = await b.call('POST', '/api/auth/login', { email: ME, authKey: randomKey(), totp: '123456' })
    for (const r of [unknown, wrong, wrongWithCode]) {
      expect(r.status).toBe(401)
      expect(r.body).toEqual({ error: 'invalid_credentials' })
      expect(r.headers.getSetCookie()).toEqual([])
    }
  })

  it('with no authenticator app and no trusted device, the passphrase cannot sign in (methods: [])', async () => {
    const d = deployment()
    const acct = await withAccount(d)
    const b = d.browser()
    expect((await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey })).body).toEqual({ error: 'second_factor_required', methods: [] })
    expect((await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: '123456' })).body).toEqual({ error: 'invalid_code', methods: [] })
  })

  it('a wrong code is refused and counted; a code is never accepted twice', async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const code = await nextCode(acct.secret!)
    const wrong = await d.browser().call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: code === '000000' ? '111111' : '000000' })
    expect(wrong.body).toEqual({ error: 'invalid_code', methods: ['totp'] })
    expect((await d.browser().call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: code })).status).toBe(200)
    expect((await d.browser().call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: code })).body.error).toBe('invalid_code')
  })

  it('right key, but no longer allowed: 403 not_allowed', async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const removed = { ...d.env, ALLOWED_EMAILS: 'someone@else.com' }
    const res = await new Browser(removed).call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: await nextCode(acct.secret!) })
    expect(res.status).toBe(403)
    expect(res.body).toEqual({ error: 'not_allowed', email: ME })
  })

  it('a trusted-device cookie for another account does not count', async () => {
    const d = deployment({ ALLOWED_EMAILS: `${ME}, other@example.com` })
    const acct = await withAccount(d, { totp: true })
    const b = d.browser()
    // Trusted for "other@example.com" only (a row made directly).
    const token = 'A'.repeat(43)
    d.db.sqlite.prepare(`INSERT INTO trusted_devices (id, user_id, hash, created_at, expires_at) VALUES ('t', 'other@example.com', ?, 0, ?)`).run(await hashToken(token), Date.now() + 1e9)
    b.jar.set(DEVICE_COOKIE, token)
    expect((await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey })).body.error).toBe('second_factor_required')
  })

  it('malformed input is a 400 that says nothing about the address', async () => {
    const d = deployment()
    const b = d.browser()
    for (const body of [{}, { email: ME }, { email: 'not an address', authKey: randomKey() }, { email: ME, authKey: 'short' }, { email: ME, authKey: randomKey(), totp: 123456 }]) {
      expect((await b.call('POST', '/api/auth/login', body)).body).toEqual({ error: 'bad_request' })
    }
  })
})

describe('nothing that helps offline guessing is served before sign-in', () => {
  it('no wrapped key in any answer to a stranger', async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const stored = d.db.sqlite.prepare('SELECT wrapped_dek, recovery_dek FROM vaults').get() as { wrapped_dek: string; recovery_dek: string }
    const b = d.browser()
    const answers = [
      await b.call('POST', '/api/auth/prelogin', { email: ME }),
      await b.call('POST', '/api/auth/login', { email: ME, authKey: randomKey() }),
      await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey }),
      await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: '000000' }),
      await b.call('POST', '/api/auth/recover', { email: ME, recoveryAuthKey: randomKey() }),
      await b.call('GET', '/api/vault'),
      await b.call('GET', '/api/me'),
    ]
    for (const a of answers) {
      expect(a.text).not.toContain(stored.wrapped_dek)
      expect(a.text).not.toContain(stored.recovery_dek)
      expect(a.text).not.toContain('wrappedDek')
      expect(a.text).not.toContain('recoveryDek')
    }
  })
})

describe('POST /api/auth/recover', () => {
  it('the recovery code signs in on its own and trusts the browser; a wrong one is refused', async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const b = d.browser()
    expect((await b.call('POST', '/api/auth/recover', { email: ME, recoveryAuthKey: randomKey() })).body).toEqual({ error: 'invalid_credentials' })
    expect((await b.call('POST', '/api/auth/recover', { email: 'nobody@example.com', recoveryAuthKey: acct.recoveryAuthKey })).body).toEqual({ error: 'invalid_credentials' })
    const ok = await b.call('POST', '/api/auth/recover', { email: ME, recoveryAuthKey: acct.recoveryAuthKey })
    expect(ok.status).toBe(200)
    expect(ok.body.signIn).toMatchObject({ device: true })
    expect(b.jar.has(SESSION_COOKIE) && b.jar.has(DEVICE_COOKIE)).toBe(true)
    // Now trusted: the passphrase alone.
    await b.call('POST', '/api/auth/signout', {})
    expect((await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey })).status).toBe(200)
  })
})

describe('throttling sign-in attempts', () => {
  it('five free failures, then the address is blocked (429 with Retry-After), even for the right key', async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const b = d.browser()
    for (let i = 0; i < 6; i++) expect((await b.call('POST', '/api/auth/login', { email: ME, authKey: randomKey() })).status).toBe(401)
    const blocked = await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey })
    expect(blocked.status).toBe(429)
    expect(blocked.body).toEqual({ error: 'too_many_attempts', retryAfter: 60 })
    expect(blocked.headers.get('Retry-After')).toBe('60')
    // The recovery code counts against the same address.
    expect((await b.call('POST', '/api/auth/recover', { email: ME, recoveryAuthKey: acct.recoveryAuthKey })).status).toBe(429)
  })

  it("unknown addresses are counted the same way", async () => {
    const d = deployment()
    const b = d.browser()
    for (let i = 0; i < 6; i++) await b.call('POST', '/api/auth/login', { email: 'nobody@example.com', authKey: randomKey() })
    expect((await b.call('POST', '/api/auth/login', { email: 'nobody@example.com', authKey: randomKey() })).status).toBe(429)
  })

  it("a stranger's failures never block the owner's trusted browser", async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const mine = d.browser()
    await mine.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: await nextCode(acct.secret!) })
    await mine.call('POST', '/api/auth/signout', {})
    const stranger = d.browser()
    for (let i = 0; i < 20; i++) await stranger.call('POST', '/api/auth/login', { email: ME, authKey: randomKey() })
    expect((await stranger.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey })).status).toBe(429)
    expect((await mine.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey })).status).toBe(200)
  })

  it('a success clears the count', async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const b = d.browser()
    for (let i = 0; i < 5; i++) await b.call('POST', '/api/auth/login', { email: ME, authKey: randomKey() })
    expect((await b.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: await nextCode(acct.secret!) })).status).toBe(200)
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM auth_throttle').get()).toEqual({ n: 0 })
  })
})

describe('Access mode is unchanged', () => {
  it('the sign-in routes are 404; the vault record carries sign-in status for the web app only', async () => {
    const d = deployment({ AUTH_MODE: 'access', DEV_USER_EMAIL: ME })
    const acct = await withAccount(d)
    const b = d.browser('http://localhost:8787')
    for (const p of ['prelogin', 'login', 'recover']) expect((await b.call('POST', `/api/auth/${p}`, { email: ME, authKey: acct.authKey })).status).toBe(404)
    const vault = await b.call('GET', '/api/vault')
    expect(vault.body.signIn).toEqual({ passphrase: true, recovery: true, totp: false, device: false })
    expect((await b.call('GET', '/api/me')).body.login).toBeUndefined()
    // API clients get the record as before.
    const token = 'nf_' + 'B'.repeat(43)
    d.db.sqlite.prepare(`INSERT INTO api_tokens (id, user_id, name, prefix, hash, scope, created_at) VALUES ('t1', ?, 'cli', 'nf_x', ?, 'read', 0)`).run(ME, await hashToken(token))
    const v1 = await b.call('GET', '/api/v1/vault', undefined, { Authorization: `Bearer ${token}` })
    expect(v1.status).toBe(200)
    expect(Object.keys(v1.body).sort()).toEqual(['kdf', 'passkeys', 'recoveryDek', 'version', 'wrappedDek'])
  })
})

describe('PUT /api/vault: the verifier rules', () => {
  async function devBrowser() {
    const d = deployment({ AUTH_MODE: 'access', DEV_USER_EMAIL: ME })
    return { d, b: d.browser('http://localhost:8787') }
  }
  const verifiers = (d: ReturnType<typeof deployment>) =>
    d.db.sqlite.prepare('SELECT auth_verifier AS a, recovery_verifier AS r, version FROM vaults').get() as { a: string | null; r: string | null; version: number }

  it('creating a vault needs both sign-in keys, and keeps only their SHA-256', async () => {
    const { d, b } = await devBrowser()
    expect((await b.call('PUT', '/api/vault', record(0))).body.error).toBe('sign_in_keys_required')
    expect((await b.call('PUT', '/api/vault', { ...record(0), authKey: randomKey() })).status).toBe(400)
    expect((await b.call('PUT', '/api/vault', { ...record(0), authKey: 'bad', recoveryAuthKey: randomKey() })).status).toBe(400)
    const authKey = randomKey()
    const res = await b.call('PUT', '/api/vault', { ...record(0), authKey, recoveryAuthKey: randomKey() })
    expect(res.body).toEqual({ version: 1 })
    // The browser that made it is trusted.
    expect(res.headers.getSetCookie().some((c) => c.startsWith(`${LOCAL_DEVICE_COOKIE}=`))).toBe(true)
    const v = verifiers(d)
    expect(v.a).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(d.db.sqlite.prepare('SELECT * FROM vaults').all())).not.toContain(authKey)
  })

  it('once a verifier exists, an update needs the current key (or the recovery code\'s)', async () => {
    const { d, b } = await devBrowser()
    const acct = await withAccount(d)
    const changed = record(1, b64(new Uint8Array(60).fill(7)), undefined, { ...KDF, salt: b64(new Uint8Array(16).fill(8)) })
    const newKey = randomKey()
    expect((await b.call('PUT', '/api/vault', { ...changed, authKey: newKey })).status).toBe(403)
    expect((await b.call('PUT', '/api/vault', { ...changed, authKey: newKey, currentAuthKey: randomKey() })).body.error).toBe('wrong_key')
    // A new passphrase needs its new key: a verifier never stays behind for a passphrase that no longer opens the vault.
    expect((await b.call('PUT', '/api/vault', { ...changed, currentAuthKey: acct.authKey })).body.error).toBe('auth_key_required')
    expect(verifiers(d).version).toBe(1)
    expect((await b.call('PUT', '/api/vault', { ...changed, authKey: newKey, currentAuthKey: acct.authKey })).body).toEqual({ version: 2 })
    // By the recovery code instead.
    const again = record(2, b64(new Uint8Array(60).fill(9)), undefined, { ...KDF, salt: b64(new Uint8Array(16).fill(10)) })
    expect((await b.call('PUT', '/api/vault', { ...again, authKey: randomKey(), currentRecoveryAuthKey: acct.recoveryAuthKey })).body).toEqual({ version: 3 })
    // A stale version is still a conflict, with a good proof.
    expect((await b.call('PUT', '/api/vault', { ...again, authKey: randomKey(), currentRecoveryAuthKey: acct.recoveryAuthKey })).status).toBe(409)
  })

  it('a vault made before sign-in keys takes updates as before, and its first verifier from any session', async () => {
    const { d, b } = await devBrowser()
    d.db.sqlite.exec(`INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES ('${ME}', '${JSON.stringify(KDF)}', '${record().wrappedDek}', '${record().recoveryDek}', 1, 0, 0)`)
    // An older app's update, no keys at all: as before.
    expect((await b.call('PUT', '/api/vault', record(1, b64(new Uint8Array(60).fill(4))))).body).toEqual({ version: 2 })
    expect(verifiers(d)).toMatchObject({ a: null, r: null })
    const authKey = randomKey()
    const saved = await b.call('PUT', '/api/auth/verifier', { authKey })
    expect(saved.status).toBe(200)
    expect(saved.body).toEqual({ passphrase: true, recovery: false, totp: false, device: true })
    expect(saved.headers.getSetCookie().some((c) => c.startsWith(`${LOCAL_DEVICE_COOKIE}=`))).toBe(true)
    // The second one needs the first.
    expect((await b.call('PUT', '/api/auth/verifier', { authKey: randomKey() })).status).toBe(403)
    expect((await b.call('PUT', '/api/auth/verifier', { authKey: randomKey(), currentAuthKey: randomKey() })).status).toBe(403)
    expect((await b.call('PUT', '/api/auth/verifier', { currentAuthKey: authKey })).status).toBe(200)
  })

  it('with no recovery verifier yet, an update that brings recoveryAuthKey alone is accepted and keeps it', async () => {
    const { d, b } = await devBrowser()
    d.db.sqlite.exec(`INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES ('${ME}', '${JSON.stringify(KDF)}', '${record().wrappedDek}', '${record().recoveryDek}', 1, 0, 0)`)
    await b.call('PUT', '/api/auth/verifier', { authKey: randomKey() }) // has a passphrase verifier, no recovery one
    const code = randomKey()
    const reset = record(1, b64(new Uint8Array(60).fill(5)), undefined, { ...KDF, salt: b64(new Uint8Array(16).fill(6)) })
    expect((await b.call('PUT', '/api/vault', { ...reset, authKey: randomKey(), currentRecoveryAuthKey: code, recoveryAuthKey: code })).body).toEqual({ version: 2 })
    expect(verifiers(d).r).toMatch(/^[0-9a-f]{64}$/)
    // The gap is closed now: another code's key is refused.
    const other = randomKey()
    expect((await b.call('PUT', '/api/vault', { ...record(2), authKey: randomKey(), currentRecoveryAuthKey: other, recoveryAuthKey: other })).status).toBe(403)
  })

  it('a new recovery code brings its key; without it the update is refused', async () => {
    const { d, b } = await devBrowser()
    const acct = await withAccount(d)
    const newCode = record(1, undefined, b64(new Uint8Array(60).fill(11)))
    expect((await b.call('PUT', '/api/vault', { ...newCode, currentAuthKey: acct.authKey })).body.error).toBe('recovery_auth_key_required')
    const fresh = randomKey()
    expect((await b.call('PUT', '/api/vault', { ...newCode, currentAuthKey: acct.authKey, recoveryAuthKey: fresh })).body).toEqual({ version: 2 })
    // The old code's key no longer signs in; the new one does.
    const builtin = new Browser({ ...d.env, AUTH_MODE: 'builtin' })
    expect((await builtin.call('POST', '/api/auth/recover', { email: ME, recoveryAuthKey: acct.recoveryAuthKey })).status).toBe(401)
    expect((await builtin.call('POST', '/api/auth/recover', { email: ME, recoveryAuthKey: fresh })).status).toBe(200)
  })

  it('a new passphrase ends the other sessions and forgets the other trusted browsers; this one stays', async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const a = d.browser()
    const other = d.browser()
    expect((await a.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: await nextCode(acct.secret!, 0) })).status).toBe(200)
    expect((await other.call('POST', '/api/auth/login', { email: ME, authKey: acct.authKey, totp: await nextCode(acct.secret!, 1) })).status).toBe(200)
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM trusted_devices').get()).toEqual({ n: 3 }) // and the dev browser that made it
    const changed = record(1, b64(new Uint8Array(60).fill(7)), undefined, { ...KDF, salt: b64(new Uint8Array(16).fill(8)) })
    expect((await a.call('PUT', '/api/vault', { ...changed, authKey: randomKey(), currentAuthKey: acct.authKey })).body).toEqual({ version: 2 })
    expect((await a.call('GET', '/api/me')).status).toBe(200)
    expect((await other.call('GET', '/api/me')).status).toBe(401)
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 1 })
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM trusted_devices').get()).toEqual({ n: 1 })
    expect((await a.call('GET', '/api/vault')).body.signIn.device).toBe(true)
  })
})

describe('the authenticator app', () => {
  it('is set up with a confirming code; replacing or removing it needs the passphrase key', async () => {
    const d = deployment()
    const acct = await withAccount(d, { totp: true })
    const b = acct.dev
    const start = await b.call('POST', '/api/auth/totp', {})
    expect(start.body.uri).toBe(`otpauth://totp/NoteFlare%3A${encodeURIComponent(ME)}?secret=${start.body.secret}&issuer=NoteFlare&algorithm=SHA1&digits=6&period=30`)
    const code = await hotp(base32Decode(start.body.secret), totpStep(Date.now()))
    expect((await b.call('POST', '/api/auth/totp/confirm', { code })).status).toBe(403)
    expect((await b.call('POST', '/api/auth/totp/confirm', { code, currentAuthKey: acct.authKey })).body).toEqual({ totp: true })
    expect((await b.call('DELETE', '/api/auth/totp', { currentAuthKey: randomKey() })).status).toBe(403)
    expect((await b.call('DELETE', '/api/auth/totp', {})).status).toBe(403)
    expect((await b.call('DELETE', '/api/auth/totp', { currentAuthKey: acct.authKey })).status).toBe(204)
    expect((await b.call('GET', '/api/vault')).body.signIn.totp).toBe(false)
  })

  it('a wrong confirming code leaves nothing set up', async () => {
    const d = deployment({ AUTH_MODE: 'access', DEV_USER_EMAIL: ME })
    await withAccount(d)
    const b = d.browser('http://localhost:8787')
    await b.call('POST', '/api/auth/totp', {})
    expect((await b.call('POST', '/api/auth/totp/confirm', { code: '12345' })).status).toBe(400)
    expect((await b.call('GET', '/api/vault')).body.signIn.totp).toBe(false)
  })

  it('is for the web app only: never under /api/v1', async () => {
    const d = deployment()
    expect((await d.browser().call('POST', '/api/v1/auth/totp', {})).status).toBe(404)
  })
})

describe('before migration 0020 is applied', () => {
  it('Access mode creates and updates vaults as before, without verifiers', async () => {
    const d = deployment({ AUTH_MODE: 'access', DEV_USER_EMAIL: ME })
    d.db.sqlite.exec('ALTER TABLE vaults DROP COLUMN auth_verifier; ALTER TABLE vaults DROP COLUMN recovery_verifier; DROP TABLE trusted_devices; DROP TABLE totp')
    const b = d.browser('http://localhost:8787')
    expect((await b.call('PUT', '/api/vault', { ...record(0), authKey: randomKey(), recoveryAuthKey: randomKey() })).body).toEqual({ version: 1 })
    expect((await b.call('PUT', '/api/vault', record(1, b64(new Uint8Array(60).fill(4))))).body).toEqual({ version: 2 })
    const v = await b.call('GET', '/api/vault')
    expect(v.status).toBe(200)
    expect(v.body.signIn).toEqual({ passphrase: false, recovery: false, totp: false, device: false })
    expect((await b.call('PUT', '/api/auth/verifier', { authKey: randomKey() })).status).toBe(503)
  })
})

describe('the Worker module', () => {
  it('makes no random values while loading: Workers refuse them at global scope (the Worker would not start)', async () => {
    vi.resetModules()
    const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation(() => {
      throw new Error('Disallowed operation called within global scope')
    })
    const uuid = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw new Error('Disallowed operation called within global scope')
    })
    try {
      await expect(import('../worker/index')).resolves.toBeTruthy()
    } finally {
      spy.mockRestore()
      uuid.mockRestore()
      vi.resetModules()
    }
  })
})
