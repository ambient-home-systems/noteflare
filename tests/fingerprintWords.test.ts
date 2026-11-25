import { describe, expect, it } from 'vitest'
import { createIdentity, fingerprint } from '../packages/client/src/keys'
import { FINGERPRINT_WORDS, fingerprintBlocks, fingerprintWords } from '../src/lib/fingerprintWords'
import { isVerified, setVerified } from '../src/lib/verified'
import { JOINED_RECENTLY_MS, joinedNotices, markSpacesSeen, seenSpaces } from '../src/lib/spaceNotices'

const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}
const dek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

describe('fingerprint words', () => {
  it('has 256 distinct short words, so each byte names exactly one', () => {
    expect(FINGERPRINT_WORDS).toHaveLength(256)
    expect(new Set(FINGERPRINT_WORDS).size).toBe(256)
    for (const w of FINGERPRINT_WORDS) expect(w).toMatch(/^[a-z]{3,8}$/)
  })

  it('gives the same four words for the same fingerprint, however it is spaced or cased', async () => {
    const fp = 'ABCD EFGH JKMN PQRS TVWX YZ01 2345 6789'
    const words = await fingerprintWords(fp)
    expect(words).toHaveLength(4)
    for (const w of words) expect(FINGERPRINT_WORDS).toContain(w)
    expect(await fingerprintWords(fp.replace(/ /g, '').toLowerCase())).toEqual(words)
    // Fixed by the list and SHA-256: this must never change, or people comparing would disagree.
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fp.replace(/ /g, ''))))
    expect(words).toEqual([...hash.slice(0, 4)].map((b) => FINGERPRINT_WORDS[b]))
  })

  it('differs for different keys', async () => {
    const a = await fingerprint((await createIdentity(await dek())).publicKey)
    const b = await fingerprint((await createIdentity(await dek())).publicKey)
    expect(a).not.toBe(b)
    expect(await fingerprintWords(a)).not.toEqual(await fingerprintWords(b))
    expect(await fingerprintWords('AAAA AAAA')).not.toEqual(await fingerprintWords('AAAA AAAB'))
  })

  it('shows a fingerprint in blocks of four', () => {
    expect(fingerprintBlocks('abcd efgh ij')).toEqual(['ABCD', 'EFGH', 'IJ'])
    expect(fingerprintBlocks('ABCDEFGH')).toEqual(['ABCD', 'EFGH'])
  })
})

describe('verified keys (this device only)', () => {
  it('remembers a member as verified for the fingerprint compared, per account', () => {
    const store = memory()
    expect(isVerified('me@example.com', 'sam@example.com', 'AAAA BBBB', store)).toBe(false)
    setVerified('me@example.com', 'Sam@example.com', 'aaaa bbbb', true, store)
    expect(isVerified('me@example.com', 'sam@example.com', 'AAAA BBBB', store)).toBe(true)
    expect(isVerified('other@example.com', 'sam@example.com', 'AAAA BBBB', store)).toBe(false)
    setVerified('me@example.com', 'sam@example.com', 'AAAA BBBB', false, store)
    expect(isVerified('me@example.com', 'sam@example.com', 'AAAA BBBB', store)).toBe(false)
  })

  it('reads as not verified once their key changes', () => {
    const store = memory()
    setVerified('me@example.com', 'sam@example.com', 'AAAA BBBB', true, store)
    expect(isVerified('me@example.com', 'sam@example.com', 'CCCC DDDD', store)).toBe(false)
    setVerified('me@example.com', 'sam@example.com', 'CCCC DDDD', true, store)
    // The old fingerprint is forgotten.
    expect(isVerified('me@example.com', 'sam@example.com', 'AAAA BBBB', store)).toBe(false)
  })
})

describe('joined notices', () => {
  const now = 1_800_000_000_000
  const space = (id: string, owner: string, addedBy: string, addedAt: number) => ({
    id,
    owner,
    members: [
      { email: owner, role: 'owner' as const, addedBy: owner, addedAt: 0 },
      { email: 'me@example.com', role: 'editor' as const, addedBy, addedAt },
    ],
  })

  it('announces notebooks someone else added you to, once', () => {
    const store = memory()
    const spaces = [space('a', 'mum@example.com', 'mum@example.com', now - 1000), space('b', 'dad@example.com', 'dad@example.com', now - 1000)]
    markSpacesSeen('me@example.com', ['b'], store)
    expect(joinedNotices(spaces, 'me@example.com', seenSpaces('me@example.com', store), now)).toEqual([{ id: 'a', by: 'mum@example.com' }])
    markSpacesSeen('me@example.com', ['a'], store)
    expect(joinedNotices(spaces, 'me@example.com', seenSpaces('me@example.com', store), now)).toEqual([])
  })

  it('never announces your own notebooks', () => {
    const mine = { id: 'c', owner: 'me@example.com', members: [{ email: 'me@example.com', role: 'owner' as const, addedBy: 'me@example.com', addedAt: now }] }
    expect(joinedNotices([mine], 'me@example.com', new Set(), now)).toEqual([])
  })

  it('on a device that never noted any, only recent ones', () => {
    const spaces = [space('old', 'mum@example.com', 'mum@example.com', now - JOINED_RECENTLY_MS - 1), space('new', 'mum@example.com', 'mum@example.com', now - 60_000)]
    expect(seenSpaces('me@example.com', memory())).toBeNull()
    expect(joinedNotices(spaces, 'me@example.com', null, now).map((n) => n.id)).toEqual(['new'])
  })
})
