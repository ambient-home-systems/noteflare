import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetAllKeptKeys, forgetKeptKey, keepForReload, markTabLeft, readStayUnlocked, reloadWindowMs, saveStayUnlocked, takeKeptKey } from '../src/lib/reloadKey'

const storage = () => {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    data,
  }
}
let tab = storage()
const key = (extractable = false) => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt'])
const sameKey = async (a: CryptoKey, b: CryptoKey) => {
  const iv = new Uint8Array(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, a, new Uint8Array([1, 2, 3]))
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, b, ct))
}
const MIN = 60_000

beforeEach(async () => {
  tab = storage()
  vi.stubGlobal('sessionStorage', tab)
  await forgetAllKeptKeys()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('stay unlocked when reloading', () => {
  it('is off until chosen, per device', () => {
    const local = storage()
    expect(readStayUnlocked(local)).toBe(false)
    saveStayUnlocked(true, local)
    expect(readStayUnlocked(local)).toBe(true)
    saveStayUnlocked(false, local)
    expect(readStayUnlocked(local)).toBe(false)
    expect(readStayUnlocked(null)).toBe(false)
  })

  it('a reload of the same tab gets the same, still non-extractable key, once', async () => {
    const dek = await key()
    await keepForReload(dek)
    // The tab's storage holds an id and a time, never the key.
    expect([...tab.data.values()].join()).toMatch(/^\{"id":"[0-9a-f]{32}","at":\d+\}$/)
    markTabLeft()
    const back = await takeKeptKey(15 * MIN)
    expect(back).not.toBeNull()
    expect(back!.extractable).toBe(false)
    expect(await sameKey(dek, back!)).toEqual(new Uint8Array([1, 2, 3]))
    expect(await takeKeptKey(15 * MIN)).toBeNull()
  })

  it('a new tab (no id in its sessionStorage) gets nothing', async () => {
    await keepForReload(await key())
    vi.stubGlobal('sessionStorage', storage())
    expect(await takeKeptKey(15 * MIN)).toBeNull()
  })

  it('not after the auto-lock time, counted from when the tab was last open', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await keepForReload(await key())
    markTabLeft()
    vi.setSystemTime(Date.now() + 15 * MIN + 1)
    expect(await takeKeptKey(15 * MIN)).toBeNull()
  })

  it('locking forgets it, even right after keeping', async () => {
    const pending = keepForReload(await key())
    const forgot = forgetKeptKey()
    await Promise.all([pending, forgot])
    expect(await takeKeptKey(15 * MIN)).toBeNull()
  })

  it('refuses an extractable key', async () => {
    await expect(keepForReload(await key(true))).rejects.toThrow()
  })

  it('the window is the auto-lock time, or 15 minutes with auto-lock off', () => {
    expect(reloadWindowMs(5)).toBe(5 * MIN)
    expect(reloadWindowMs(0)).toBe(15 * MIN)
  })
})
