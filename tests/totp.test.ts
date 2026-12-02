import { describe, expect, it } from 'vitest'
import { base32Decode, base32Encode, confirmTotp, hotp, matchTotp, otpauthUri, startTotp, totpStep, useTotp, hasTotp, TOTP_PENDING_MS } from '../worker/totp'
import { sqliteD1 } from './helpers/d1'

// RFC 6238 appendix B: the SHA-1 secret is the ASCII "12345678901234567890", codes have 8 digits.
const RFC_SECRET = new TextEncoder().encode('12345678901234567890')
const RFC_VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
]

describe('RFC 6238 / RFC 4226', () => {
  it('gives the RFC 6238 test vectors (SHA-1, 30-second steps)', async () => {
    for (const [t, code] of RFC_VECTORS) expect(await hotp(RFC_SECRET, totpStep(t * 1000), 8)).toBe(code)
  })

  it('gives the RFC 4226 HOTP vectors, as 6 digits', async () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489']
    for (let i = 0; i < expected.length; i++) expect(await hotp(RFC_SECRET, i)).toBe(expected[i])
  })

  it('base32 round-trips, as authenticator apps write it', () => {
    expect(base32Encode(RFC_SECRET)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
    expect(base32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq')).toEqual(RFC_SECRET)
  })
})

describe('matching a code', () => {
  const B32 = base32Encode(RFC_SECRET)
  const T = 1111111111 * 1000
  const codeAt = (ms: number) => hotp(RFC_SECRET, totpStep(ms))

  it('accepts one step of drift either way, not two', async () => {
    expect(await matchTotp(B32, await codeAt(T), T, null)).toBe(totpStep(T))
    expect(await matchTotp(B32, await codeAt(T - 30_000), T, null)).toBe(totpStep(T) - 1)
    expect(await matchTotp(B32, await codeAt(T + 30_000), T, null)).toBe(totpStep(T) + 1)
    expect(await matchTotp(B32, await codeAt(T - 60_000), T, null)).toBeNull()
    expect(await matchTotp(B32, await codeAt(T + 60_000), T, null)).toBeNull()
  })

  it('never accepts a step at or before the last one used', async () => {
    const code = await codeAt(T)
    expect(await matchTotp(B32, code, T, totpStep(T))).toBeNull()
    expect(await matchTotp(B32, code, T, totpStep(T) - 1)).toBe(totpStep(T))
  })

  it('refuses anything but six digits', async () => {
    for (const bad of ['', '12345', '1234567', 'abcdef', ' 123456']) expect(await matchTotp(B32, bad, T, null)).toBeNull()
  })

  it('makes the otpauth:// address apps read from a QR code', () => {
    expect(otpauthUri('ABC', 'me@example.com')).toBe('otpauth://totp/NoteFlare%3Ame%40example.com?secret=ABC&issuer=NoteFlare&algorithm=SHA1&digits=6&period=30')
  })
})

describe('in D1', () => {
  const now = 1_800_000_000_000
  const code = async (secret: string, ms = now) => hotp(base32Decode(secret), totpStep(ms))

  it('counts only once confirmed with a code from it', async () => {
    const db = sqliteD1() as never
    const secret = await startTotp(db, 'me@example.com', now)
    expect(base32Decode(secret)).toHaveLength(20)
    expect(await hasTotp(db, 'me@example.com')).toBe(false)
    expect(await useTotp(db, 'me@example.com', await code(secret), now)).toBe(false)
    expect(await confirmTotp(db, 'me@example.com', '000000', now)).toBe(false)
    expect(await confirmTotp(db, 'me@example.com', await code(secret), now)).toBe(true)
    expect(await hasTotp(db, 'me@example.com')).toBe(true)
  })

  it('a pending secret must be confirmed within 10 minutes', async () => {
    const db = sqliteD1() as never
    const secret = await startTotp(db, 'me@example.com', now)
    const later = now + TOTP_PENDING_MS + 1
    expect(await confirmTotp(db, 'me@example.com', await code(secret, later), later)).toBe(false)
  })

  it('a code is accepted once: the confirming code, and each sign-in code, are used up', async () => {
    const db = sqliteD1() as never
    const secret = await startTotp(db, 'me@example.com', now)
    const c0 = await code(secret)
    await confirmTotp(db, 'me@example.com', c0, now)
    expect(await useTotp(db, 'me@example.com', c0, now)).toBe(false) // spent confirming
    const t1 = now + 30_000
    const c1 = await code(secret, t1)
    expect(await useTotp(db, 'me@example.com', c1, t1)).toBe(true)
    expect(await useTotp(db, 'me@example.com', c1, t1)).toBe(false) // replay
    expect(await useTotp(db, 'me@example.com', c1, t1 + 20_000)).toBe(false) // still within drift: still refused
  })

  it('setting up again keeps the confirmed secret working until the new one is confirmed', async () => {
    const db = sqliteD1() as never
    const first = await startTotp(db, 'me@example.com', now)
    await confirmTotp(db, 'me@example.com', await code(first), now)
    await startTotp(db, 'me@example.com', now + 60_000)
    const t = now + 90_000
    expect(await useTotp(db, 'me@example.com', await code(first, t), t)).toBe(true)
  })
})
