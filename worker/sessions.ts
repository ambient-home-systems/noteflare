/**
 * NoteFlare's own sign-in sessions, used when AUTH_MODE is `builtin` (docs/LOGIN-PLAN.md).
 *
 * The same shape as API tokens (worker/tokens.ts): the browser holds a random 256-bit token in an
 * HttpOnly cookie, and D1 stores only its SHA-256. A session ends 30 days after it was last used,
 * and 180 days after it was made whatever the use. Each isolate may trust its copy of a session for
 * SESSION_CACHE_MS, so ending one elsewhere takes effect everywhere within that time.
 *
 * Sessions are read only from the Cookie header: never from another header or the query string.
 * /api/v1 never looks at cookies at all.
 */
import { getCookie, LOCAL_HOSTS } from './auth'
import { hashToken } from './tokens'

const DAY_MS = 24 * 60 * 60 * 1000
/** A session not used for this long has ended. */
export const SESSION_IDLE_MS = 30 * DAY_MS
/** No session lasts longer than this after it was made, however often it is used. */
export const SESSION_MAX_MS = 180 * DAY_MS
/** Don't write `last_seen_at` on every request: once per window is enough (as LAST_USED_RESOLUTION_MS). */
export const SESSION_SEEN_RESOLUTION_MS = 10 * 60 * 1000
/** How long an isolate trusts its copy of a session: ending one takes effect everywhere within this. */
export const SESSION_CACHE_MS = 30_000

/** The cookie's name. `__Host-` binds it to this exact host, over HTTPS, at Path=/. */
export const SESSION_COOKIE = '__Host-nf_session'
/** On localhost (plain http in development) browsers refuse `__Host-` and Secure cookies. */
export const LOCAL_SESSION_COOKIE = 'nf_session'

/** 32 random bytes in base64url (43 characters, no padding). */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export interface Session {
  id: string
  user: string
}

interface SessionRow {
  id: string
  user_id: string
  created_at: number
  last_seen_at: number
}

type Waiter = { waitUntil(p: Promise<unknown>): void }

const isLocal = (req: Request) => LOCAL_HOSTS.has(new URL(req.url).hostname)
const cookieName = (req: Request) => (isLocal(req) ? LOCAL_SESSION_COOKIE : SESSION_COOKIE)

/** 32 random bytes, base64url: 256 bits, so guessing one is not a concern. */
export function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** The session token this request carries in its Cookie header (under this host's cookie name), or null. */
export function readSessionToken(req: Request): string | null {
  const v = getCookie(req.headers.get('Cookie'), cookieName(req))
  return v && TOKEN_RE.test(v) ? v : null
}

/** True when the request carries a session cookie at all, well-formed or not. */
export function hasSessionCookie(req: Request): boolean {
  return getCookie(req.headers.get('Cookie'), cookieName(req)) !== null
}

function cookie(req: Request, value: string, maxAgeS: number): string {
  // Strict: the browser never sends it with a request another site starts, links included.
  const attrs = [`${cookieName(req)}=${value}`, 'Path=/', `Max-Age=${maxAgeS}`, 'HttpOnly', 'SameSite=Strict']
  if (!isLocal(req)) attrs.push('Secure')
  return attrs.join('; ')
}

/** The Set-Cookie value that gives this browser a session. The server still enforces both expiries. */
export const sessionCookie = (req: Request, token: string) => cookie(req, token, Math.floor(SESSION_MAX_MS / 1000))
/** The Set-Cookie value that removes the session cookie. */
export const clearSessionCookie = (req: Request) => cookie(req, '', 0)

const expired = (r: Pick<SessionRow, 'created_at' | 'last_seen_at'>, now: number) =>
  now - r.last_seen_at >= SESSION_IDLE_MS || now - r.created_at >= SESSION_MAX_MS

// Per isolate: token hash → the row as last read, and when it was read. Only valid sessions are kept.
const cache = new WeakMap<object, Map<string, SessionRow & { at: number }>>()
const CACHE_MAX = 1000

function cacheFor(db: D1Database) {
  let m = cache.get(db)
  if (!m) cache.set(db, (m = new Map()))
  return m
}

/** Forget every cached session (after ending sessions, and between tests). */
export function clearSessionCache(db: D1Database) {
  cache.delete(db)
}

/** Start a session for someone who just signed in. Returns the token for the cookie, and the row's id. */
export async function createSession(db: D1Database, user: string, browser: string | null = null, now = Date.now()) {
  const token = newSessionToken()
  const id = crypto.randomUUID()
  await db
    .prepare('INSERT INTO sessions (id, user_id, hash, browser, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, user, await hashToken(token), browser, now, now)
    .run()
  return { id, token }
}

/**
 * Who this session token belongs to, or null when it is unknown, ended or expired.
 * Expired rows are left for the daily clean-up (purgeSessions).
 */
export async function verifySession(db: D1Database, token: string, ctx?: Waiter, now = Date.now()): Promise<Session | null> {
  if (!TOKEN_RE.test(token)) return null
  const hash = await hashToken(token)
  const m = cacheFor(db)
  let row: (SessionRow & { at: number }) | null = m.get(hash) ?? null
  if (!row || now - row.at >= SESSION_CACHE_MS) {
    m.delete(hash)
    let found: SessionRow | null
    try {
      found = await db
        .prepare('SELECT id, user_id, created_at, last_seen_at FROM sessions WHERE hash = ?')
        .bind(hash)
        .first<SessionRow>()
    } catch (e) {
      if (String(e).includes('no such table')) return null // migration not applied yet: no sessions
      throw e
    }
    if (!found) return null
    row = { ...found, at: now }
    if (m.size >= CACHE_MAX) m.clear()
    m.set(hash, row)
  }
  if (expired(row, now)) {
    m.delete(hash)
    return null
  }
  if (now - row.last_seen_at >= SESSION_SEEN_RESOLUTION_MS) {
    row.last_seen_at = now
    const write = db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(now, row.id).run()
    if (ctx) ctx.waitUntil(write.catch(() => {}))
    else await write
  }
  return { id: row.id, user: row.user_id }
}

const ignoreMissingTable = (e: unknown) => {
  if (!String(e).includes('no such table')) throw e
}

/** End one session (signing out). */
export async function endSession(db: D1Database, id: string) {
  await db.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run().catch(ignoreMissingTable)
  clearSessionCache(db)
}

/** End every session of this person except `keepId` (none kept when it is null). */
export async function endOtherSessions(db: D1Database, user: string, keepId: string | null) {
  await db
    .prepare('DELETE FROM sessions WHERE user_id = ? AND id IS NOT ?')
    .bind(user, keepId)
    .run()
    .catch(ignoreMissingTable)
  clearSessionCache(db)
}

/**
 * After a People entry (an address or "@domain") is removed: end the sessions of everyone it
 * covered who is no longer allowed. Someone still allowed by another entry keeps theirs.
 */
export async function endSessionsOfRemoved(db: D1Database, entry: string, stillAllowed: (email: string) => Promise<boolean>) {
  let users: string[]
  try {
    const { results } = await db
      .prepare(
        `SELECT DISTINCT user_id FROM sessions
         WHERE user_id = ?1 OR (substr(?1, 1, 1) = '@' AND substr(user_id, -length(?1)) = ?1)`,
      )
      .bind(entry)
      .all<{ user_id: string }>()
    users = results.map((r) => r.user_id)
  } catch (e) {
    ignoreMissingTable(e)
    return
  }
  for (const u of users) if (!(await stillAllowed(u))) await endOtherSessions(db, u, null)
}

/** The daily clean-up: rows past either expiry. */
export async function purgeSessions(db: D1Database, now = Date.now()) {
  await db
    .prepare('DELETE FROM sessions WHERE last_seen_at <= ? OR created_at <= ?')
    .bind(now - SESSION_IDLE_MS, now - SESSION_MAX_MS)
    .run()
}
