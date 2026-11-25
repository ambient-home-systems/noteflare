/**
 * Content-free Web Push for reminders.
 *
 * The server learns *that* a reminder exists and *when* it fires, never which note: each reminder
 * is a random token the browser makes and keeps inside the encrypted note (`reminderToken`). At
 * that time the minute cron sends an empty push (no payload, so nothing to encrypt) to each of the
 * person's browsers; the service worker shows "NoteFlare reminder" and the app, once open and
 * unlocked, shows which note.
 *
 * VAPID (RFC 8292) is signed here with WebCrypto: an ES256 JWT and the public key in the
 * Authorization header. Without the VAPID secrets push is off: the key endpoint answers null and
 * the cron does nothing.
 */

export interface PushEnv {
  DB: D1Database
  /** The application server's public key: base64url of the uncompressed P-256 point (65 bytes). */
  VAPID_PUBLIC_KEY?: string
  /** Its private key: a JWK (JSON) or base64url of the 32-byte `d`. */
  VAPID_PRIVATE_KEY?: string
  /** Who runs this deployment, for the push services: `mailto:you@example.com` or an https URL. */
  VAPID_SUBJECT?: string
}

type Result = { status: number; body: unknown }

/** The cron string that runs the push sender (wrangler.jsonc `triggers.crons`). */
export const PUSH_CRON = '* * * * *'

export const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/
const B64URL_RE = /^[A-Za-z0-9_-]+$/
const DAY_MS = 24 * 60 * 60 * 1000
const YEAR_MS = 365 * DAY_MS
/** Most reminders scheduled at once for one person, and most browsers subscribed. */
export const MAX_PENDING_PER_USER = 5000
export const MAX_SUBSCRIPTIONS_PER_USER = 20
/** Most due reminders handled in one cron run. */
const BATCH = 500
/** A reminder more than this overdue when the cron sees it (push was off, say) is marked sent without a push. */
const STALE_MS = DAY_MS
/** Fired reminders are forgotten after 30 days (daily cron). */
const KEEP_SENT_MS = 30 * DAY_MS
const MAX_ENDPOINT = 2048
const JWT_TTL_S = 12 * 60 * 60
/**
 * The browser vendors' push services. The Worker POSTs to a subscription's endpoint, so only these
 * hosts are accepted: an endpoint can't point the Worker at anything else.
 */
const PUSH_HOST_SUFFIXES = ['.googleapis.com', '.mozilla.com', '.push.apple.com', '.notify.windows.com']

// ---------------------------------------------------------------- base64url

export function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const b64urlText = (text: string) => b64url(new TextEncoder().encode(text))

// ---------------------------------------------------------------- VAPID

export interface Vapid {
  /** base64url uncompressed point, as sent in `k=`. */
  publicKey: string
  subject: string
  key: CryptoKey
}

let cached: { id: string; vapid: Promise<Vapid | null> } | null = null

/** The VAPID key pair from the secrets, or null when push is off (any of the three unset or unusable). */
export function vapidFrom(env: Pick<PushEnv, 'VAPID_PUBLIC_KEY' | 'VAPID_PRIVATE_KEY' | 'VAPID_SUBJECT'>): Promise<Vapid | null> {
  const pub = env.VAPID_PUBLIC_KEY?.trim()
  const priv = env.VAPID_PRIVATE_KEY?.trim()
  const subject = env.VAPID_SUBJECT?.trim()
  if (!pub || !priv || !subject) return Promise.resolve(null)
  const id = `${pub}\n${priv}\n${subject}`
  if (cached?.id !== id) cached = { id, vapid: importVapid(pub, priv, subject).catch(() => null) }
  return cached.vapid
}

/** Only the public key, for the browser's applicationServerKey; null when push is off. */
export async function publicKey(env: PushEnv): Promise<string | null> {
  return (await vapidFrom(env))?.publicKey ?? null
}

async function importVapid(pub: string, priv: string, subject: string): Promise<Vapid> {
  if (!B64URL_RE.test(pub)) throw new Error('VAPID_PUBLIC_KEY is not base64url')
  const point = fromB64url(pub)
  if (point.length !== 65 || point[0] !== 4) throw new Error('VAPID_PUBLIC_KEY must be an uncompressed P-256 point')
  if (!/^mailto:.+@.+/.test(subject) && !/^https:\/\/.+/.test(subject)) throw new Error('VAPID_SUBJECT must be mailto: or https:')
  const x = b64url(point.subarray(1, 33))
  const y = b64url(point.subarray(33, 65))
  let jwk: JsonWebKey
  if (priv.startsWith('{')) {
    const given = JSON.parse(priv) as JsonWebKey
    if (given.kty !== 'EC' || given.crv !== 'P-256' || typeof given.d !== 'string') throw new Error('VAPID_PRIVATE_KEY is not a P-256 JWK')
    if ((given.x && given.x !== x) || (given.y && given.y !== y)) throw new Error('VAPID keys do not match')
    jwk = { kty: 'EC', crv: 'P-256', d: given.d, x, y, ext: true }
  } else {
    if (!B64URL_RE.test(priv) || fromB64url(priv).length !== 32) throw new Error('VAPID_PRIVATE_KEY must be 32 bytes, base64url')
    jwk = { kty: 'EC', crv: 'P-256', d: priv, x, y, ext: true }
  }
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  return { publicKey: pub, subject, key }
}

/** An ES256 JWT for a push service: `aud` its origin, `exp` within 12 hours, `sub` who we are. */
export async function vapidJwt(audience: string, vapid: Vapid, now = Date.now()): Promise<string> {
  const header = b64urlText(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  const claims = b64urlText(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + JWT_TTL_S, sub: vapid.subject }))
  const input = `${header}.${claims}`
  // WebCrypto's ECDSA signature is already r || s (IEEE P1363, 64 bytes), what JWS wants.
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapid.key, new TextEncoder().encode(input))
  return `${input}.${b64url(new Uint8Array(sig))}`
}

/** The headers of an empty push to `endpoint`. */
export async function pushHeaders(endpoint: string, vapid: Vapid, now = Date.now()): Promise<Record<string, string>> {
  const jwt = await vapidJwt(new URL(endpoint).origin, vapid, now)
  return { Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`, TTL: '86400', Urgency: 'high' }
}

/** Send an empty push; the push service's status (0 when it couldn't be reached). */
export async function sendPush(endpoint: string, vapid: Vapid, fetcher: typeof fetch = fetch, now = Date.now()): Promise<number> {
  try {
    const res = await fetcher(endpoint, { method: 'POST', headers: await pushHeaders(endpoint, vapid, now) })
    await res.body?.cancel().catch(() => {})
    return res.status
  } catch {
    return 0
  }
}

// ---------------------------------------------------------------- subscriptions

/** An https endpoint at one of the browser vendors' push services. */
export function isPushEndpoint(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > MAX_ENDPOINT) return false
  let url: URL
  try {
    url = new URL(v)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  return PUSH_HOST_SUFFIXES.some((s) => host.endsWith(s))
}

const isKey = (v: unknown, min: number, max: number): v is string => typeof v === 'string' && v.length >= min && v.length <= max && B64URL_RE.test(v.replace(/=+$/, ''))

/** Save a browser's subscription (PushSubscription JSON) for this person; the same endpoint again updates it. */
export async function subscribe(db: D1Database, user: string, body: unknown, now = Date.now()): Promise<Result> {
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null
  const p256dh = b?.keys?.p256dh
  const auth = b?.keys?.auth
  if (!isPushEndpoint(b?.endpoint) || !isKey(p256dh, 80, 100) || !isKey(auth, 16, 32)) return { status: 400, body: { error: 'bad_request' } }
  await db
    .prepare(
      `INSERT INTO push_subscriptions (id, user, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user = excluded.user, p256dh = excluded.p256dh, auth = excluded.auth`,
    )
    .bind(crypto.randomUUID(), user, b!.endpoint, p256dh, auth, now)
    .run()
  // Keep the newest few: a browser that lost its subscription can't unsubscribe the old one.
  await db
    .prepare(
      `DELETE FROM push_subscriptions WHERE user = ? AND id NOT IN
       (SELECT id FROM push_subscriptions WHERE user = ? ORDER BY created_at DESC, id LIMIT ?)`,
    )
    .bind(user, user, MAX_SUBSCRIPTIONS_PER_USER)
    .run()
  return { status: 204, body: null }
}

/** Forget a browser's subscription (only the caller's own). */
export async function unsubscribe(db: D1Database, user: string, body: unknown): Promise<Result> {
  const endpoint = (body as { endpoint?: unknown } | null)?.endpoint
  if (typeof endpoint !== 'string' || endpoint.length > MAX_ENDPOINT) return { status: 400, body: { error: 'bad_request' } }
  await db.prepare('DELETE FROM push_subscriptions WHERE user = ? AND endpoint = ?').bind(user, endpoint).run()
  return { status: 204, body: null }
}

// ---------------------------------------------------------------- reminder schedule

/** The caller's reminders not yet sent: `{ reminders: [{ token, fireAt }] }`. */
export async function listReminders(db: D1Database, user: string): Promise<Result> {
  const { results } = await db
    .prepare('SELECT token, fire_at FROM reminder_schedule WHERE user = ? AND sent_at IS NULL ORDER BY fire_at LIMIT ?')
    .bind(user, MAX_PENDING_PER_USER)
    .all<{ token: string; fire_at: number }>()
  return { status: 200, body: { reminders: results.map((r) => ({ token: r.token, fireAt: r.fire_at })) } }
}

/**
 * Schedule (or move) a reminder. A token another person already scheduled is theirs: 409, unchanged
 * (in a shared notebook only whoever set the reminder is notified). A new time sends it again.
 */
export async function putReminder(db: D1Database, user: string, token: string, body: unknown, now = Date.now()): Promise<Result> {
  if (!TOKEN_RE.test(token)) return { status: 400, body: { error: 'bad_token' } }
  const fireAt = (body as { fireAt?: unknown } | null)?.fireAt
  if (!Number.isSafeInteger(fireAt) || (fireAt as number) < now - DAY_MS || (fireAt as number) > now + 5 * YEAR_MS) {
    return { status: 400, body: { error: 'bad_fire_at' } }
  }
  const owner = await db.prepare('SELECT user FROM reminder_schedule WHERE token = ?').bind(token).first<{ user: string }>()
  if (owner && owner.user !== user) return { status: 409, body: { error: 'not_yours' } }
  if (!owner) {
    const count = await db
      .prepare('SELECT COUNT(*) AS n FROM reminder_schedule WHERE user = ? AND sent_at IS NULL')
      .bind(user)
      .first<{ n: number }>()
    if ((count?.n ?? 0) >= MAX_PENDING_PER_USER) return { status: 429, body: { error: 'too_many_reminders' } }
  }
  // The WHERE keeps another person's row as it is, even if they took the token since the check above.
  const r = await db
    .prepare(
      `INSERT INTO reminder_schedule (token, user, fire_at, sent_at) VALUES (?, ?, ?, NULL)
       ON CONFLICT(token) DO UPDATE SET
         sent_at = CASE WHEN reminder_schedule.fire_at = excluded.fire_at THEN reminder_schedule.sent_at ELSE NULL END,
         fire_at = excluded.fire_at
       WHERE reminder_schedule.user = excluded.user`,
    )
    .bind(token, user, fireAt)
    .run()
  if (!r.meta.changes) return { status: 409, body: { error: 'not_yours' } }
  return { status: 204, body: null }
}

/** Cancel a reminder (only the caller's own; someone else's or an unknown token is left alone). */
export async function deleteReminder(db: D1Database, user: string, token: string): Promise<Result> {
  if (!TOKEN_RE.test(token)) return { status: 400, body: { error: 'bad_token' } }
  await db.prepare('DELETE FROM reminder_schedule WHERE token = ? AND user = ?').bind(token, user).run()
  return { status: 204, body: null }
}

// ---------------------------------------------------------------- cron

export interface PushRun {
  due: number
  users: number
  sent: number
  removed: number
}

/**
 * The minute cron: every reminder due and not yet sent is marked sent, and each person with one
 * gets a single empty push on each of their browsers. Marked first, so an overlapping run can't
 * send twice; a person with no browser subscribed is marked too, so it isn't retried forever.
 */
export async function runPushCron(env: PushEnv, opts: { now?: number; fetcher?: typeof fetch } = {}): Promise<PushRun> {
  const run: PushRun = { due: 0, users: 0, sent: 0, removed: 0 }
  const vapid = await vapidFrom(env)
  if (!vapid) return run
  const now = opts.now ?? Date.now()
  const { results: due } = await env.DB
    .prepare('SELECT token, user, fire_at FROM reminder_schedule WHERE fire_at <= ? AND sent_at IS NULL ORDER BY fire_at LIMIT ?')
    .bind(now, BATCH)
    .all<{ token: string; user: string; fire_at: number }>()
  run.due = due.length
  if (!due.length) return run
  await env.DB.batch(
    due.map((r) => env.DB.prepare('UPDATE reminder_schedule SET sent_at = ? WHERE token = ? AND sent_at IS NULL').bind(now, r.token)),
  )
  const users = [...new Set(due.filter((r) => r.fire_at >= now - STALE_MS).map((r) => r.user))]
  run.users = users.length
  for (const user of users) {
    const { results: subs } = await env.DB
      .prepare('SELECT id, endpoint FROM push_subscriptions WHERE user = ?')
      .bind(user)
      .all<{ id: string; endpoint: string }>()
    await Promise.all(
      subs.map(async (s) => {
        // Checked again: a row from before this check existed must not aim the Worker elsewhere.
        if (!isPushEndpoint(s.endpoint)) return
        const status = await sendPush(s.endpoint, vapid, opts.fetcher, now)
        if (status >= 200 && status < 300) {
          run.sent++
          await env.DB.prepare('UPDATE push_subscriptions SET last_ok_at = ? WHERE id = ?').bind(now, s.id).run()
        } else if (status === 404 || status === 410) {
          // The browser unsubscribed or the subscription expired.
          run.removed++
          await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(s.id).run()
        }
      }),
    )
  }
  return run
}

/** The daily cron: forget reminders sent more than 30 days ago. */
export async function purgeSentReminders(db: D1Database, now = Date.now()) {
  await db.prepare('DELETE FROM reminder_schedule WHERE sent_at IS NOT NULL AND sent_at < ?').bind(now - KEEP_SENT_MS).run()
}
