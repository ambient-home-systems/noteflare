/**
 * Attachments in format v2 (packages/client/src/fileCrypto.ts), up to MAX_UPLOAD_MB.
 *
 * Uploading reads the file 4 MiB at a time, encrypts each chunk and sends the ciphertext in parts
 * of about 8 MB, so memory use stays at about one part however large the file is. A part that
 * fails on the network is sent again (three tries); one that can't be sent cancels the upload
 * and removes what reached the server.
 *
 * Reading: images and short videos are decrypted in memory to show them, and kept on the device
 * as ciphertext when they're small (`MAX_CACHED_FILE_BYTES`). Saving a file decrypts it as it
 * downloads, straight to disk where the browser can (`showSaveFilePicker`), else into a Blob that
 * the browser may keep on disk.
 */
import { FILE_CHUNK_BYTES, type FilePart } from '../../shared/types'
import { api, ApiError } from './api'
import { blobCache, type BlobCache, type BlobKind } from './blobCache'
import {
  chunkCount,
  createFileKey,
  decryptFile,
  decryptFileHeader,
  decryptFileStream,
  encryptChunk,
  encryptedSize,
  encryptFileHeader,
  FileFormatError,
  unwrapFileKey,
  wrapFileKey,
  type FileHeader,
} from './crypto'
import { downloadFile } from './exportNotes'
import { withAnyKey, type SpaceTarget } from './keyring'
import { serviceWorkerSink, type FileSink } from './swDownload'

/** Without a save picker, files from this size are streamed to disk through the service worker rather than built in memory. */
export const STREAM_SAVE_BYTES = 32 * 1024 * 1024
/** Files up to this size (encrypted) are kept on the device once shown or uploaded; larger ones never are. */
export const MAX_CACHED_FILE_BYTES = 20 * 1024 * 1024
const RETRY_DELAYS = [1000, 3000, 8000]

const aborted = () => new DOMException('Aborted', 'AbortError')
const retryable = (err: unknown) =>
  err instanceof TypeError || (err instanceof ApiError && ((err.status >= 500 && err.status !== 507) || err.status === 429 || err.status === 408))

export interface FileUploadDeps {
  createFile: typeof api.createFile
  putFilePart: typeof api.putFilePart
  completeFile: typeof api.completeFile
  deleteFile: (id: string) => Promise<void>
  cache: Pick<BlobCache, 'put'>
  /** Wait before sending a failed part again; tests make it instant. */
  sleep: (ms: number) => Promise<void>
}

const uploadDefaults = (): FileUploadDeps => ({
  createFile: api.createFile,
  putFilePart: api.putFilePart,
  completeFile: api.completeFile,
  deleteFile: api.deleteFile,
  cache: blobCache,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
})

export interface UploadedFile {
  id: string
  header: FileHeader
}

/**
 * Holds an upload between parts while it's paused. The part being sent finishes first; nothing
 * is lost, since the server keeps the parts it has.
 */
export class UploadGate {
  #paused = false
  #waiting: (() => void)[] = []
  get paused() {
    return this.#paused
  }
  pause() {
    this.#paused = true
  }
  resume() {
    this.#paused = false
    for (const go of this.#waiting.splice(0)) go()
  }
  /** Resolves once not paused; rejects with an AbortError if `signal` aborts first. */
  wait(signal?: AbortSignal): Promise<void> {
    if (!this.#paused) return Promise.resolve()
    if (signal?.aborted) return Promise.reject(aborted())
    return new Promise((resolve, reject) => {
      const stop = () => reject(aborted())
      this.#waiting.push(() => {
        signal?.removeEventListener('abort', stop)
        resolve()
      })
      signal?.addEventListener('abort', stop, { once: true })
    })
  }
}

/**
 * Where an upload has got to, to finish it after a reload with the same file. Nothing in it is
 * readable without the key: the name and type are inside the encrypted header.
 */
export interface UploadProgress {
  id: string
  /** The file key, wrapped by the data key (or the shared notebook's key). */
  wrapped: string
  /** The encrypted header: name, type and size. */
  header: string
  /** Ciphertext bytes in all, and per part. */
  size: number
  partSize: number
  /** The parts the server has, in order from 1. */
  parts: FilePart[]
}

/** The picked file isn't the one the unfinished upload was for. */
export class ResumeMismatchError extends Error {
  constructor() {
    super('Not the same file')
  }
}

/** The name, type and size of an unfinished upload, from its encrypted header. */
export async function unfinishedHeader(key: CryptoKey, u: Pick<UploadProgress, 'id' | 'wrapped' | 'header'>): Promise<FileHeader> {
  return decryptFileHeader(await unwrapFileKey(key, u.id, u.wrapped), u.id, u.header)
}

/**
 * Encrypt and upload a file in parts. `onProgress` gets 0…1 as bytes reach the server. Aborting
 * `signal` stops it and throws an AbortError; any failure removes what was stored. `gate` can
 * pause it between parts. `onSaved` hears where it has got to after each part, so it can be
 * finished after a reload: pass that back as `resume` with the same file to send only the rest.
 */
export async function uploadFile(
  dek: CryptoKey,
  file: Blob,
  opts: {
    name?: string
    type?: string
    onProgress?: (fraction: number) => void
    signal?: AbortSignal
    space?: SpaceTarget
    gate?: UploadGate
    resume?: UploadProgress
    onSaved?: (progress: UploadProgress) => void
  } = {},
  deps: Partial<FileUploadDeps> = {},
): Promise<UploadedFile> {
  const d = { ...uploadDefaults(), ...deps }
  // In a shared notebook: stored as the notebook's, its key wrapped by the notebook's key.
  const space = opts.space?.id
  const wrapKey = opts.space?.key ?? dek
  let id: string, key: CryptoKey, header: FileHeader, wrapped: string, sealed: string, total: number, partSize: number
  const parts: FilePart[] = []
  if (opts.resume) {
    // The same key and chunk numbers give the same ciphertext, so the parts still to send fit the ones sent.
    const r = opts.resume
    ;({ id, wrapped, header: sealed, size: total, partSize } = r)
    key = await unwrapFileKey(wrapKey, id, wrapped)
    header = await decryptFileHeader(key, id, sealed)
    if (header.size !== file.size || (header.name !== undefined && file instanceof File && header.name !== file.name)) throw new ResumeMismatchError()
    parts.push(...r.parts)
  } else {
    id = crypto.randomUUID()
    const made = await createFileKey()
    key = made.key
    header = {
      name: opts.name ?? (file instanceof File ? file.name : undefined),
      type: opts.type ?? (file.type || 'application/octet-stream'),
      size: file.size,
      chunk: FILE_CHUNK_BYTES,
    }
    wrapped = await wrapFileKey(wrapKey, id, made.raw)
    sealed = await encryptFileHeader(key, id, header)
    total = encryptedSize(file.size, header.chunk)
    if (opts.signal?.aborted) throw aborted()
    ;({ partSize } = await d.createFile({ id, size: total, key: wrapped, header: sealed }, space))
  }
  const saved = () => opts.onSaved?.({ id, wrapped, header: sealed, size: total, partSize, parts: [...parts] })
  saved()
  // A small file is kept on the device as it is sent, so it shows offline without a download (not when resumed: the first parts are gone).
  const kept: Uint8Array[] | null = total <= MAX_CACHED_FILE_BYTES && !opts.resume ? [] : null
  try {
    const cipherChunk = encryptedSize(header.chunk, header.chunk) // one whole chunk, encrypted
    // Parts are whole groups of chunks, so a resumed upload starts at a chunk.
    const skipChunks = parts.length * (partSize / cipherChunk)
    if (!Number.isInteger(skipChunks)) throw new ResumeMismatchError()
    let sent = parts.length * partSize
    opts.onProgress?.(sent / total)
    const send = async (n: number, bytes: Uint8Array<ArrayBuffer>) => {
      await opts.gate?.wait(opts.signal)
      for (let attempt = 0; ; attempt++) {
        if (opts.signal?.aborted) throw aborted()
        try {
          const part = await d.putFilePart(id, n, bytes, {
            space,
            signal: opts.signal,
            onProgress: (f) => opts.onProgress?.((sent + f * bytes.length) / total),
          })
          parts.push({ n, etag: part.etag })
          sent += bytes.length
          opts.onProgress?.(sent / total)
          kept?.push(bytes)
          saved()
          return
        } catch (err) {
          if (opts.signal?.aborted || !retryable(err) || attempt >= RETRY_DELAYS.length) throw err
          await d.sleep(RETRY_DELAYS[attempt])
        }
      }
    }

    const count = chunkCount(file.size, header.chunk)
    let n = parts.length + 1
    let part = new Uint8Array(Math.min(partSize, total - sent))
    let filled = 0
    for (let k = skipChunks; k < count; k++) {
      if (opts.signal?.aborted) throw aborted()
      const plain = new Uint8Array(await file.slice(k * header.chunk, (k + 1) * header.chunk).arrayBuffer())
      const cipher = await encryptChunk(key, id, k, k === count - 1, plain)
      for (let at = 0; at < cipher.length; ) {
        const take = Math.min(part.length - filled, cipher.length - at)
        part.set(cipher.subarray(at, at + take), filled)
        filled += take
        at += take
        if (filled === part.length) {
          await send(n++, part)
          if (total > sent) {
            part = new Uint8Array(Math.min(partSize, total - sent))
            filled = 0
          }
        }
      }
    }
    await opts.gate?.wait(opts.signal)
    await d.completeFile(id, parts, space)
    if (kept) await d.cache.put(id, pack(wrapped, sealed, kept), 'full')
    return { id, header }
  } catch (err) {
    if (!(err instanceof ResumeMismatchError)) void d.deleteFile(id).catch(() => {})
    throw err
  }
}

// ---------------------------------------------------------------- the device's copy

/** A file as kept on the device: its wrapped key and sealed header, then the ciphertext. All of it is encrypted. */
export function pack(wrapped: string, header: string, data: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const meta = new TextEncoder().encode(JSON.stringify({ key: wrapped, header }))
  const size = data.reduce((n, d) => n + d.length, 0)
  const out = new Uint8Array(4 + meta.length + size)
  new DataView(out.buffer).setUint32(0, meta.length)
  out.set(meta, 4)
  let at = 4 + meta.length
  for (const d of data) (out.set(d, at), (at += d.length))
  return out
}

export function unpack(stored: Uint8Array): { key: string; header: string; data: Uint8Array } | null {
  try {
    const length = new DataView(stored.buffer, stored.byteOffset, stored.byteLength).getUint32(0)
    const meta = JSON.parse(new TextDecoder().decode(stored.subarray(4, 4 + length))) as { key?: unknown; header?: unknown }
    if (typeof meta.key !== 'string' || typeof meta.header !== 'string') return null
    return { key: meta.key, header: meta.header, data: stored.subarray(4 + length) }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- reading

async function open(dek: CryptoKey, id: string, wrapped: string | null, sealed: string | null) {
  if (!wrapped || !sealed) throw new FileFormatError('header')
  let key: CryptoKey
  try {
    // Your data key, or a shared notebook's (current or older) for its files.
    key = await withAnyKey(dek, (k) => unwrapFileKey(k, id, wrapped))
  } catch {
    throw new FileFormatError('header')
  }
  return { key, header: await decryptFileHeader(key, id, sealed) }
}

export interface FileLoadDeps {
  getFile: (id: string) => Promise<Response>
  cache: Pick<BlobCache, 'get' | 'put' | 'delete'>
}

/**
 * A whole file, decrypted in memory: for showing images and short videos. The device's copy is
 * used first; a download is kept there when it's small. Errors: ApiError (server), TypeError
 * (network), FileFormatError (can't decrypt).
 */
export async function loadFile(
  dek: CryptoKey,
  id: string,
  deps: FileLoadDeps = { getFile: (fid) => api.getFile(fid), cache: blobCache },
  kind: BlobKind = 'full',
): Promise<{ bytes: Uint8Array<ArrayBuffer>; header: FileHeader }> {
  const cached = await deps.cache.get(id)
  if (cached) {
    const copy = unpack(cached)
    try {
      if (!copy) throw new FileFormatError('header')
      const f = await open(dek, id, copy.key, copy.header)
      return { bytes: await decryptFile(f.key, id, f.header, copy.data), header: f.header }
    } catch {
      await deps.cache.delete([id]) // a damaged copy: get it again
    }
  }
  const res = await deps.getFile(id)
  const wrapped = res.headers.get('X-File-Key')
  const sealed = res.headers.get('X-File-Header')
  const f = await open(dek, id, wrapped, sealed)
  const data = new Uint8Array(await res.arrayBuffer())
  const bytes = await decryptFile(f.key, id, f.header, data)
  if (data.length <= MAX_CACHED_FILE_BYTES) await deps.cache.put(id, pack(wrapped!, sealed!, [data]), kind)
  return { bytes, header: f.header }
}

/** The stored (encrypted) size of a file, without downloading it: one byte is asked for. */
export async function storedSize(id: string): Promise<number> {
  const res = await api.getFile(id, { headers: { Range: 'bytes=0-0' } })
  await res.body?.cancel().catch(() => {})
  const size = Number(res.headers.get('X-File-Size'))
  return Number.isSafeInteger(size) ? size : Infinity
}

/** A name that is safe to save a file under: no path parts or control characters. */
export function cleanFileName(name: string | undefined, fallback = 'attachment') {
  const clean = (s: string) =>
    s
      .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '-')
      .replace(/^[.\s]+/, '')
      .trim()
  return clean(name ?? '') || clean(fallback) || 'attachment'
}

interface SavePicker {
  showSaveFilePicker?: (opts: { suggestedName?: string }) => Promise<{ createWritable(): Promise<WritableStream<Uint8Array> & { write(b: Uint8Array): Promise<void>; close(): Promise<void>; abort(): Promise<void> }> }>
}

/**
 * Download, decrypt and save a file, one chunk at a time. Where the browser can write to a file
 * the user picks, memory use stays flat; elsewhere the chunks become a Blob, which browsers keep
 * on disk when it gets large. Returns false when the user cancelled the save dialog.
 */
export async function saveFile(
  dek: CryptoKey,
  id: string,
  suggestedName: string,
  opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<boolean> {
  // Ask first, while the click still counts as the user's: the picker needs that.
  const picker = (window as SavePicker).showSaveFilePicker
  let writable: Awaited<ReturnType<Awaited<ReturnType<NonNullable<SavePicker['showSaveFilePicker']>>>['createWritable']>> | null = null
  if (picker) {
    try {
      writable = await (await picker({ suggestedName: cleanFileName(suggestedName) })).createWritable()
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return false
      writable = null // not allowed here (a sandboxed frame, say): fall back
    }
  }
  let sink: FileSink | null = writable
  try {
    const res = await api.getFile(id, { signal: opts.signal })
    const f = await open(dek, id, res.headers.get('X-File-Key'), res.headers.get('X-File-Header'))
    if (!res.body) throw new FileFormatError('truncated')
    // No picker (Firefox, Safari): a large file streams to disk through the service worker where it can.
    if (!sink && f.header.size >= STREAM_SAVE_BYTES) sink = await serviceWorkerSink(cleanFileName(f.header.name, suggestedName), f.header.size).catch(() => null)
    let done = 0
    const blobs: Blob[] = []
    for await (const chunk of decryptFileStream(f.key, id, f.header, res.body)) {
      if (sink) await sink.write(chunk)
      else blobs.push(new Blob([chunk]))
      done += chunk.length
      opts.onProgress?.(f.header.size ? done / f.header.size : 1)
    }
    if (sink) await sink.close()
    // Always a download with a neutral type: a decrypted file never opens inside the app's origin.
    else downloadFile(cleanFileName(f.header.name, suggestedName), new Blob(blobs), 'application/octet-stream')
    return true
  } catch (err) {
    await sink?.abort().catch(() => {})
    throw err
  }
}
