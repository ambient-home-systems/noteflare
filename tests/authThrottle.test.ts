import { describe, expect, it } from 'vitest'
import {
  blockFor,
  clearFailures,
  FIRST_BLOCK_MS,
  FREE_FAILURES,
  MAX_BLOCK_MS,
  recordFailure,
  retryAfterMs,
  THROTTLE_RESET_MS,
  throttleKey,
} from '../worker/authThrottle'
import { sqliteD1 } from './helpers/d1'

const T0 = 1_000_000_000_000
const MIN = 60_000

describe('the back-off', () => {
  it('five free failures, then 1, 2, 4… minutes, at most an hour', () => {
    expect(FREE_FAILURES).toBe(5)
    for (let n = 0; n <= 5; n++) expect(blockFor(n)).toBe(0)
    expect([6, 7, 8, 9, 10, 11, 12].map(blockFor)).toEqual([1, 2, 4, 8, 16, 32, 60].map((m) => m * MIN))
    expect(blockFor(1000)).toBe(MAX_BLOCK_MS)
  })

  it('counts failures in D1 and blocks once the free ones are used', async () => {
    const db = sqliteD1() as never
    const key = await throttleKey('account', 'owner@example.com')
    for (let i = 0; i < FREE_FAILURES; i++) {
      expect(await retryAfterMs(db, key, T0)).toBe(0)
      expect(await recordFailure(db, key, T0)).toBe(0)
    }
    expect(await recordFailure(db, key, T0)).toBe(FIRST_BLOCK_MS)
    expect(await retryAfterMs(db, key, T0)).toBe(FIRST_BLOCK_MS)
    expect(await retryAfterMs(db, key, T0 + FIRST_BLOCK_MS - 1)).toBe(1)
    expect(await retryAfterMs(db, key, T0 + FIRST_BLOCK_MS)).toBe(0)
    // The next failure after the block doubles it.
    expect(await recordFailure(db, key, T0 + FIRST_BLOCK_MS)).toBe(2 * MIN)
    expect(await retryAfterMs(db, key, T0 + FIRST_BLOCK_MS)).toBe(2 * MIN)
  })

  it('a success resets it', async () => {
    const db = sqliteD1() as never
    const key = await throttleKey('account', 'owner@example.com')
    for (let i = 0; i <= FREE_FAILURES; i++) await recordFailure(db, key, T0)
    expect(await retryAfterMs(db, key, T0)).toBeGreaterThan(0)
    await clearFailures(db, key)
    expect(await retryAfterMs(db, key, T0)).toBe(0)
    for (let i = 0; i < FREE_FAILURES; i++) expect(await recordFailure(db, key, T0)).toBe(0)
  })

  it('a count left alone for a day starts over; a blocking one doesn\'t', async () => {
    const db = sqliteD1() as never
    const key = await throttleKey('account', 'owner@example.com')
    for (let i = 0; i < FREE_FAILURES; i++) await recordFailure(db, key, T0)
    expect(await recordFailure(db, key, T0 + THROTTLE_RESET_MS)).toBe(0) // the first of a fresh count
    for (let i = 0; i < 20; i++) await recordFailure(db, key, T0 + THROTTLE_RESET_MS)
    const blockedUntil = T0 + THROTTLE_RESET_MS + MAX_BLOCK_MS
    expect(await retryAfterMs(db, key, T0 + THROTTLE_RESET_MS)).toBe(MAX_BLOCK_MS)
    expect(await recordFailure(db, key, blockedUntil)).toBe(MAX_BLOCK_MS) // still counting: not left alone
  })

  it('a stranger\'s failures against an address never block the owner\'s trusted device', async () => {
    const db = sqliteD1() as never
    const account = await throttleKey('account', 'Owner@Example.com ')
    const device = await throttleKey('device', 'device-row-id')
    for (let i = 0; i < 50; i++) await recordFailure(db, account, T0)
    expect(await retryAfterMs(db, account, T0)).toBe(MAX_BLOCK_MS)
    expect(await retryAfterMs(db, device, T0)).toBe(0)
    expect(await recordFailure(db, device, T0)).toBe(0)
  })

  it('keys are hashes: an address typed by a stranger is not stored', async () => {
    const d = sqliteD1()
    const key = await throttleKey('account', 'Someone@Example.com')
    expect(key).toBe(await throttleKey('account', 'someone@example.com'))
    expect(key).not.toBe(await throttleKey('device', 'someone@example.com'))
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    await recordFailure(d as never, key, T0)
    expect(JSON.stringify(d.sqlite.prepare('SELECT * FROM auth_throttle').all())).not.toContain('someone')
  })
})
