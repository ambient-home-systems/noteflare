/**
 * Authenticator-app codes (RFC 6238 TOTP over RFC 4226 HOTP): HMAC-SHA1, 6 digits, 30-second steps,
 * one step of drift either way, and a step never accepted twice. A second proof for passphrase
 * sign-in on a browser the account hasn't used (docs/LOGIN-PLAN.md).
 *
 * The secret is stored in D1 as it is (table `totp`), since the server has to compute codes.
 */

export const TOTP_STEP_S = 30
export const TOTP_DIGITS = 6
/** Steps accepted either side of now, for a clock that's a little off. */
export const TOTP_DRIFT = 1
/** A secret being set up must be confirmed within this time. */
export const TOTP_PENDING_MS = 10 * 60_000
const SECRET_BYTES = 20 // 160 bits, as RFC 4226 recommends

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** RFC 4648 base32, without padding (what authenticator apps take). */
export function base32Encode(bytes: Uint8Array): string {
  let out = ''
  let bits = 0
  let value = 0
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(s: string): Uint8Array {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '')
  const out: number[] = []
  let bits = 0
  let value = 0
  for (const ch of clean) {
    const i = B32.indexOf(ch)
    if (i < 0) throw new Error('not base32')
    value = (value << 5) | i
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

export const newTotpSecret = () => base32Encode(crypto.getRandomValues(new Uint8Array(SECRET_BYTES)))

/** RFC 4226 HOTP: the code for this counter. */
export async function hotp(secret: Uint8Array, counter: number, digits = TOTP_DIGITS): Promise<string> {
  const msg = new Uint8Array(8)
  new DataView(msg.buffer).setBigUint64(0, BigInt(counter))
  const key = await crypto.subtle.importKey('raw', secret as Uint8Array<ArrayBuffer>, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg))
  const off = mac[19] & 15
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3]
  return String(bin % 10 ** digits).padStart(digits, '0')
}

/** The time step at this moment. */
export const totpStep = (nowMs: number) => Math.floor(nowMs / 1000 / TOTP_STEP_S)

/**
 * The step this code is for, within the drift window and after `lastStep` (never one already used),
 * or null. Every candidate step is computed and compared, whatever matches.
 */
export async function matchTotp(secretB32: string, code: string, nowMs: number, lastStep: number | null): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null
  const secret = base32Decode(secretB32)
  const now = totpStep(nowMs)
  let found: number | null = null
  for (let step = now - TOTP_DRIFT; step <= now + TOTP_DRIFT; step++) {
    const expected = await hotp(secret, step)
    if (equalStrings(expected, code) && (lastStep === null || step > lastStep) && found === null) found = step
  }
  return found
}

/** The address an authenticator app reads from the QR code. */
export function otpauthUri(secretB32: string, account: string, issuer = 'NoteFlare'): string {
  const label = encodeURIComponent(`${issuer}:${account}`)
  const q = new URLSearchParams({ secret: secretB32, issuer, algorithm: 'SHA1', digits: String(TOTP_DIGITS), period: String(TOTP_STEP_S) })
  return `otpauth://totp/${label}?${q}`
}

/** Equal-length strings compared without stopping at the first difference. */
export function equalStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// ---------------------------------------------------------------- storage

interface TotpRow {
  secret: string | null
  pending_secret: string | null
  pending_at: number | null
  last_step: number | null
}

const readRow = (db: D1Database, user: string) =>
  db.prepare('SELECT secret, pending_secret, pending_at, last_step FROM totp WHERE user_id = ?').bind(user).first<TotpRow>()

/** True when this person has a confirmed authenticator app. A missing table means none. */
export async function hasTotp(db: D1Database, user: string): Promise<boolean> {
  try {
    return !!(await readRow(db, user))?.secret
  } catch (e) {
    if (String(e).includes('no such table')) return false
    throw e
  }
}

/** Start setting one up: a new secret, kept pending until a code from it confirms it. A confirmed one stays meanwhile. */
export async function startTotp(db: D1Database, user: string, now = Date.now()): Promise<string> {
  const secret = newTotpSecret()
  await db
    .prepare(
      `INSERT INTO totp (user_id, secret, pending_secret, pending_at, last_step, updated_at) VALUES (?1, NULL, ?2, ?3, NULL, ?3)
       ON CONFLICT (user_id) DO UPDATE SET pending_secret = ?2, pending_at = ?3, updated_at = ?3`,
    )
    .bind(user, secret, now)
    .run()
  return secret
}

/** Confirm the pending secret with a code from it. True when it now counts. */
export async function confirmTotp(db: D1Database, user: string, code: string, now = Date.now()): Promise<boolean> {
  const row = await readRow(db, user)
  if (!row?.pending_secret || !row.pending_at || now - row.pending_at > TOTP_PENDING_MS) return false
  const step = await matchTotp(row.pending_secret, code, now, null)
  if (step === null) return false
  const res = await db
    .prepare('UPDATE totp SET secret = pending_secret, pending_secret = NULL, pending_at = NULL, last_step = ?, updated_at = ? WHERE user_id = ? AND pending_secret = ?')
    .bind(step, now, user, row.pending_secret)
    .run()
  return res.meta.changes === 1
}

/**
 * Check a sign-in code against the confirmed secret. The step is used up in the same statement that
 * checks it was unused, so two requests can't both spend one code.
 */
export async function useTotp(db: D1Database, user: string, code: string, now = Date.now()): Promise<boolean> {
  const row = await readRow(db, user)
  if (!row?.secret) return false
  const step = await matchTotp(row.secret, code, now, row.last_step)
  if (step === null) return false
  const res = await db
    .prepare('UPDATE totp SET last_step = ?1, updated_at = ?2 WHERE user_id = ?3 AND secret = ?4 AND (last_step IS NULL OR last_step < ?1)')
    .bind(step, now, user, row.secret)
    .run()
  return res.meta.changes === 1
}

export async function removeTotp(db: D1Database, user: string) {
  await db.prepare('DELETE FROM totp WHERE user_id = ?').bind(user).run()
}
