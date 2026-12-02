/**
 * Passkeys that sign in (docs/LOGIN-PLAN.md, phase 3). Parsing and checking WebAuthn responses is
 * left entirely to @simplewebauthn/server; this file only decides what to expect: the relying party,
 * the origins, and single-use challenges kept in D1.
 */
import type { AuthenticatorTransport } from '@simplewebauthn/server'
import { LOCAL_HOSTS } from './auth'

/** A challenge must be answered within this time, and only once. */
export const CHALLENGE_TTL_MS = 5 * 60_000

export const b64url = (bytes: Uint8Array) => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

/**
 * Who the passkey is for, and where the ceremony may come from: the app's own hostname as RP ID
 * (what passkeys made before used by default), never the share host. In development the page is
 * served by Vite on another localhost port than the Worker's, so a localhost Origin is expected too.
 */
export function relyingParty(req: Request, shareHost?: string): { rpID: string; origins: string[] } | null {
  const url = new URL(req.url)
  if (shareHost && url.hostname === shareHost.toLowerCase()) return null
  const origins = [url.origin]
  if (LOCAL_HOSTS.has(url.hostname)) {
    try {
      const page = new URL(req.headers.get('Origin') ?? '')
      if (LOCAL_HOSTS.has(page.hostname) && !origins.includes(page.origin)) origins.push(page.origin)
    } catch {
      /* no Origin: only our own */
    }
  }
  return { rpID: url.hostname, origins }
}

/** Keep a challenge the server just gave out, for one ceremony: adding a passkey (`register`, for that person) or signing in. */
export async function saveChallenge(db: D1Database, challenge: string, purpose: 'register' | 'signin', user: string | null, now = Date.now()) {
  await db
    .prepare('INSERT INTO auth_challenges (challenge, purpose, user_id, expires_at) VALUES (?, ?, ?, ?)')
    .bind(challenge, purpose, user, now + CHALLENGE_TTL_MS)
    .run()
}

/**
 * What the library calls with the challenge a response answers: true when it is one this server gave
 * out for this purpose (and person), not expired, and not used before. It is deleted in the same
 * statement, so it can never be used twice, whatever the outcome.
 */
export function spendChallenge(db: D1Database, purpose: 'register' | 'signin', user: string | null, now = Date.now()) {
  return async (challenge: string): Promise<boolean> => {
    const row = await db
      .prepare('DELETE FROM auth_challenges WHERE challenge = ? AND purpose = ? AND expires_at > ? RETURNING user_id')
      .bind(challenge, purpose, now)
      .first<{ user_id: string | null }>()
    return !!row && (row.user_id ?? null) === user
  }
}

/** The account's WebAuthn user handle (32 random bytes, base64url), made the first time it's needed. Null without a vault. */
export async function webauthnUserId(db: D1Database, user: string): Promise<string | null> {
  const fresh = b64url(crypto.getRandomValues(new Uint8Array(32)))
  await db.prepare('UPDATE vaults SET webauthn_user_id = ? WHERE user_id = ? AND webauthn_user_id IS NULL').bind(fresh, user).run()
  const row = await db.prepare('SELECT webauthn_user_id FROM vaults WHERE user_id = ?').bind(user).first<{ webauthn_user_id: string | null }>()
  return row?.webauthn_user_id ?? null
}

/** Transports as stored (a JSON array), for excludeCredentials and verification. */
export function transportsOf(json: string | null): AuthenticatorTransport[] {
  try {
    const v = JSON.parse(json ?? '[]')
    return Array.isArray(v) ? v.filter((t): t is AuthenticatorTransport => typeof t === 'string').slice(0, 8) : []
  } catch {
    return []
  }
}
