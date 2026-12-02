/**
 * Accounts for built-in sign-in (docs/LOGIN-PLAN.md, phase 4). An email address is only an account
 * name: nothing mails it, so nothing proves it. What binds an address to a person is a link an
 * administrator hands them, or, for an administrator, the setup code kept in D1.
 *
 * - An invite: `https://<host>/join#<token>`, 32 random bytes in the #fragment (never sent to the
 *   server by the browser), of which D1 keeps the SHA-256. Single use, bound to one address, 7 days.
 * - A sign-in link: the same, for an address that already has a vault, 24 hours. It signs that
 *   person in once; their notes still need their passphrase, passkey or recovery code.
 * - The setup code: the random value in D1 `settings.setup_code`. Reading it takes control of the
 *   Cloudflare account, which is the proof wanted. Replaced after each use.
 */
import { hashToken } from './tokens'
import { newSessionToken } from './sessions'
import { equalStrings } from './totp'

const HOUR_MS = 60 * 60 * 1000
/** A link for someone with no vault yet. */
export const JOIN_TTL_MS = 7 * 24 * HOUR_MS
/** A link for someone who has a vault: it signs them in once. */
export const SIGNIN_LINK_TTL_MS = 24 * HOUR_MS
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export interface InviteInfo {
  email: string
  kind: 'join' | 'signin'
  createdAt: number
  expiresAt: number
  usedAt: number | null
}

/**
 * Make a link for this address, replacing any unused one it had (so "New link" makes the old one
 * stop working). Returns the token, shown once in the link, and when it expires.
 */
export async function createInvite(db: D1Database, email: string, by: string, hasVault: boolean, now = Date.now()) {
  const token = newSessionToken()
  const expiresAt = now + (hasVault ? SIGNIN_LINK_TTL_MS : JOIN_TTL_MS)
  await db.batch([
    db.prepare('DELETE FROM invites WHERE email = ? AND used_at IS NULL').bind(email),
    db
      .prepare('INSERT INTO invites (id, hash, email, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), await hashToken(token), email, by, now, expiresAt),
  ])
  return { token, expiresAt, kind: hasVault ? ('signin' as const) : ('join' as const) }
}

/** The address a link is for, while it is unused and unexpired; null otherwise (unknown, used and expired look the same). */
export async function inviteFor(db: D1Database, token: unknown, now = Date.now()): Promise<string | null> {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null
  const row = await db
    .prepare('SELECT email FROM invites WHERE hash = ? AND used_at IS NULL AND expires_at > ?')
    .bind(await hashToken(token), now)
    .first<{ email: string }>()
  return row?.email ?? null
}

/** Use the link up. True for the one request that did; any other, at the same moment, gets false. */
export async function spendInvite(db: D1Database, token: string, now = Date.now()): Promise<boolean> {
  const res = await db
    .prepare('UPDATE invites SET used_at = ? WHERE hash = ? AND used_at IS NULL AND expires_at > ?')
    .bind(now, await hashToken(token), now)
    .run()
  return res.meta.changes === 1
}

/** The latest link of each address, for Settings → People (no token: it was shown once). */
export async function latestInvites(db: D1Database): Promise<InviteInfo[]> {
  try {
    const { results } = await db
      .prepare(
        `SELECT email, created_at, expires_at, used_at FROM invites i
         WHERE created_at = (SELECT MAX(created_at) FROM invites j WHERE j.email = i.email) ORDER BY email`,
      )
      .all<{ email: string; created_at: number; expires_at: number; used_at: number | null }>()
    return results.map((r) => ({
      email: r.email,
      kind: r.expires_at - r.created_at > SIGNIN_LINK_TTL_MS ? 'join' : 'signin',
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      usedAt: r.used_at,
    }))
  } catch (e) {
    if (String(e).includes('no such table')) return []
    throw e
  }
}

// ---------------------------------------------------------------- the setup code

const SETUP_CODE_KEY = 'setup_code'
const newCode = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')

/**
 * Make sure a setup code exists, so the first-run screen can tell its reader where to find it. The
 * same code the in-app Access setup uses (worker/setup.ts); that setup never runs in built-in mode.
 */
export async function ensureSetupCode(db: D1Database) {
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING').bind(SETUP_CODE_KEY, newCode()).run()
}

/** Does this match the setup code? Constant time; false when there is none. */
export async function setupCodeMatches(db: D1Database, given: unknown): Promise<string | null> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(SETUP_CODE_KEY).first<{ value: string }>()
  const code = typeof given === 'string' ? given.trim().toLowerCase() : ''
  const stored = row?.value ?? ''
  const same = stored.length === 64 && equalStrings(code.padEnd(64).slice(0, 64), stored) && code.length === 64
  return same ? stored : null
}

/** Use the code up: a new one replaces it, only if it is still the one just checked. */
export async function replaceSetupCode(db: D1Database, used: string): Promise<boolean> {
  const res = await db.prepare('UPDATE settings SET value = ? WHERE key = ? AND value = ?').bind(newCode(), SETUP_CODE_KEY, used).run()
  return res.meta.changes === 1
}

/**
 * The first administrator, named with the setup code when no administrator is named anywhere: their
 * address is saved as `allowed_emails` in D1. Only if none is saved meanwhile; true when it was.
 */
export async function nameFirstAdmin(db: D1Database, email: string): Promise<boolean> {
  const res = await db.prepare("INSERT INTO settings (key, value) VALUES ('allowed_emails', ?) ON CONFLICT (key) DO NOTHING").bind(email).run()
  return res.meta.changes === 1
}
