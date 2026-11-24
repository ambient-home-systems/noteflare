import { describe, expect, it } from 'vitest'
import {
  createIdentity,
  createSpaceKey,
  decryptSpaceItem,
  decryptSpaceMeta,
  encryptSpaceItem,
  encryptSpaceMeta,
  fingerprint,
  importPublicKey,
  openIdentity,
  openPreviousKey,
  sealPreviousKey,
  unwrapSpaceKey,
  wrapSpaceKey,
} from '../packages/client/src/keys'
import { fromB64, toB64 } from '../packages/client/src/crypto'

const dek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
const SPACE = '7d4e2f10-3c5b-4a6d-8e9f-0a1b2c3d4e5f'
const OTHER = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const ITEM = '11111111-2222-4333-8444-555555555555'

describe('identity keys', () => {
  it('wraps the private key under the data key and opens it again', async () => {
    const d = await dek()
    const me = await createIdentity(d)
    expect(fromB64(me.publicKey)).toHaveLength(65)
    const again = await openIdentity(d, me.wrappedPrivate)
    expect(again.type).toBe('private')
    expect(again.extractable).toBe(false)
    await expect(openIdentity(await dek(), me.wrappedPrivate)).rejects.toThrow()
  })

  it('gives each key a fingerprint to read aloud', async () => {
    const a = await createIdentity(await dek())
    const b = await createIdentity(await dek())
    const fa = await fingerprint(a.publicKey)
    expect(fa).toMatch(/^([A-HJ-NP-Z2-9]{4} ){7}[A-HJ-NP-Z2-9]{4}$/)
    expect(await fingerprint(a.publicKey)).toBe(fa)
    expect(await fingerprint(b.publicKey)).not.toBe(fa)
  })

  it('refuses something that is not a P-256 public key', async () => {
    await expect(importPublicKey(toB64(new Uint8Array(33)))).rejects.toThrow()
    await expect(importPublicKey(toB64(new Uint8Array(65)))).rejects.toThrow()
  })
})

describe('space keys', () => {
  it('reach a member through their public key, and only them, for that space and version', async () => {
    const alice = await createIdentity(await dek())
    const bob = await createIdentity(await dek())
    const space = await createSpaceKey()
    const forBob = await wrapSpaceKey(space.raw, SPACE, 1, 'Bob@Example.com', bob.publicKey)
    const opened = await unwrapSpaceKey(forBob, SPACE, 1, 'bob@example.com', bob.privateKey)
    expect(opened.raw).toEqual(space.raw)

    // Not Alice, not another space or version, not under another email.
    await expect(unwrapSpaceKey(forBob, SPACE, 1, 'bob@example.com', alice.privateKey)).rejects.toThrow()
    await expect(unwrapSpaceKey(forBob, OTHER, 1, 'bob@example.com', bob.privateKey)).rejects.toThrow()
    await expect(unwrapSpaceKey(forBob, SPACE, 2, 'bob@example.com', bob.privateKey)).rejects.toThrow()
    await expect(unwrapSpaceKey(forBob, SPACE, 1, 'alice@example.com', bob.privateKey)).rejects.toThrow()
    const bytes = fromB64(forBob)
    bytes[bytes.length - 1] ^= 1
    await expect(unwrapSpaceKey(toB64(bytes), SPACE, 1, 'bob@example.com', bob.privateKey)).rejects.toThrow()
    // Each wrap uses a fresh ephemeral key.
    expect(await wrapSpaceKey(space.raw, SPACE, 1, 'bob@example.com', bob.publicKey)).not.toBe(forBob)
  })

  it('encrypts shared notes and the notebook’s details under the space key, bound to the space and item', async () => {
    const { key } = await createSpaceKey()
    const sealed = await encryptSpaceItem(key, SPACE, ITEM, { title: 'Trip', body: 'Tickets', color: 'sky', labels: ['travel'] })
    const note = await decryptSpaceItem(key, SPACE, ITEM, sealed.ciphertext, sealed.iv)
    expect(note).toMatchObject({ title: 'Trip', body: 'Tickets', color: 'sky', labels: ['travel'], format: 'text' })
    expect(note.extra).toBeUndefined()
    await expect(decryptSpaceItem(key, OTHER, ITEM, sealed.ciphertext, sealed.iv)).rejects.toThrow()
    await expect(decryptSpaceItem(key, SPACE, OTHER, sealed.ciphertext, sealed.iv)).rejects.toThrow()
    await expect(decryptSpaceItem((await createSpaceKey()).key, SPACE, ITEM, sealed.ciphertext, sealed.iv)).rejects.toThrow()

    const meta = await encryptSpaceMeta(key, SPACE, { name: 'Family', color: 'sage', icon: 'house' })
    expect(await decryptSpaceMeta(key, SPACE, meta)).toEqual({ name: 'Family', color: 'sage', icon: 'house' })
    await expect(decryptSpaceMeta(key, OTHER, meta)).rejects.toThrow()
  })
})

describe('the key chain', () => {
  it('lets the current key open the one before it, for that space and version only', async () => {
    const v1 = await createSpaceKey()
    const v2 = await createSpaceKey()
    const sealed = await sealPreviousKey(v2.key, SPACE, 1, v1.raw)
    expect((await openPreviousKey(v2.key, SPACE, 1, sealed)).raw).toEqual(v1.raw)
    await expect(openPreviousKey(v1.key, SPACE, 1, sealed)).rejects.toThrow()
    await expect(openPreviousKey(v2.key, SPACE, 2, sealed)).rejects.toThrow()
    await expect(openPreviousKey(v2.key, OTHER, 1, sealed)).rejects.toThrow()
  })
})
