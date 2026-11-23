/**
 * Attachment format v2: a file encrypted in chunks, under a key of its own.
 *
 *   file key (random AES-256) ── wrapped by the DEK ──► `key`     base64(iv || AES-GCM), AAD "filekey:<id>"
 *   header {name, type, size, chunk} ── file key ─────► `header`  base64(AES-GCM), AAD "file:<id>:header"
 *   chunk n (`chunk` bytes of the file; the last one may be shorter) ── file key ──► ciphertext || tag
 *       AAD "file:<id>:<n>:<1 if it is the last chunk, else 0>"
 *
 * The stored object is the chunks' ciphertexts back to back; `key` and `header` are kept beside
 * it. An empty file is one empty chunk. Because every file has its own key, a counter is a safe
 * nonce: chunk n uses 4 zero bytes then n as a 64-bit big-endian number, and the header uses
 * 0x00000001 then 8 zero bytes, which no chunk does. The AAD ties each chunk to its file and its
 * place and marks the last one, so chunks can't be reordered, moved to another file, dropped from
 * the end or followed by more.
 *
 * A file of any size is decrypted one chunk at a time (`decryptFileStream`), so memory use stays
 * flat; the key can later be handed to someone else without touching the stored bytes.
 */
import { FILE_CHUNK_BYTES } from './protocol.js'

const TAG = 16
const IV_BYTES = 12
const KEY_BYTES = 32
const MAX_NAME = 255
const MAX_TYPE = 255
/** Largest chunk a reader accepts, so a damaged header can't make it wait for gigabytes. */
const MAX_CHUNK = 64 * 1024 * 1024

/** What a file says about itself, encrypted beside it. */
export interface FileHeader {
  /** The file's own name, e.g. "holiday.mp4". */
  name?: string
  /** The MIME type the uploader declared. */
  type: string
  /** Size of the file before encryption, in bytes. */
  size: number
  /** Plaintext bytes per chunk. */
  chunk: number
}

export class FileFormatError extends Error {
  constructor(readonly reason: 'header' | 'truncated' | 'too_long' | 'damaged') {
    super(`Encrypted file: ${reason}`)
  }
}

const enc = (s: string) => new TextEncoder().encode(s)

/** How many chunks a file of `size` bytes has: at least one. */
export const chunkCount = (size: number, chunk = FILE_CHUNK_BYTES) => Math.max(1, Math.ceil(size / chunk))

/** Size of the stored object for a file of `size` bytes. */
export const encryptedSize = (size: number, chunk = FILE_CHUNK_BYTES) => size + chunkCount(size, chunk) * TAG

/** Ciphertext length of chunk n of a file of `size` bytes. */
export function chunkCipherLength(n: number, size: number, chunk: number) {
  const count = chunkCount(size, chunk)
  return (n < count - 1 ? chunk : size - chunk * (count - 1)) + TAG
}

function chunkNonce(n: number) {
  const iv = new Uint8Array(IV_BYTES)
  new DataView(iv.buffer).setBigUint64(4, BigInt(n))
  return iv
}
const HEADER_NONCE = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0])
const chunkAad = (id: string, n: number, last: boolean) => enc(`file:${id}:${n}:${last ? 1 : 0}`)

function importFileKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** A new random key for one file: the key to use, and its bytes to wrap. */
export async function createFileKey(): Promise<{ key: CryptoKey; raw: Uint8Array<ArrayBuffer> }> {
  const raw = crypto.getRandomValues(new Uint8Array(KEY_BYTES))
  return { key: await importFileKey(raw), raw }
}

/** The file key, encrypted with the data key for storage beside the file. */
export async function wrapFileKey(dek: CryptoKey, id: string, raw: Uint8Array<ArrayBuffer>): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(`filekey:${id}`) }, dek, raw))
  return b64(concat(iv, ct))
}

/** The file key's bytes, from what `wrapFileKey` made. */
export async function unwrapFileKeyBytes(dek: CryptoKey, id: string, wrapped: string): Promise<Uint8Array<ArrayBuffer>> {
  const data = unb64(wrapped)
  if (data.length !== IV_BYTES + KEY_BYTES + TAG) throw new FileFormatError('header')
  const raw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: data.slice(0, IV_BYTES), additionalData: enc(`filekey:${id}`) },
    dek,
    data.slice(IV_BYTES),
  )
  return new Uint8Array(raw)
}

export async function unwrapFileKey(dek: CryptoKey, id: string, wrapped: string): Promise<CryptoKey> {
  return importFileKey(await unwrapFileKeyBytes(dek, id, wrapped))
}

export async function encryptFileHeader(key: CryptoKey, id: string, header: FileHeader): Promise<string> {
  const clean: FileHeader = {
    ...(header.name !== undefined && { name: header.name.slice(0, MAX_NAME) }),
    type: header.type.slice(0, MAX_TYPE),
    size: header.size,
    chunk: header.chunk,
  }
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: HEADER_NONCE, additionalData: enc(`file:${id}:header`) }, key, enc(JSON.stringify(clean)))
  return b64(new Uint8Array(ct))
}

/** The header, checked: a damaged or hostile one throws `FileFormatError('header')`. */
export async function decryptFileHeader(key: CryptoKey, id: string, header: string): Promise<FileHeader> {
  let raw: unknown
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: HEADER_NONCE, additionalData: enc(`file:${id}:header`) }, key, unb64(header))
    raw = JSON.parse(new TextDecoder().decode(pt))
  } catch {
    throw new FileFormatError('header')
  }
  const h = raw as Record<string, unknown> | null
  const size = h?.size
  const chunk = h?.chunk
  if (
    typeof h?.type !== 'string' ||
    (h.name !== undefined && typeof h.name !== 'string') ||
    !Number.isSafeInteger(size) ||
    (size as number) < 0 ||
    !Number.isSafeInteger(chunk) ||
    (chunk as number) < 1 ||
    (chunk as number) > MAX_CHUNK
  ) {
    throw new FileFormatError('header')
  }
  return {
    ...(typeof h.name === 'string' && { name: h.name.slice(0, MAX_NAME) }),
    type: h.type.slice(0, MAX_TYPE),
    size: size as number,
    chunk: chunk as number,
  }
}

export async function encryptChunk(key: CryptoKey, id: string, n: number, last: boolean, plain: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: chunkNonce(n), additionalData: chunkAad(id, n, last) }, key, plain))
}

export async function decryptChunk(key: CryptoKey, id: string, n: number, last: boolean, cipher: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: chunkNonce(n), additionalData: chunkAad(id, n, last) }, key, cipher))
  } catch {
    throw new FileFormatError('damaged')
  }
}

/** Encrypt a whole file held in memory (small files, tests); large ones go chunk by chunk with `encryptChunk`. */
export async function encryptFile(key: CryptoKey, id: string, bytes: Uint8Array, chunk = FILE_CHUNK_BYTES): Promise<Uint8Array<ArrayBuffer>> {
  const count = chunkCount(bytes.length, chunk)
  const out = new Uint8Array(encryptedSize(bytes.length, chunk))
  let at = 0
  for (let n = 0; n < count; n++) {
    const part = await encryptChunk(key, id, n, n === count - 1, bytes.slice(n * chunk, (n + 1) * chunk))
    out.set(part, at)
    at += part.length
  }
  return out
}

/**
 * Decrypt a file as it arrives, one chunk at a time. Yields the plaintext of each chunk in order.
 * Throws `FileFormatError` when a chunk was changed, moved or swapped (`damaged`), when the data
 * ends early (`truncated`) or goes on past the last chunk (`too_long`).
 */
export async function* decryptFileStream(
  key: CryptoKey,
  id: string,
  header: FileHeader,
  source: Source,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const count = chunkCount(header.size, header.chunk)
  let n = 0
  let want = chunkCipherLength(0, header.size, header.chunk)
  let buf = new Uint8Array(want)
  let have = 0
  for await (const piece of iterate(source)) {
    let at = 0
    while (at < piece.length) {
      if (n >= count) throw new FileFormatError('too_long')
      const take = Math.min(want - have, piece.length - at)
      buf.set(piece.subarray(at, at + take), have)
      have += take
      at += take
      if (have === want) {
        yield await decryptChunk(key, id, n, n === count - 1, buf)
        n++
        if (n < count) {
          want = chunkCipherLength(n, header.size, header.chunk)
          buf = new Uint8Array(want)
          have = 0
        }
      }
    }
  }
  if (n < count) throw new FileFormatError('truncated')
}

/** Decrypt a whole file held in memory. */
export async function decryptFile(key: CryptoKey, id: string, header: FileHeader, data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  if (data.length !== encryptedSize(header.size, header.chunk)) throw new FileFormatError(data.length < encryptedSize(header.size, header.chunk) ? 'truncated' : 'too_long')
  const out = new Uint8Array(header.size)
  let at = 0
  for await (const part of decryptFileStream(key, id, header, [data])) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** Where encrypted bytes come from: a response body, pieces in an array, or any async source. */
type Source = Iterable<Uint8Array> | AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>

async function* iterate(source: Source): AsyncGenerator<Uint8Array> {
  if (Symbol.asyncIterator in source || Symbol.iterator in source) {
    yield* source as AsyncIterable<Uint8Array>
    return
  }
  const reader = (source as ReadableStream<Uint8Array>).getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      yield value
    }
  } finally {
    reader.releaseLock()
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

function b64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function unb64(text: string): Uint8Array<ArrayBuffer> {
  let s: string
  try {
    s = atob(text)
  } catch {
    throw new FileFormatError('header')
  }
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
