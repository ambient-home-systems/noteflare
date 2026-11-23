import { describe, expect, it } from 'vitest'
import { ApiError } from '../src/lib/api'
import { createIdentity, fingerprint } from '../src/lib/crypto'
import { loadIdentity } from '../src/lib/identity'
import type { MyKey } from '../shared/types'

const dek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

/** A server that keeps one key per account, like PUT /keys/me. */
function server() {
  let stored: MyKey | null = null
  let puts = 0
  return {
    get stored() {
      return stored
    },
    get puts() {
      return puts
    },
    preset: (k: MyKey) => void (stored = k),
    deps: {
      getMyKey: async () => stored ?? Promise.reject(new ApiError(404, { error: 'not_found' })),
      putMyKey: async (k: MyKey) => {
        puts++
        if (stored && stored.publicKey !== k.publicKey) throw new ApiError(409, { error: 'key_exists' })
        stored = k
        return k
      },
    },
  }
}

describe('your identity key', () => {
  it('is made and published on the first unlock, and opened on later ones', async () => {
    const d = await dek()
    const s = server()
    const first = await loadIdentity(d, s.deps)
    expect(first.status).toBe('ready')
    expect(s.puts).toBe(1)
    const again = await loadIdentity(d, s.deps)
    expect(again).toMatchObject({ status: 'ready', publicKey: s.stored!.publicKey, fingerprint: await fingerprint(s.stored!.publicKey) })
    expect(s.puts).toBe(1)
  })

  it('uses the key another device published first', async () => {
    const d = await dek()
    const s = server()
    const theirs = await createIdentity(d)
    let calls = 0
    const deps = {
      // The first look finds nothing; by the time we publish, the other device has.
      getMyKey: async () => (calls++ === 0 ? Promise.reject(new ApiError(404, null)) : s.deps.getMyKey()),
      putMyKey: s.deps.putMyKey,
    }
    s.preset({ publicKey: theirs.publicKey, wrappedPrivate: theirs.wrappedPrivate })
    expect(await loadIdentity(d, deps)).toMatchObject({ status: 'ready', publicKey: theirs.publicKey })
  })

  it('waits when offline, and reports a refusal', async () => {
    const d = await dek()
    expect(await loadIdentity(d, { getMyKey: () => Promise.reject(new TypeError('Failed to fetch')), putMyKey: async (k) => k })).toEqual({ status: 'unavailable', reason: 'offline' })
    expect(await loadIdentity(d, { getMyKey: () => Promise.reject(new ApiError(500, null)), putMyKey: async (k) => k })).toEqual({ status: 'unavailable', reason: 'failed' })
    const s = server()
    s.preset((await createIdentity(await dek())) as MyKey) // wrapped under another data key
    expect(await loadIdentity(d, s.deps)).toEqual({ status: 'unavailable', reason: 'failed' })
  })
})
