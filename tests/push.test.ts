import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { b64url, fromB64url, pushHeaders, runPushCron, purgeSentReminders, sendPush, vapidFrom, vapidJwt, PUSH_CRON } from '../worker/push'
import { emptyNote } from '../src/lib/noteModel'
import { reminderPatch } from '../src/lib/reminders'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const DAY = 24 * 60 * 60 * 1000
const FCM = 'https://fcm.googleapis.com/fcm/send/abc123'
const MOZ = 'https://updates.push.services.mozilla.com/wpush/v2/xyz'
const P256DH = 'B' + 'A'.repeat(86)
const AUTH = 'A'.repeat(22)
const sub = (endpoint: string) => ({ endpoint, expirationTime: null, keys: { p256dh: P256DH, auth: AUTH } })
const token = () => reminderPatch(1, {}).reminderToken!

/** A fresh VAPID key pair, as scripts/vapid.mjs makes it. */
async function vapidSecrets(subject = 'mailto:ops@example.com') {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return { VAPID_PUBLIC_KEY: b64url(raw), VAPID_PRIVATE_KEY: jwk.d!, VAPID_SUBJECT: subject, publicKey: pair.publicKey, jwk }
}

const decodeJson = (part: string) => JSON.parse(new TextDecoder().decode(fromB64url(part)))

function deployment(secrets: Record<string, string> = {}) {
  const db = sqliteD1()
  const env = (user: string) => ({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, DB: db, ...secrets }) as never
  const ctx = { waitUntil: () => {} } as never
  const as = (user: string) => (method: string, path: string, json?: unknown, headers: Record<string, string> = {}, base = '/api') =>
    worker.fetch(
      new Request(`http://localhost${base}${path}`, {
        method,
        headers: { ...(json !== undefined && { 'Content-Type': 'application/json' }), ...headers },
        body: json !== undefined ? JSON.stringify(json) : undefined,
      }) as never,
      env(user),
      ctx,
    )
  return { db, as, env }
}

describe('VAPID', () => {
  it('signs an ES256 JWT for the push service that verifies with the public key', async () => {
    const s = await vapidSecrets()
    const vapid = (await vapidFrom(s))!
    const now = 1_800_000_000_000
    const jwt = await vapidJwt('https://fcm.googleapis.com', vapid, now)
    const parts = jwt.split('.')
    expect(parts).toHaveLength(3)
    for (const p of parts) expect(p).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeJson(parts[0])).toEqual({ typ: 'JWT', alg: 'ES256' })
    const claims = decodeJson(parts[1])
    expect(claims.aud).toBe('https://fcm.googleapis.com')
    expect(claims.sub).toBe('mailto:ops@example.com')
    expect(claims.exp).toBeGreaterThan(now / 1000)
    expect(claims.exp).toBeLessThanOrEqual(now / 1000 + 12 * 3600)
    const sig = fromB64url(parts[2])
    expect(sig).toHaveLength(64)
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, s.publicKey, sig, new TextEncoder().encode(`${parts[0]}.${parts[1]}`))
    expect(ok).toBe(true)
  })

  it('takes the private key as a JWK too, and refuses keys that are missing or don’t match', async () => {
    const s = await vapidSecrets('https://notes.example.org')
    expect(await vapidFrom({ ...s, VAPID_PRIVATE_KEY: JSON.stringify(s.jwk) })).not.toBeNull()
    const other = await vapidSecrets()
    expect(await vapidFrom({ ...s, VAPID_PRIVATE_KEY: JSON.stringify(other.jwk) })).toBeNull()
    expect(await vapidFrom({ ...s, VAPID_SUBJECT: 'ops@example.com' })).toBeNull()
    expect(await vapidFrom({ ...s, VAPID_PUBLIC_KEY: '' })).toBeNull()
    expect(await vapidFrom({})).toBeNull()
  })

  it('sends Authorization: vapid t=<jwt>, k=<public key>, with TTL and Urgency', async () => {
    const s = await vapidSecrets()
    const headers = await pushHeaders(FCM, (await vapidFrom(s))!)
    expect(headers.Authorization).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${s.VAPID_PUBLIC_KEY}$`))
    expect(fromB64url(s.VAPID_PUBLIC_KEY)).toHaveLength(65)
    expect(headers.TTL).toBe('86400')
    expect(headers.Urgency).toBe('high')
  })

  it('posts an empty push to the endpoint', async () => {
    const s = await vapidSecrets()
    const calls: { url: string; init: RequestInit }[] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(null, { status: 201 })
    }) as unknown as typeof fetch
    expect(await sendPush(MOZ, (await vapidFrom(s))!, fetcher)).toBe(201)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(MOZ)
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.body ?? null).toBeNull()
    const h = new Headers(calls[0].init.headers)
    expect(h.get('TTL')).toBe('86400')
    expect(h.get('Urgency')).toBe('high')
    expect(decodeJson(h.get('Authorization')!.split('t=')[1].split('.')[1]).aud).toBe('https://updates.push.services.mozilla.com')
  })
})

describe('push routes', () => {
  it('give the public key, or null when push is off', async () => {
    const s = await vapidSecrets()
    const on = deployment({ VAPID_PUBLIC_KEY: s.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: s.VAPID_PRIVATE_KEY, VAPID_SUBJECT: s.VAPID_SUBJECT })
    expect(await (await on.as('a@example.com')('GET', '/push/key')).json()).toEqual({ publicKey: s.VAPID_PUBLIC_KEY })
    const off = deployment()
    expect(await (await off.as('a@example.com')('GET', '/push/key')).json()).toEqual({ publicKey: null })
  })

  it('are for the web app only: API tokens get 403', async () => {
    const d = deployment()
    const call = d.as('a@example.com')
    const created = await call('POST', '/tokens', { name: 'cli', scope: 'write', expiresInDays: 30 })
    expect(created.status).toBe(201)
    const { token: apiToken } = (await created.json()) as { token: string }
    const auth = { Authorization: `Bearer ${apiToken}` }
    expect((await call('GET', '/me', undefined, auth, '/api/v1')).status).toBe(200)
    for (const [method, path, body] of [
      ['GET', '/push/key'],
      ['POST', '/push/subscribe', sub(FCM)],
      ['GET', '/reminders'],
      ['PUT', `/reminders/${token()}`, { fireAt: Date.now() + DAY }],
      ['DELETE', `/reminders/${token()}`],
    ] as const) {
      expect((await call(method, path, body, auth, '/api/v1')).status, `${method} ${path}`).toBe(403)
    }
  })

  it('save a subscription at a push service, once per endpoint, and delete only your own', async () => {
    const d = deployment()
    const alice = d.as('alice@example.com')
    const bob = d.as('bob@example.com')
    expect((await alice('POST', '/push/subscribe', sub(FCM))).status).toBe(204)
    expect((await alice('POST', '/push/subscribe', sub(FCM))).status).toBe(204)
    expect(d.db.sqlite.prepare('SELECT user, endpoint FROM push_subscriptions').all()).toEqual([{ user: 'alice@example.com', endpoint: FCM }])
    // Not a push service, not https, a port, or missing keys: refused.
    for (const bad of [
      sub('https://evil.example.com/push'),
      sub('http://fcm.googleapis.com/fcm/send/x'),
      sub('https://fcm.googleapis.com:8443/x'),
      sub('https://fcm.googleapis.com.evil.com/x'),
      sub(`https://fcm.googleapis.com/${'x'.repeat(3000)}`),
      { endpoint: FCM },
      { ...sub(FCM), keys: { p256dh: 'short', auth: AUTH } },
    ]) {
      expect((await alice('POST', '/push/subscribe', bad)).status).toBe(400)
    }
    expect((await bob('DELETE', '/push/subscribe', { endpoint: FCM })).status).toBe(204)
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get()).toEqual({ n: 1 })
    expect((await alice('DELETE', '/push/subscribe', { endpoint: FCM })).status).toBe(204)
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get()).toEqual({ n: 0 })
  })

  it('schedule a reminder by token and time, and check both', async () => {
    const d = deployment()
    const alice = d.as('alice@example.com')
    const t = token()
    expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/)
    const at = Date.now() + DAY
    expect((await alice('PUT', `/reminders/${t}`, { fireAt: at })).status).toBe(204)
    expect(await (await alice('GET', '/reminders')).json()).toEqual({ reminders: [{ token: t, fireAt: at }] })
    // A bad token or a time out of range.
    expect((await alice('PUT', '/reminders/short', { fireAt: at })).status).toBe(400)
    expect((await alice('PUT', `/reminders/${t.slice(0, 21)}!`, { fireAt: at })).status).toBe(400)
    expect((await alice('PUT', `/reminders/${t}`, { fireAt: Date.now() - 2 * DAY })).status).toBe(400)
    expect((await alice('PUT', `/reminders/${t}`, { fireAt: Date.now() + 6 * 365 * DAY })).status).toBe(400)
    expect((await alice('PUT', `/reminders/${t}`, { fireAt: at + 0.5 })).status).toBe(400)
    expect((await alice('PUT', `/reminders/${t}`, { fireAt: String(at) })).status).toBe(400)
    expect((await alice('PUT', `/reminders/${t}`, null)).status).toBe(400)
    expect(await (await alice('GET', '/reminders')).json()).toEqual({ reminders: [{ token: t, fireAt: at }] })
  })

  it('refuse another person’s token with 409 and leave it alone', async () => {
    const d = deployment()
    const alice = d.as('alice@example.com')
    const bob = d.as('bob@example.com')
    const t = token()
    const at = Date.now() + DAY
    await alice('PUT', `/reminders/${t}`, { fireAt: at })
    expect((await bob('PUT', `/reminders/${t}`, { fireAt: at + 1000 })).status).toBe(409)
    expect((await bob('DELETE', `/reminders/${t}`)).status).toBe(204)
    expect(d.db.sqlite.prepare('SELECT user, fire_at FROM reminder_schedule').all()).toEqual([{ user: 'alice@example.com', fire_at: at }])
    expect(await (await bob('GET', '/reminders')).json()).toEqual({ reminders: [] })
    expect((await alice('DELETE', `/reminders/${t}`)).status).toBe(204)
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM reminder_schedule').get()).toEqual({ n: 0 })
  })

  it('send a moved reminder again, but not one set to the same time', async () => {
    const d = deployment()
    const alice = d.as('alice@example.com')
    const t = token()
    const at = Date.now() + DAY
    await alice('PUT', `/reminders/${t}`, { fireAt: at })
    d.db.sqlite.prepare('UPDATE reminder_schedule SET sent_at = 1').run()
    await alice('PUT', `/reminders/${t}`, { fireAt: at })
    expect(d.db.sqlite.prepare('SELECT sent_at FROM reminder_schedule').get()).toEqual({ sent_at: 1 })
    await alice('PUT', `/reminders/${t}`, { fireAt: at + 60_000 })
    expect(d.db.sqlite.prepare('SELECT sent_at, fire_at FROM reminder_schedule').get()).toEqual({ sent_at: null, fire_at: at + 60_000 })
  })

  it('never store which note a reminder is for', async () => {
    const d = deployment()
    const alice = d.as('alice@example.com')
    const note = { ...emptyNote(), title: 'Dentist', body: 'Call Dr. Who', labels: ['health'] }
    const patch = reminderPatch(Date.now() + DAY, note)
    await alice('POST', '/push/subscribe', sub(FCM))
    await alice('PUT', `/reminders/${patch.reminderToken}`, { fireAt: patch.reminder })
    const stored = JSON.stringify([
      d.db.sqlite.prepare('SELECT * FROM reminder_schedule').all(),
      d.db.sqlite.prepare('SELECT * FROM push_subscriptions').all(),
    ])
    for (const secret of [note.id, note.title, note.body, 'health']) expect(stored).not.toContain(secret)
    expect(stored).toContain(patch.reminderToken)
  })
})

describe('the push cron', () => {
  async function scheduled() {
    const s = await vapidSecrets()
    const secrets = { VAPID_PUBLIC_KEY: s.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: s.VAPID_PRIVATE_KEY, VAPID_SUBJECT: s.VAPID_SUBJECT }
    const d = deployment(secrets)
    const alice = d.as('alice@example.com')
    const bob = d.as('bob@example.com')
    const now = Date.now()
    const due = token()
    const due2 = token()
    const later = token()
    const bobs = token()
    await alice('POST', '/push/subscribe', sub(FCM))
    await alice('POST', '/push/subscribe', sub(MOZ))
    await alice('PUT', `/reminders/${due}`, { fireAt: now + 1000 })
    await alice('PUT', `/reminders/${due2}`, { fireAt: now + 2000 })
    await alice('PUT', `/reminders/${later}`, { fireAt: now + DAY })
    // Bob has no browser subscribed: his reminder is still marked, so it isn't tried forever.
    await bob('PUT', `/reminders/${bobs}`, { fireAt: now + 1000 })
    return { d, secrets, now, due, due2, later, bobs }
  }

  it('sends one push per person to each browser, marks what was due, and drops gone subscriptions', async () => {
    const { d, secrets, now, due, due2, later, bobs } = await scheduled()
    const calls: { url: string; init: RequestInit }[] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(null, { status: url === MOZ ? 410 : 201 })
    }) as unknown as typeof fetch
    const run = await runPushCron({ DB: d.db as never, ...secrets }, { now: now + 5000, fetcher })
    expect(run).toEqual({ due: 3, users: 2, sent: 1, removed: 1 })
    expect(calls.map((c) => c.url).sort()).toEqual([FCM, MOZ].sort())
    for (const c of calls) {
      expect(c.init.method).toBe('POST')
      expect(c.init.body ?? null).toBeNull()
    }
    const rows = d.db.sqlite.prepare('SELECT token, sent_at FROM reminder_schedule ORDER BY fire_at').all() as { token: string; sent_at: number | null }[]
    const sentAt = Object.fromEntries(rows.map((r) => [r.token, r.sent_at]))
    expect(sentAt[due]).toBe(now + 5000)
    expect(sentAt[due2]).toBe(now + 5000)
    expect(sentAt[bobs]).toBe(now + 5000)
    expect(sentAt[later]).toBeNull()
    // The 410 subscription is gone; the other one was seen working.
    expect(d.db.sqlite.prepare('SELECT endpoint, last_ok_at FROM push_subscriptions').all()).toEqual([{ endpoint: FCM, last_ok_at: now + 5000 }])

    // Nothing is sent twice.
    calls.length = 0
    expect((await runPushCron({ DB: d.db as never, ...secrets }, { now: now + 65_000, fetcher })).due).toBe(0)
    expect(calls).toHaveLength(0)
  })

  it('runs from the minute cron only, and does nothing without the VAPID secrets', async () => {
    const { d, secrets, now } = await scheduled()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 201 }))
    try {
      vi.useFakeTimers({ now: now + 5000, toFake: ['Date'] })
      // Push off: nothing is marked or sent.
      await worker.scheduled({ cron: PUSH_CRON } as never, { DB: d.db } as never, {} as never)
      expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM reminder_schedule WHERE sent_at IS NOT NULL').get()).toEqual({ n: 0 })
      expect(fetchSpy).not.toHaveBeenCalled()
      await worker.scheduled({ cron: PUSH_CRON } as never, { DB: d.db, ...secrets } as never, {} as never)
      expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM reminder_schedule WHERE sent_at IS NOT NULL').get()).toEqual({ n: 3 })
      expect(fetchSpy).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      fetchSpy.mockRestore()
    }
  })

  it('marks reminders long overdue (push was off) without sending them', async () => {
    const { d, secrets, now } = await scheduled()
    const fetcher = vi.fn(async () => new Response(null, { status: 201 })) as unknown as typeof fetch
    const run = await runPushCron({ DB: d.db as never, ...secrets }, { now: now + 2 * DAY, fetcher })
    expect(run.due).toBe(4)
    // Only the one due a day after it was set (`later`, at now + 1 day) is recent enough to ring.
    expect(run.users).toBe(1)
  })

  it('forgets reminders sent more than 30 days ago', async () => {
    const { d, now } = await scheduled()
    d.db.sqlite.prepare('UPDATE reminder_schedule SET sent_at = ? WHERE fire_at < ?').run(now - 31 * DAY, now + 10_000)
    await purgeSentReminders(d.db as never, now)
    expect(d.db.sqlite.prepare('SELECT COUNT(*) AS n FROM reminder_schedule').get()).toEqual({ n: 1 })
  })
})
