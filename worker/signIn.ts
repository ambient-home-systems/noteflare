/**
 * Built-in sign-in, passphrase and recovery code (docs/LOGIN-PLAN.md, phase 2): sign-in keys and
 * their verifiers, the stable fake salt for addresses with no vault, and trusted devices.
 *
 * The server only ever receives the two derived sign-in keys (authKey, recoveryAuthKey: 32 bytes,
 * base64) and keeps their SHA-256. Never the passphrase, the Argon2id output or the recovery code.
 * Nothing here logs what it receives.
 */
import { getCookie, LOCAL_HOSTS } from './auth'
import { newSessionToken } from './sessions'
import { hashToken } from './tokens'
import { equalStrings } from './totp'

const DAY_MS = 24 * 60 * 60 * 1000

// ---------------------------------------------------------------- keys and verifiers

const B64_KEY_RE = /^[A-Za-z0-9+/]{43}=$/

/** A sign-in key as sent: standard base64 of exactly 32 bytes. Anything else is null. */
export function parseKey(v: unknown): Uint8Array | null {
  if (typeof v !== 'string' || !B64_KEY_RE.test(v)) return null
  const bin = atob(v)
  if (bin.length !== 32) return null
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

/** What D1 keeps for a sign-in key: its SHA-256, in hex. */
export async function verifierOf(key: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', key as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Compared to when there is nothing to compare with (an unknown address, an account with no
 * verifier), so the work done doesn't say which it was. Random per isolate: nothing can match it.
 * Made on first use: Workers refuse random values at module load (the Worker wouldn't start).
 */
let dummyVerifier: string | null = null
const dummy = () => (dummyVerifier ??= [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join(''))

/**
 * Does this key match the stored verifier? Always hashes and compares in constant time, against a
 * dummy when there is no verifier (which never matches).
 */
export async function keyMatches(key: Uint8Array | null, stored: string | null | undefined): Promise<boolean> {
  const given = await verifierOf(key ?? new Uint8Array(32))
  const same = equalStrings(given, stored ?? dummy())
  return !!key && !!stored && same
}

/** An email address as an account name: trimmed, lowercased, one @, no spaces. Null otherwise. */
export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().toLowerCase()
  return s.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(s) ? s : null
}

// ---------------------------------------------------------------- the fake salt

const AUTH_SECRET_KEY = 'auth_secret'
const secrets = new WeakMap<object, Promise<CryptoKey>>()

/** The random secret behind fake salts, kept in D1 `settings` and made on first use. */
function authSecret(db: D1Database): Promise<CryptoKey> {
  let p = secrets.get(db)
  if (!p) {
    p = (async () => {
      const fresh = crypto.getRandomValues(new Uint8Array(32))
      let s = ''
      for (const b of fresh) s += String.fromCharCode(b)
      // Two isolates making it at once: the first write wins and both read it back.
      await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING').bind(AUTH_SECRET_KEY, btoa(s)).run()
      const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(AUTH_SECRET_KEY).first<{ value: string }>()
      if (!row) throw new Error('auth_secret missing')
      const raw = Uint8Array.from(atob(row.value), (c) => c.charCodeAt(0))
      return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    })()
    p.catch(() => secrets.delete(db))
    secrets.set(db, p)
  }
  return p
}

/**
 * A salt for an address with no vault (or not allowed): the first 16 bytes of HMAC-SHA256 under the
 * deployment's secret. Stable for that address, so asking twice can't tell it from a real one.
 */
export async function fakeSalt(db: D1Database, email: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await authSecret(db), new TextEncoder().encode(`salt:${email}`)))
  let s = ''
  for (const b of mac.slice(0, 16)) s += String.fromCharCode(b)
  return btoa(s)
}

/** Forget the cached secret (tests). */
export function clearAuthSecretCache(db: D1Database) {
  secrets.delete(db)
}

// ---------------------------------------------------------------- trusted devices

/** A browser that completed a full sign-in for an account stays trusted this long. */
export const DEVICE_TTL_MS = 365 * DAY_MS
export const DEVICE_COOKIE = '__Host-nf_device'
export const LOCAL_DEVICE_COOKIE = 'nf_device'
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

const isLocal = (req: Request) => LOCAL_HOSTS.has(new URL(req.url).hostname)
const deviceCookieName = (req: Request) => (isLocal(req) ? LOCAL_DEVICE_COOKIE : DEVICE_COOKIE)

function readDeviceToken(req: Request): string | null {
  const v = getCookie(req.headers.get('Cookie'), deviceCookieName(req))
  return v && TOKEN_RE.test(v) ? v : null
}

/** The Set-Cookie value for the device cookie: like the session's, for a year. */
export function deviceCookie(req: Request, token: string): string {
  const attrs = [`${deviceCookieName(req)}=${token}`, 'Path=/', `Max-Age=${Math.floor(DEVICE_TTL_MS / 1000)}`, 'HttpOnly', 'SameSite=Strict']
  if (!isLocal(req)) attrs.push('Secure')
  return attrs.join('; ')
}

const ignoreMissingTable = (e: unknown) => {
  if (!/no such (table|column)|has no column named/.test(String(e))) throw e
}

/** The id of this browser's trusted-device row for this account, or null. */
export async function trustedDevice(db: D1Database, req: Request, user: string, now = Date.now()): Promise<string | null> {
  const token = readDeviceToken(req)
  if (!token) return null
  try {
    const row = await db
      .prepare('SELECT id FROM trusted_devices WHERE hash = ? AND user_id = ? AND expires_at > ?')
      .bind(await hashToken(token), user, now)
      .first<{ id: string }>()
    if (row) await db.prepare('UPDATE trusted_devices SET last_used_at = ? WHERE id = ?').bind(now, row.id).run()
    return row?.id ?? null
  } catch (e) {
    ignoreMissingTable(e)
    return null
  }
}

/**
 * Trust this browser for this account for a year (after a full sign-in). Keeps the browser's device
 * cookie when it has one, so one browser has one cookie whichever accounts it is trusted for.
 * Returns the Set-Cookie value to send, or null when the table isn't there yet.
 */
export async function trustDevice(db: D1Database, req: Request, user: string, browser: string | null, now = Date.now()): Promise<string | null> {
  const token = readDeviceToken(req) ?? newSessionToken()
  try {
    await db
      .prepare(
        `INSERT INTO trusted_devices (id, user_id, hash, browser, created_at, last_used_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)
         ON CONFLICT (hash, user_id) DO UPDATE SET expires_at = ?6, last_used_at = ?5`,
      )
      .bind(crypto.randomUUID(), user, await hashToken(token), browser, now, now + DEVICE_TTL_MS)
      .run()
  } catch (e) {
    ignoreMissingTable(e)
    return null
  }
  return deviceCookie(req, token)
}

/** Forget every trusted device of this person except `keepId` (none kept when null). */
export async function forgetOtherDevices(db: D1Database, user: string, keepId: string | null) {
  await db.prepare('DELETE FROM trusted_devices WHERE user_id = ? AND id IS NOT ?').bind(user, keepId).run().catch(ignoreMissingTable)
}
