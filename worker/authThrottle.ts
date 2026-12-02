/**
 * Counting failed sign-in attempts in D1 (docs/LOGIN-PLAN.md, Throttling), for built-in sign-in.
 *
 * The per-IP rate limit (AUTH_LIMITER) is per Cloudflare location and approximate, so wrong
 * passphrases, authenticator codes and recovery codes are also counted per account: the first
 * FREE_FAILURES cost nothing, then each further failure blocks that key for 1, 2, 4… minutes, at
 * most an hour. A success clears the count.
 *
 * The caller picks the key. An attempt that presents a valid trusted-device cookie for the account
 * is counted under the device (`throttleKey('device', id)`), anything else under the address
 * (`throttleKey('account', email)`), known or not, so a stranger's failures never lock the owner out
 * of their own devices and the answers don't tell known addresses from unknown ones. Passkey
 * failures aren't counted: there is nothing to guess.
 */

/** Failures that impose no wait. */
export const FREE_FAILURES = 5
/** The first block, after FREE_FAILURES + 1 failures; it doubles with each further failure. */
export const FIRST_BLOCK_MS = 60_000
/** The longest block. */
export const MAX_BLOCK_MS = 60 * 60_000
/** A count left alone this long (and not blocking) starts again from zero, and the clean-up deletes it. */
export const THROTTLE_RESET_MS = 24 * 60 * 60_000

/** The D1 key for an account (an address, lowercased) or a trusted device (its row id): a SHA-256. */
export async function throttleKey(kind: 'account' | 'device', id: string): Promise<string> {
  const value = kind === 'account' ? id.trim().toLowerCase() : id
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${kind}:${value}`))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** How long a key is blocked for after this many failures in a row (0: not blocked). */
export function blockFor(failures: number): number {
  const over = failures - FREE_FAILURES
  if (over <= 0) return 0
  return Math.min(FIRST_BLOCK_MS * 2 ** Math.min(over - 1, 30), MAX_BLOCK_MS)
}

/** Milliseconds until this key may try again; 0 when it may try now. Check before every attempt. */
export async function retryAfterMs(db: D1Database, key: string, now = Date.now()): Promise<number> {
  const row = await db.prepare('SELECT blocked_until FROM auth_throttle WHERE key = ?').bind(key).first<{ blocked_until: number }>()
  return row && row.blocked_until > now ? row.blocked_until - now : 0
}

/** Count a failed attempt. Returns how long the key is now blocked for (0: not yet). */
export async function recordFailure(db: D1Database, key: string, now = Date.now()): Promise<number> {
  // One statement, so concurrent failures can't lose a count. A stale, unblocked count starts over.
  const row = await db
    .prepare(
      `INSERT INTO auth_throttle (key, failures, blocked_until, updated_at) VALUES (?1, 1, 0, ?2)
       ON CONFLICT (key) DO UPDATE SET
         failures = CASE WHEN blocked_until <= ?2 AND updated_at <= ?2 - ?3 THEN 1 ELSE failures + 1 END,
         updated_at = ?2
       RETURNING failures`,
    )
    .bind(key, now, THROTTLE_RESET_MS)
    .first<{ failures: number }>()
  const block = blockFor(row?.failures ?? 1)
  if (block) await db.prepare('UPDATE auth_throttle SET blocked_until = ? WHERE key = ?').bind(now + block, key).run()
  return block
}

/** A successful sign-in clears the key's count. */
export async function clearFailures(db: D1Database, key: string) {
  await db.prepare('DELETE FROM auth_throttle WHERE key = ?').bind(key).run()
}

/** The daily clean-up: counts that no longer block and have been left alone for THROTTLE_RESET_MS. */
export async function purgeThrottle(db: D1Database, now = Date.now()) {
  await db.prepare('DELETE FROM auth_throttle WHERE blocked_until <= ? AND updated_at <= ?').bind(now, now - THROTTLE_RESET_MS).run()
}
