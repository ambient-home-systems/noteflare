/**
 * Built-in sign-in, phase 3 (docs/LOGIN-PLAN.md): passkeys the server verifies when they are added,
 * and that then sign in with no address asked. A software authenticator (tests/helpers/webauthn.ts:
 * a real P-256 key, authenticator data built by hand) plays the browser; @simplewebauthn/server checks.
 */
import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { createSession, SESSION_COOKIE } from '../worker/sessions'
import { DEVICE_COOKIE } from '../worker/signIn'
import { SIGNIN_PRF_SALT } from '../shared/types'
import { b64url, FLAG, fromB64url, newSoftPasskey, softAssert, softRegister, type SoftPasskey } from './helpers/webauthn'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const HOST = 'https://notes.example.com'
const RP = 'notes.example.com'
const ME = 'owner@example.com'
const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as never
const KDF = JSON.stringify({ name: 'argon2id', salt: 'AwMDAwMDAwMDAwMDAwMDAw==', memoryKiB: 65536, iterations: 3, parallelism: 1 })
const WRAPPED = btoa('w'.repeat(60))

function deployment(vars: Record<string, unknown> = {}) {
  const db = sqliteD1()
  db.sqlite.prepare(`INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES (?, ?, 'AA==', 'AA==', 1, 0, 0)`).run(ME, KDF)
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: ME, AUTH_MODE: 'builtin', DB: db, ...vars }
  const call = async (method: string, path: string, json?: unknown, o: { cookie?: string; base?: string; origin?: string } = {}) => {
    const base = o.base ?? HOST
    const headers: Record<string, string> = { Origin: o.origin ?? base }
    if (json !== undefined) headers['Content-Type'] = 'application/json'
    if (o.cookie) headers.Cookie = o.cookie
    const res = await worker.fetch(new Request(`${base}${path}`, { method, headers, body: json !== undefined ? JSON.stringify(json) : undefined }) as never, env as never, CTX)
    const text = await res.text()
    let body: any = null
    try {
      body = JSON.parse(text)
    } catch {
      /* not JSON */
    }
    return { status: res.status, body, text, cookies: res.headers.getSetCookie() }
  }
  return { db, env, call }
}
type D = ReturnType<typeof deployment>

/** A signed-in browser (a session row made directly). */
async function signedIn(d: D) {
  const s = await createSession(d.db as never, ME)
  return `${SESSION_COOKIE}=${s.token}`
}

/** Add a passkey the way the app does: server options, the authenticator, POST /api/passkeys. */
async function addSignInPasskey(d: D, cookie: string, tweak: Partial<{ origin: string; rpId: string; flags: number; challenge: string; salt: string }> = {}) {
  const options = (await d.call('POST', '/api/auth/passkeys/options', {}, { cookie })).body
  const pk = await newSoftPasskey(fromB64url(options.user.id))
  const registration = await softRegister(pk, { challenge: tweak.challenge ?? options.challenge, origin: tweak.origin ?? HOST, rpId: tweak.rpId ?? RP, flags: tweak.flags })
  const res = await d.call('POST', '/api/passkeys', { id: pk.id, name: 'Test key', salt: tweak.salt ?? SIGNIN_PRF_SALT, wrappedDek: WRAPPED, registration }, { cookie })
  return { pk, options, res, registration }
}

async function signInWith(d: D, pk: SoftPasskey, tweak: Partial<{ origin: string; rpId: string; flags: number; challenge: string; type: string }> = {}) {
  const options = (await d.call('POST', '/api/auth/passkey/options', {})).body
  const assertion = await softAssert(pk, { challenge: tweak.challenge ?? options.challenge, origin: tweak.origin ?? HOST, rpId: tweak.rpId ?? RP, flags: tweak.flags, type: tweak.type })
  return { options, assertion, res: await d.call('POST', '/api/auth/passkey/verify', assertion) }
}

describe('adding a passkey that signs in', () => {
  it('asks for a discoverable, user-verified passkey with no attestation, for one stable user handle', async () => {
    const d = deployment()
    const cookie = await signedIn(d)
    const a = (await d.call('POST', '/api/auth/passkeys/options', {}, { cookie })).body
    const b = (await d.call('POST', '/api/auth/passkeys/options', {}, { cookie })).body
    expect(a.rp).toEqual({ name: 'NoteFlare', id: RP })
    expect(a.authenticatorSelection).toMatchObject({ residentKey: 'required', requireResidentKey: true, userVerification: 'required' })
    expect(a.attestation).toBe('none')
    expect(a.user).toMatchObject({ name: ME })
    expect(fromB64url(a.user.id)).toHaveLength(32)
    expect(b.user.id).toBe(a.user.id) // one per account, not one per passkey
    expect(b.challenge).not.toBe(a.challenge)
    expect(d.db.sqlite.prepare(`SELECT webauthn_user_id FROM vaults`).get()).toEqual({ webauthn_user_id: a.user.id })
  })

  it('is verified and stored with its public key, counter, transports and backup flag; it then signs in', async () => {
    const d = deployment()
    const cookie = await signedIn(d)
    const { pk, res } = await addSignInPasskey(d, cookie)
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ id: pk.id, name: 'Test key', salt: SIGNIN_PRF_SALT, signIn: true })
    const row = d.db.sqlite.prepare('SELECT public_key, counter, transports, backed_up FROM passkeys').get() as Record<string, unknown>
    expect(row).toMatchObject({ counter: 0, transports: '["internal"]', backed_up: 0 })
    expect(typeof row.public_key).toBe('string')
    expect((await d.call('GET', '/api/vault', undefined, { cookie })).body.passkeys).toEqual([expect.objectContaining({ id: pk.id, signIn: true })])
  })

  it('excludes the account\'s sign-in passkeys, never the older unlock-only ones', async () => {
    const d = deployment()
    const cookie = await signedIn(d)
    d.db.sqlite.prepare(`INSERT INTO passkeys (user_id, id, name, salt, wrapped_dek, created_at) VALUES (?, 'b2xkLXVubG9jay1vbmx5LWtleQ', 'Old', ?, ?, 0)`).run(ME, btoa('s'.repeat(32)), WRAPPED)
    const { pk } = await addSignInPasskey(d, cookie)
    const next = (await d.call('POST', '/api/auth/passkeys/options', {}, { cookie })).body
    expect(next.excludeCredentials).toEqual([{ id: pk.id, type: 'public-key', transports: ['internal'] }])
  })

  it('refuses a wrong challenge, a reused one, a wrong origin, a wrong RP ID and an unverified user', async () => {
    const d = deployment()
    const cookie = await signedIn(d)
    expect((await addSignInPasskey(d, cookie, { challenge: b64url(crypto.getRandomValues(new Uint8Array(32))) })).res.body).toEqual({ error: 'invalid_registration' })
    expect((await addSignInPasskey(d, cookie, { origin: 'https://evil.example' })).res.body).toEqual({ error: 'invalid_registration' })
    expect((await addSignInPasskey(d, cookie, { origin: 'https://share.example.com' })).res.body).toEqual({ error: 'invalid_registration' })
    expect((await addSignInPasskey(d, cookie, { rpId: 'example.com' })).res.body).toEqual({ error: 'invalid_registration' })
    expect((await addSignInPasskey(d, cookie, { flags: FLAG.UP })).res.body).toEqual({ error: 'invalid_registration' })
    // Reused: the same response a second time (its challenge was spent by the first).
    const ok = await addSignInPasskey(d, cookie)
    expect(ok.res.status).toBe(201)
    const again = await d.call('POST', '/api/passkeys', { id: ok.pk.id, name: 'Again', salt: SIGNIN_PRF_SALT, wrappedDek: WRAPPED, registration: ok.registration }, { cookie })
    expect(again.body).toEqual({ error: 'invalid_registration' })
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM passkeys').get()).toEqual({ n: 1 })
  })

  it('refuses a challenge given to someone else, and a salt other than the sign-in salt', async () => {
    const d = deployment({ ALLOWED_EMAILS: `${ME}, other@example.com` })
    d.db.sqlite.prepare(`INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES ('other@example.com', ?, 'AA==', 'AA==', 1, 0, 0)`).run(KDF)
    const mine = await signedIn(d)
    const theirs = `${SESSION_COOKIE}=${(await createSession(d.db as never, 'other@example.com')).token}`
    const options = (await d.call('POST', '/api/auth/passkeys/options', {}, { cookie: theirs })).body
    const pk = await newSoftPasskey(fromB64url(options.user.id))
    const registration = await softRegister(pk, { challenge: options.challenge, origin: HOST, rpId: RP })
    expect((await d.call('POST', '/api/passkeys', { id: pk.id, name: 'x', salt: SIGNIN_PRF_SALT, wrappedDek: WRAPPED, registration }, { cookie: mine })).body).toEqual({ error: 'invalid_registration' })
    expect((await addSignInPasskey(d, mine, { salt: btoa('s'.repeat(32)) })).res.status).toBe(400)
  })

  it('once the account has a sign-in key, a session alone can\'t add a passkey that signs in: it needs the passphrase\'s key', async () => {
    const d = deployment()
    const authKey = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(atob(authKey), (ch) => ch.charCodeAt(0))))
    d.db.sqlite.prepare('UPDATE vaults SET auth_verifier = ?').run([...digest].map((b) => b.toString(16).padStart(2, '0')).join(''))
    const cookie = await signedIn(d)
    const attempt = async (currentAuthKey?: string) => {
      const options = (await d.call('POST', '/api/auth/passkeys/options', {}, { cookie })).body
      const pk = await newSoftPasskey(fromB64url(options.user.id))
      const registration = await softRegister(pk, { challenge: options.challenge, origin: HOST, rpId: RP })
      return d.call('POST', '/api/passkeys', { id: pk.id, name: 'k', salt: SIGNIN_PRF_SALT, wrappedDek: WRAPPED, registration, ...(currentAuthKey && { currentAuthKey }) }, { cookie })
    }
    expect((await attempt()).body).toEqual({ error: 'wrong_key' })
    expect((await attempt(btoa('x'.repeat(32)))).body).toEqual({ error: 'wrong_key' })
    expect((await attempt(authKey)).status).toBe(201)
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM passkeys').get()).toEqual({ n: 1 })
  })

  it('a passkey added without a registration only unlocks, as before', async () => {
    const d = deployment()
    const cookie = await signedIn(d)
    const res = await d.call('POST', '/api/passkeys', { id: 'b2xkLXVubG9jay1vbmx5LWtleQ', name: 'Old', salt: btoa('s'.repeat(32)), wrappedDek: WRAPPED }, { cookie })
    expect(res.status).toBe(201)
    expect(res.body.signIn).toBeUndefined()
  })
})

describe('signing in with a passkey', () => {
  async function withPasskey(vars: Record<string, unknown> = {}) {
    const d = deployment(vars)
    const { pk } = await addSignInPasskey(d, await signedIn(d))
    d.db.sqlite.exec('DELETE FROM sessions')
    return { d, pk }
  }

  it('one touch: no address asked; a session, a trusted browser and the vault record come back', async () => {
    const { d, pk } = await withPasskey()
    const { options, res } = await signInWith(d, pk)
    expect(options.rpId).toBe(RP)
    expect(options.userVerification).toBe('required')
    expect(options.allowCredentials ?? []).toEqual([])
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ version: 1, signIn: { device: true } })
    expect(res.body.passkeys).toEqual([expect.objectContaining({ id: pk.id, wrappedDek: WRAPPED, salt: SIGNIN_PRF_SALT, signIn: true })])
    const names = res.cookies.map((c) => c.split('=')[0]).sort()
    expect(names).toEqual([DEVICE_COOKIE, SESSION_COOKIE].sort())
    const session = res.cookies.find((c) => c.startsWith(SESSION_COOKIE))!.split(';')[0]
    expect((await d.call('GET', '/api/me', undefined, { cookie: session })).body).toMatchObject({ email: ME })
    expect(d.db.sqlite.prepare('SELECT counter FROM passkeys').get()).toEqual({ counter: 1 })
  })

  it('refuses a wrong challenge, a reused challenge, a wrong origin, a wrong RP ID, an unverified user and a wrong ceremony', async () => {
    const { d, pk } = await withPasskey()
    const refused = { error: 'invalid_credentials' }
    expect((await signInWith(d, pk, { challenge: b64url(crypto.getRandomValues(new Uint8Array(32))) })).res.body).toEqual(refused)
    expect((await signInWith(d, pk, { origin: 'https://evil.example' })).res.body).toEqual(refused)
    expect((await signInWith(d, pk, { origin: 'https://share.example.com' })).res.body).toEqual(refused)
    expect((await signInWith(d, pk, { rpId: 'example.com' })).res.body).toEqual(refused)
    expect((await signInWith(d, pk, { flags: FLAG.UP })).res.body).toEqual(refused)
    expect((await signInWith(d, pk, { type: 'webauthn.create' })).res.body).toEqual(refused)
    const ok = await signInWith(d, pk)
    expect(ok.res.status).toBe(200)
    expect((await d.call('POST', '/api/auth/passkey/verify', ok.assertion)).body).toEqual(refused) // replayed
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 1 })
  })

  it('a challenge given out for adding a passkey, or expired, does not sign in', async () => {
    const { d, pk } = await withPasskey()
    const reg = (await d.call('POST', '/api/auth/passkeys/options', {}, { cookie: await signedIn(d) })).body
    expect((await signInWith(d, pk, { challenge: reg.challenge })).res.status).toBe(401)
    const options = (await d.call('POST', '/api/auth/passkey/options', {})).body
    d.db.sqlite.prepare('UPDATE auth_challenges SET expires_at = ? WHERE challenge = ?').run(Date.now() - 1, options.challenge)
    expect((await signInWith(d, pk, { challenge: options.challenge })).res.status).toBe(401)
  })

  it('an old passkey (no public key) can\'t sign in, nor can an unknown one or another key with its id', async () => {
    const { d, pk } = await withPasskey()
    const old = await newSoftPasskey(pk.userHandle)
    d.db.sqlite.prepare(`INSERT INTO passkeys (user_id, id, name, salt, wrapped_dek, created_at) VALUES (?, ?, 'Old', ?, ?, 0)`).run(ME, old.id, btoa('s'.repeat(32)), WRAPPED)
    expect((await signInWith(d, old)).res.body).toEqual({ error: 'invalid_credentials' })
    expect((await signInWith(d, await newSoftPasskey(pk.userHandle))).res.body).toEqual({ error: 'invalid_credentials' })
    // Same credential id, a different private key: the signature doesn't verify.
    const forged = { ...(await newSoftPasskey(pk.userHandle)), credentialId: pk.credentialId, id: pk.id }
    expect((await signInWith(d, forged)).res.body).toEqual({ error: 'invalid_credentials' })
  })

  it('the user handle must be the account\'s', async () => {
    const { d, pk } = await withPasskey()
    const wrongHandle = { ...pk, userHandle: crypto.getRandomValues(new Uint8Array(32)) }
    expect((await signInWith(d, wrongHandle)).res.body).toEqual({ error: 'invalid_credentials' })
  })

  it('someone no longer allowed gets 403 not_allowed', async () => {
    const { d, pk } = await withPasskey()
    ;(d.env as Record<string, unknown>).ALLOWED_EMAILS = 'someone@else.com'
    expect((await signInWith(d, pk)).res.body).toEqual({ error: 'not_allowed', email: ME })
  })

  it('nothing is served before a good answer: no wrapped key in any refusal', async () => {
    const { d, pk } = await withPasskey()
    for (const r of [await signInWith(d, pk, { origin: 'https://evil.example' }), await signInWith(d, pk, { flags: FLAG.UP })]) {
      expect(r.res.text).not.toContain(WRAPPED)
      expect(r.res.cookies).toEqual([])
    }
    expect((await d.call('POST', '/api/auth/passkey/options', {})).text).not.toContain(WRAPPED)
  })

  it('is 404 in Access mode, on the share host and under /api/v1', async () => {
    const { d, pk } = await withPasskey({ SHARE_HOST: 'share.example.com' })
    ;(d.env as Record<string, unknown>).AUTH_MODE = 'access'
    expect((await d.call('POST', '/api/auth/passkey/options', {})).status).toBe(404)
    expect((await d.call('POST', '/api/auth/passkey/verify', await softAssert(pk, { challenge: 'x', origin: HOST, rpId: RP }))).status).toBe(404)
    ;(d.env as Record<string, unknown>).AUTH_MODE = 'builtin'
    expect((await d.call('POST', '/api/auth/passkey/options', {}, { base: 'https://share.example.com' })).status).toBe(404)
    expect((await d.call('POST', '/api/v1/auth/passkey/options', {})).status).toBe(404)
  })

  it('in development, the page on the Vite port is the expected origin', async () => {
    const d = deployment()
    const base = 'http://localhost:8787'
    const page = 'http://localhost:5173'
    const cookie = `nf_session=${(await createSession(d.db as never, ME)).token}`
    const options = (await d.call('POST', '/api/auth/passkeys/options', {}, { cookie, base, origin: page })).body
    expect(options.rp.id).toBe('localhost')
    const pk = await newSoftPasskey(fromB64url(options.user.id))
    const registration = await softRegister(pk, { challenge: options.challenge, origin: page, rpId: 'localhost' })
    expect((await d.call('POST', '/api/passkeys', { id: pk.id, name: 'dev', salt: SIGNIN_PRF_SALT, wrappedDek: WRAPPED, registration }, { cookie, base, origin: page })).status).toBe(201)
    const signIn = (await d.call('POST', '/api/auth/passkey/options', {}, { base, origin: page })).body
    const assertion = await softAssert(pk, { challenge: signIn.challenge, origin: page, rpId: 'localhost' })
    expect((await d.call('POST', '/api/auth/passkey/verify', assertion, { base, origin: page })).status).toBe(200)
  })
})

describe('the sign-in PRF salt', () => {
  it('is SHA-256("noteflare:prf:signin:v1")', async () => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('noteflare:prf:signin:v1')))
    expect(btoa(String.fromCharCode(...digest))).toBe(SIGNIN_PRF_SALT)
  })
})
