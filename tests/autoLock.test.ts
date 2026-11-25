import { describe, expect, it } from 'vitest'
import { AUTO_LOCK_KEY, autoLockMs, DEFAULT_AUTO_LOCK, readAutoLock, saveAutoLock } from '../src/lib/autoLock'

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
    for (const m of [1, 5, 15, 30, 60]) {
      const store = memory()
      expect(saveAutoLock(m, store)).toBe(m)
      expect(store.data.get(AUTO_LOCK_KEY)).toBe(String(m))
      expect(readAutoLock(store)).toBe(m)
    }
  })

  it('ignores anything that is not one of the choices', () => {
    const store = memory({ [AUTO_LOCK_KEY]: '30' })
    expect(saveAutoLock(0, store)).toBe(30)
    expect(saveAutoLock(7, store)).toBe(30)
    expect(saveAutoLock(Number.NaN, store)).toBe(30)
    expect(store.data.get(AUTO_LOCK_KEY)).toBe('30')
    for (const bad of ['0', '7', '', 'never', '-5', '1e9']) expect(readAutoLock(memory({ [AUTO_LOCK_KEY]: bad }))).toBe(15)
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
