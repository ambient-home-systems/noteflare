import { describe, expect, it } from 'vitest'
import { ApiError } from '../src/lib/api'
import { FileFormatError } from '../src/lib/crypto'
import { loadFile, pack, ResumeMismatchError, unfinishedHeader, unpack, UploadGate, uploadFile, MAX_CACHED_FILE_BYTES, type UploadProgress } from '../src/lib/files'
import type { CreateFileBody, FilePart } from '../shared/types'

const dek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

function bytes(n: number, seed = 3) {
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) out[i] = (i * 13 + seed) & 0xff
  return out
}

/** A server in memory: whatever part size it is given, and a log of what happened. */
function server(partSize: number) {
  const files = new Map<string, { body: CreateFileBody; parts: Map<number, Uint8Array>; done: boolean }>()
  const log: string[] = []
  const cache = new Map<string, Uint8Array>()
  let failNext: unknown[] = []
  const deps = {
    createFile: async (body: CreateFileBody) => {
      files.set(body.id, { body, parts: new Map(), done: false })
      return { id: body.id, partSize, parts: Math.max(1, Math.ceil(body.size / partSize)) }
    },
    putFilePart: async (id: string, n: number, data: Uint8Array, opts?: { onProgress?: (f: number) => void }) => {
      const err = failNext.shift()
      if (err) throw err
      log.push(`part ${n} ${data.length}`)
      opts?.onProgress?.(0.5)
      files.get(id)!.parts.set(n, data.slice())
      return { n, etag: `etag-${n}` } satisfies FilePart
    },
    completeFile: async (id: string, parts: FilePart[]) => {
      log.push(`complete ${parts.map((p) => p.n).join(',')}`)
      files.get(id)!.done = true
      return { id, size: files.get(id)!.body.size }
    },
    deleteFile: async (id: string) => {
      log.push('delete')
      files.delete(id)
    },
    cache: { put: async (id: string, data: Uint8Array) => void cache.set(id, data) },
    sleep: async () => {},
  }
  const stored = (id: string) => {
    const f = files.get(id)!
    const parts = [...f.parts.entries()].sort(([a], [b]) => a - b).map(([, d]) => d)
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of parts) (out.set(p, at), (at += p.length))
    return out
  }
  const getFile = async (id: string) => {
    const f = files.get(id)
    if (!f?.done) throw new ApiError(404, { error: 'not_found' })
    return new Response(stored(id), { headers: { 'X-File-Key': f.body.key, 'X-File-Header': f.body.header } })
  }
  return { files, log, cache, deps, stored, getFile, fail: (...errs: unknown[]) => (failNext = errs) }
}

const noCache = { get: async () => null, put: async () => {}, delete: async () => {} }

describe('uploading a file in parts', () => {
  it('splits the ciphertext into parts of the size the server asks for, and reads it back', async () => {
    const key = await dek()
    const s = server(50)
    const progress: number[] = []
    const file = new File([bytes(100)], 'notes.txt', { type: 'text/plain' })
    const { id, header } = await uploadFile(key, file, { onProgress: (f) => progress.push(f) }, s.deps)
    expect(header).toMatchObject({ name: 'notes.txt', type: 'text/plain', size: 100 })
    // 100 bytes are one chunk of 116 bytes of ciphertext: parts of 50, 50 and 16.
    expect(s.log).toEqual(['part 1 50', 'part 2 50', 'part 3 16', 'complete 1,2,3'])
    expect(progress.at(-1)).toBe(1)
    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1] - 0.5)).toBe(true)
    const got = await loadFile(key, id, { getFile: s.getFile, cache: noCache })
    expect(got.bytes).toEqual(bytes(100))
    expect(got.header.name).toBe('notes.txt')
  })

  it('handles a file of several chunks, and an empty one', async () => {
    const key = await dek()
    const s = server(3 * 1024 * 1024)
    const big = bytes(9 * 1024 * 1024 + 5)
    const a = await uploadFile(key, new Blob([big]), { name: 'big.bin' }, s.deps)
    expect((await loadFile(key, a.id, { getFile: s.getFile, cache: noCache })).bytes).toEqual(big)
    const b = await uploadFile(key, new Blob([]), { name: 'empty' }, s.deps)
    expect((await loadFile(key, b.id, { getFile: s.getFile, cache: noCache })).bytes).toEqual(new Uint8Array())
  }, 30_000)

  it('sends a part again after a network error, and gives up (removing the upload) on a refusal', async () => {
    const key = await dek()
    const s = server(1000)
    s.fail(new TypeError('Failed to fetch'), new ApiError(503, null))
    const { id } = await uploadFile(key, new Blob([bytes(10)]), {}, s.deps)
    expect(s.files.get(id)?.done).toBe(true)

    s.log.length = 0
    s.fail(new ApiError(400, { error: 'wrong_size' }))
    await expect(uploadFile(key, new Blob([bytes(10)]), {}, s.deps)).rejects.toMatchObject({ status: 400 })
    expect(s.log).toContain('delete')
  })

  it('stops when cancelled and removes what was stored', async () => {
    const key = await dek()
    const s = server(20)
    const controller = new AbortController()
    const putFilePart: typeof s.deps.putFilePart = async (...args) => {
      const r = await s.deps.putFilePart(...args)
      controller.abort()
      return r
    }
    await expect(uploadFile(key, new Blob([bytes(100)]), { signal: controller.signal }, { ...s.deps, putFilePart })).rejects.toMatchObject({ name: 'AbortError' })
    expect(s.log).toEqual(['part 1 20', 'delete'])
  })

  it('keeps a small file on the device, which then shows without a download', async () => {
    const key = await dek()
    const s = server(64)
    const { id } = await uploadFile(key, new Blob([bytes(200)]), { type: 'image/png' }, s.deps)
    const copy = s.cache.get(id)!
    expect(unpack(copy)?.data).toEqual(s.stored(id))
    const offline = async () => Promise.reject(new TypeError('offline'))
    const got = await loadFile(key, id, { getFile: offline, cache: { get: async () => copy, put: async () => {}, delete: async () => {} } })
    expect(got).toMatchObject({ bytes: bytes(200), header: { type: 'image/png' } })
    expect(MAX_CACHED_FILE_BYTES).toBe(20 * 1024 * 1024)
  })

  it('refuses a file under another data key or with a damaged copy', async () => {
    const key = await dek()
    const s = server(1000)
    const { id } = await uploadFile(key, new Blob([bytes(30)]), {}, s.deps)
    await expect(loadFile(await dek(), id, { getFile: s.getFile, cache: noCache })).rejects.toBeInstanceOf(FileFormatError)
    // A damaged copy on the device is dropped and fetched again.
    const dropped: string[] = []
    const bad = pack('x', 'y', [new Uint8Array(4)])
    const got = await loadFile(key, id, { getFile: s.getFile, cache: { get: async () => bad, put: async () => {}, delete: async (ids) => void dropped.push(...ids) } })
    expect(got.bytes).toEqual(bytes(30))
    expect(dropped).toEqual([id])
  })
})

describe('files in shared notebooks', () => {
  it('go up under the notebook’s key, to the notebook, and open with that key from the keyring', async () => {
    const { setOtherKeys } = await import('../src/lib/keyring')
    const mine = await dek()
    const spaceKey = await dek()
    const older = await dek()
    const s = server(1 << 20)
    const seen: (string | undefined)[] = []
    const deps = {
      ...s.deps,
      createFile: async (body: CreateFileBody, space?: string) => (seen.push(space), s.deps.createFile(body)),
      putFilePart: async (id: string, n: number, data: Uint8Array, opts?: { space?: string }) => (seen.push(opts?.space), s.deps.putFilePart(id, n, data)),
      completeFile: async (id: string, parts: FilePart[], space?: string) => (seen.push(space), s.deps.completeFile(id, parts)),
    }
    const plain = bytes(5000)
    const { id } = await uploadFile(mine, new Blob([plain]), { name: 'a.bin', space: { id: 'sp-1', key: spaceKey } }, deps)
    expect(seen).toEqual(['sp-1', 'sp-1', 'sp-1'])

    const noCache = { get: async () => undefined, put: async () => {}, delete: async () => {} }
    // Your own key alone can't open it.
    await expect(loadFile(mine, id, { getFile: s.getFile, cache: noCache })).rejects.toBeInstanceOf(FileFormatError)
    // With the notebook's keys registered (an older one first), it opens.
    const stop = setOtherKeys(() => [older, spaceKey])
    try {
      expect((await loadFile(mine, id, { getFile: s.getFile, cache: noCache })).bytes).toEqual(plain)
    } finally {
      stop()
    }
    await expect(loadFile(mine, id, { getFile: s.getFile, cache: noCache })).rejects.toBeInstanceOf(FileFormatError)
  })
})

// Real encryption of several megabytes, more than once per test: slow when the whole suite shares the machine.
describe('pausing and finishing an upload later', { timeout: 20_000 }, () => {
  const MB = 1024 * 1024
  const SIZE = 5 * MB
  const big = () => new File([bytes(SIZE, 7)], 'clip.mp4', { type: 'video/mp4' })
  // One encrypted chunk per part (the Worker asks for two; any whole number of chunks works): two parts.
  const PART = 4 * MB + 16

  it('waits between parts while paused, and goes on when resumed', async () => {
    const key = await dek()
    const s = server(PART)
    const gate = new UploadGate()
    gate.pause()
    const done = uploadFile(key, big(), { gate }, s.deps)
    await new Promise((r) => setTimeout(r, 50))
    expect(s.log).toEqual([])
    expect(gate.paused).toBe(true)
    gate.resume()
    const { id } = await done
    expect(s.log).toEqual([`part 1 ${PART}`, `part 2 ${SIZE + 32 - PART}`, 'complete 1,2'])
    expect((await loadFile(key, id, { getFile: s.getFile, cache: noCache })).bytes).toEqual(bytes(SIZE, 7))
  })

  it('a paused upload can still be cancelled', async () => {
    const key = await dek()
    const s = server(PART)
    const gate = new UploadGate()
    gate.pause()
    const controller = new AbortController()
    const done = uploadFile(key, big(), { gate, signal: controller.signal }, s.deps)
    // Once the upload exists on the server (however long the key and header take here), cancel it.
    while (!s.files.size) await new Promise((r) => setTimeout(r, 5))
    controller.abort()
    await expect(done).rejects.toMatchObject({ name: 'AbortError' })
    // Nothing was sent, and what the server started is deleted.
    expect(s.log).toEqual(['delete'])
  })

  it('after a reload, sends only the parts the server doesn’t have, from the same file', async () => {
    const key = await dek()
    const s = server(PART)
    // The tab goes away while part 2 is on its way: it never answers.
    const first = { ...s.deps, putFilePart: (id: string, n: number, data: Uint8Array, o?: object) => (n === 2 ? new Promise<FilePart>(() => {}) : s.deps.putFilePart(id, n, data, o)) }
    let saved: UploadProgress | undefined
    // Wait for the first part to be on the server, however long encrypting it takes here.
    await new Promise<void>((done) => {
      void uploadFile(key, big(), { onSaved: (p) => ((saved = p), p.parts.length === 1 && done()) }, first)
    })
    expect(saved?.parts).toEqual([{ n: 1, etag: 'etag-1' }])
    // What the device kept says nothing about the file without the key.
    expect(JSON.stringify(saved)).not.toContain('clip.mp4')
    expect(await unfinishedHeader(key, saved!)).toMatchObject({ name: 'clip.mp4', size: SIZE })

    // Another file doesn't fit it, and leaves the upload alone.
    await expect(uploadFile(key, new File([bytes(100)], 'clip.mp4'), { resume: saved }, s.deps)).rejects.toBeInstanceOf(ResumeMismatchError)
    expect(s.log).not.toContain('delete')

    s.log.length = 0
    const { id } = await uploadFile(key, big(), { resume: saved }, s.deps)
    expect(id).toBe(saved!.id)
    expect(s.log).toEqual([`part 2 ${SIZE + 32 - PART}`, 'complete 1,2'])
    expect((await loadFile(key, id, { getFile: s.getFile, cache: noCache })).bytes).toEqual(bytes(SIZE, 7))
  })
})
