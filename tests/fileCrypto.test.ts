import { describe, expect, it } from 'vitest'
import {
  chunkCount,
  createFileKey,
  decryptChunk,
  decryptFile,
  decryptFileHeader,
  decryptFileStream,
  encryptChunk,
  encryptedSize,
  encryptFile,
  encryptFileHeader,
  FileFormatError,
  unwrapFileKey,
  wrapFileKey,
  type FileHeader,
} from '../packages/client/src/fileCrypto'

const dek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
const ID = '6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a'
const OTHER = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const CHUNK = 16 // tiny chunks, so a few bytes make several of them
const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff)
const header = (size: number): FileHeader => ({ name: 'clip.mp4', type: 'video/mp4', size, chunk: CHUNK })

async function collect(gen: AsyncIterable<Uint8Array>) {
  const parts: Uint8Array[] = []
  for await (const p of gen) parts.push(p)
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) (out.set(p, at), (at += p.length))
  return out
}
const split = (data: Uint8Array, size: number) => Array.from({ length: Math.ceil(data.length / size) }, (_, i) => data.slice(i * size, (i + 1) * size))

describe('file format v2', () => {
  it('sizes: one chunk at least, a tag per chunk', () => {
    expect(chunkCount(0, CHUNK)).toBe(1)
    expect(chunkCount(16, CHUNK)).toBe(1)
    expect(chunkCount(17, CHUNK)).toBe(2)
    expect(encryptedSize(0, CHUNK)).toBe(16)
    expect(encryptedSize(40, CHUNK)).toBe(40 + 3 * 16)
  })

  it('round-trips files of every shape, whole and streamed in odd pieces', async () => {
    const { key } = await createFileKey()
    for (const size of [0, 1, 15, 16, 17, 32, 33, 100]) {
      const plain = bytes(size)
      const data = await encryptFile(key, ID, plain, CHUNK)
      expect(data.length).toBe(encryptedSize(size, CHUNK))
      expect(await decryptFile(key, ID, header(size), data)).toEqual(plain)
      expect(await collect(decryptFileStream(key, ID, header(size), split(data, 7)))).toEqual(plain)
      expect(await collect(decryptFileStream(key, ID, header(size), new Blob([data]).stream()))).toEqual(plain)
    }
  })

  it('wraps the file key with the data key, tied to the file id', async () => {
    const d = await dek()
    const { key, raw } = await createFileKey()
    const wrapped = await wrapFileKey(d, ID, raw)
    const data = await encryptFile(key, ID, bytes(40), CHUNK)
    const again = await unwrapFileKey(d, ID, wrapped)
    expect(await decryptFile(again, ID, header(40), data)).toEqual(bytes(40))
    await expect(unwrapFileKey(d, OTHER, wrapped)).rejects.toThrow()
    await expect(unwrapFileKey(await dek(), ID, wrapped)).rejects.toThrow()
  })

  it('keeps the name, type and sizes in the encrypted header, and refuses a damaged one', async () => {
    const { key } = await createFileKey()
    const h = await encryptFileHeader(key, ID, { name: 'x'.repeat(300), type: 'image/gif', size: 5, chunk: CHUNK })
    expect(await decryptFileHeader(key, ID, h)).toEqual({ name: 'x'.repeat(255), type: 'image/gif', size: 5, chunk: CHUNK })
    await expect(decryptFileHeader(key, OTHER, h)).rejects.toThrow(FileFormatError)
    const raw = Uint8Array.from(atob(h), (c) => c.charCodeAt(0))
    raw[3] ^= 1
    await expect(decryptFileHeader(key, ID, btoa(String.fromCharCode(...raw)))).rejects.toThrow(FileFormatError)
    await expect(decryptFileHeader(key, ID, '%%%')).rejects.toThrow(FileFormatError)
  })

  it('refuses a header with impossible sizes even when it decrypts', async () => {
    const { key } = await createFileKey()
    for (const bad of [{ type: 'a', size: -1, chunk: 16 }, { type: 'a', size: 1, chunk: 0 }, { type: 'a', size: 1, chunk: 1e9 }, { size: 1, chunk: 16 }]) {
      const h = await encryptFileHeader(key, ID, bad as FileHeader).catch(() => null)
      if (h) await expect(decryptFileHeader(key, ID, h)).rejects.toThrow(FileFormatError)
    }
  })

  it('catches a changed byte, swapped chunks, a chunk from another file, a cut and extra bytes', async () => {
    const { key } = await createFileKey()
    const size = 40 // chunks of 16, 16, 8
    const data = await encryptFile(key, ID, bytes(size), CHUNK)
    const reason = async (d: Uint8Array, h = header(size)) => {
      try {
        await collect(decryptFileStream(key, ID, h, [d]))
        return 'ok'
      } catch (e) {
        return (e as FileFormatError).reason
      }
    }
    const flipped = data.slice()
    flipped[20] ^= 1
    expect(await reason(flipped)).toBe('damaged')

    const swapped = new Uint8Array(data.length)
    swapped.set(data.subarray(32, 64), 0)
    swapped.set(data.subarray(0, 32), 32)
    swapped.set(data.subarray(64), 64)
    expect(await reason(swapped)).toBe('damaged')

    const other = await encryptFile(key, OTHER, bytes(size), CHUNK)
    const mixed = data.slice()
    mixed.set(other.subarray(0, 32), 0)
    expect(await reason(mixed)).toBe('damaged')

    expect(await reason(data.slice(0, 64))).toBe('truncated')
    // Cut at a chunk boundary and told the file is shorter: the new last chunk wasn't encrypted as the last.
    expect(await reason(data.slice(0, 64), header(32))).toBe('damaged')
    expect(await reason(new Uint8Array([...data, 0]))).toBe('too_long')
    await expect(decryptFile(key, ID, header(size), data.slice(0, 50))).rejects.toMatchObject({ reason: 'truncated' })
  })

  it('never reuses a nonce between the header and chunk 0', async () => {
    const { key } = await createFileKey()
    const h = await encryptFileHeader(key, ID, header(3))
    const c0 = await encryptChunk(key, ID, 0, true, new Uint8Array([1, 2, 3]))
    // Same key, same plaintext length: different nonces give unrelated tags.
    expect(Uint8Array.from(atob(h), (c) => c.charCodeAt(0)).slice(-16)).not.toEqual(c0.slice(-16))
    expect(await decryptChunk(key, ID, 0, true, c0)).toEqual(new Uint8Array([1, 2, 3]))
    await expect(decryptChunk(key, ID, 0, false, c0)).rejects.toMatchObject({ reason: 'damaged' })
  })
})
