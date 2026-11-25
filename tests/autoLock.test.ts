import { afterEach, describe, expect, it, vi } from 'vitest'
import { watchIdle } from '../src/lib/idleLock'
import { AUTO_LOCK_KEY, autoLockMs, DEFAULT_AUTO_LOCK, PROTECTED_LOCK_KEY, readAutoLock, readProtectedLock, saveAutoLock, saveProtectedLock } from '../src/lib/autoLock'

const memory = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial))
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data }
}

describe('auto-lock setting', () => {
  it('is 15 minutes until something else is chosen', () => {
    expect(DEFAULT_AUTO_LOCK).toBe(15)
    expect(readAutoLock(memory())).toBe(15)
    expect(readAutoLock(null)).toBe(15)
  })

  it('keeps each of the choices on the device', () => {
    for (const m of [1, 5, 15, 30, 60, 240]) {
      const store = memory()
      expect(saveAutoLock(m, store)).toBe(m)
      expect(store.data.get(AUTO_LOCK_KEY)).toBe(String(m))
      expect(readAutoLock(store)).toBe(m)
    }
  })

  it('ignores anything that is not one of the choices', () => {
    const store = memory({ [AUTO_LOCK_KEY]: '30' })
    expect(saveAutoLock(-1, store)).toBe(30)
    expect(saveAutoLock(7, store)).toBe(30)
    expect(saveAutoLock(Number.NaN, store)).toBe(30)
    expect(store.data.get(AUTO_LOCK_KEY)).toBe('30')
    for (const bad of ['7', '', 'never', '-5', '1e9']) expect(readAutoLock(memory({ [AUTO_LOCK_KEY]: bad }))).toBe(15)
  })

  it('falls back to the default when storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(readAutoLock(broken)).toBe(15)
    expect(saveAutoLock(5, broken)).toBe(5)
  })

  it('converts minutes to the milliseconds watchIdle takes', () => {
    expect(autoLockMs(1)).toBe(60_000)
    expect(autoLockMs(60)).toBe(3_600_000)
  })
})

describe('the chosen time drives the idle lock', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  it('locks after 4 hours when that is chosen, and not before', () => {
    vi.useFakeTimers()
    let clock = 0
    vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval }))
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
    const store = memory()
    const minutes = saveAutoLock(240, store)
    expect(autoLockMs(minutes)).toBe(4 * 60 * 60_000)
    const onIdle = vi.fn()
    watchIdle(autoLockMs(readAutoLock(store)), onIdle, () => clock)
    const tick = (ms: number) => ((clock += ms), vi.advanceTimersByTime(ms))
    tick(60 * 60_000) // the old longest choice: still open
    tick(2 * 60 * 60_000)
    expect(onIdle).not.toHaveBeenCalled()
    tick(61 * 60_000)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })
})

describe('LOCK-01: "only when I close the app" and Protected\'s own lock', () => {
  it('keeps 0 as "only when I close the app"', () => {
    const store = memory()
    expect(saveAutoLock(0, store)).toBe(0)
    expect(readAutoLock(store)).toBe(0)
  })
  it('keeps Protected at 1, 5 or 15 minutes, 5 by default', () => {
    const store = memory()
    expect(readProtectedLock(store)).toBe(5)
    expect(saveProtectedLock(15, store)).toBe(15)
    expect(readProtectedLock(store)).toBe(15)
    expect(saveProtectedLock(240, store)).toBe(15)
    expect(readProtectedLock(memory({ [PROTECTED_LOCK_KEY]: '60' }))).toBe(5)
  })
})
