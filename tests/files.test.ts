import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { parseRange, purgeRetired, purgeStaleUploads, RETIRE_MS, STALE_UPLOAD_MS, storageInfo } from '../worker/files'
import { FILE_PART_BYTES, type CreateFileResponse, type FilePart } from '../shared/types'
import { sqliteD1 } from './helpers/d1'
import { memoryR2 } from './helpers/r2'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const ID = '6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a'
const ID2 = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const KEY = btoa('k'.repeat(60))
const HEADER = btoa('h'.repeat(100))
const ME = 'me@example.com'

type Bucket = ReturnType<typeof memoryR2>
function setup(opts: { user?: string; bucket?: Bucket | null; maxMb?: string; quotaMb?: string } = {}) {
  const db = sqliteD1()
  const bucket = opts.bucket === null ? undefined : (opts.bucket ?? memoryR2())
  const env = (user = opts.user ?? ME) =>
    ({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, DB: db, ATTACHMENTS: bucket, MAX_UPLOAD_MB: opts.maxMb, MAX_STORAGE_MB_PER_USER: opts.quotaMb }) as never
  const call = (method: string, path: string, init: { json?: unknown; bytes?: Uint8Array; headers?: Record<string, string>; user?: string } = {}) => {
    const headers: Record<string, string> = { ...init.headers }
    let body: BodyInit | undefined
    if (init.json !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(init.json)
    } else if (init.bytes) {
      headers['Content-Length'] ??= String(init.bytes.length)
      body = init.bytes as Uint8Array<ArrayBuffer>
    }
    return worker.fetch(new Request(`http://localhost/api${path}`, { method, body, headers }) as never, env(init.user), {} as never)
  }
  return { db, bucket: bucket!, call }
}
function data(n: number, seed = 1) {
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) out[i] = (i * 31 + seed) & 0xff
  return out
}

describe('files: upload in parts, download with ranges', () => {
  it('stores a one-part file and serves it whole or in ranges, with its key and header', async () => {
    const { call, bucket, db } = setup()
    const bytes = data(1000)
    const created = await call('POST', '/files', { json: { id: ID, size: bytes.length, key: KEY, header: HEADER } })
    expect(created.status).toBe(201)
    expect(await created.json()).toEqual({ id: ID, partSize: FILE_PART_BYTES, parts: 1 } satisfies CreateFileResponse)

    expect((await call('PUT', `/files/${ID}/parts/1`, { bytes: bytes.slice(0, 999) })).status).toBe(400)
    const part = await call('PUT', `/files/${ID}/parts/1`, { bytes })
    expect(part.status).toBe(200)
    expect(((await part.json()) as FilePart).n).toBe(1)
    expect(bucket.received.at(-1)).toBe('stream')
    expect((await call('POST', `/files/${ID}/complete`, { json: {} })).status).toBe(200)
    expect(await db.prepare('SELECT state FROM files WHERE id = ?').bind(ID).first()).toEqual({ state: 'complete' })

    const got = await call('GET', `/files/${ID}`)
    expect(got.status).toBe(200)
    expect(got.headers.get('X-File-Key')).toBe(KEY)
    expect(got.headers.get('X-File-Header')).toBe(HEADER)
    expect(got.headers.get('X-File-Size')).toBe('1000')
    expect(got.headers.get('Cache-Control')).toBe('private, no-store')
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes)

    const range = await call('GET', `/files/${ID}`, { headers: { Range: 'bytes=10-19' } })
    expect(range.status).toBe(206)
    expect(range.headers.get('Content-Range')).toBe('bytes 10-19/1000')
    expect(new Uint8Array(await range.arrayBuffer())).toEqual(bytes.slice(10, 20))
    expect((await call('GET', `/files/${ID}`, { headers: { Range: 'bytes=5000-' } })).status).toBe(416)

    // Someone else can't read or delete it.
    expect((await call('GET', `/files/${ID}`, { user: 'other@example.com' })).status).toBe(404)
    expect((await call('DELETE', `/files/${ID}`, { user: 'other@example.com' })).status).toBe(204)
    expect(bucket.objects.size).toBe(1)

    // Deleting through the older blob route works for a file too. It's kept for 30 days, still
    // readable, in case a note on another device uses it; then the cron removes it with its row.
    expect((await call('DELETE', `/blobs/${ID}`)).status).toBe(204)
    expect(bucket.objects.size).toBe(1)
    expect((await call('GET', `/files/${ID}`)).status).toBe(200)
    expect(await purgeRetired(db as never, bucket as never, Date.now() + RETIRE_MS - 60_000)).toBe(0)
    expect(await purgeRetired(db as never, bucket as never, Date.now() + RETIRE_MS + 60_000)).toBe(1)
    expect(bucket.objects.size).toBe(0)
    expect(await db.prepare('SELECT 1 FROM files WHERE id = ?').bind(ID).first()).toBeNull()
  })

  it('keeps a deleted attachment a device says it still uses, and leaves it out of your usage', async () => {
    const { call, db, bucket } = setup({ quotaMb: '1' })
    const put = (id: string) => call('PUT', `/blobs/${id}`, { bytes: new Uint8Array(400 * 1024) })
    await put(ID)
    await put(ID2)
    expect((await call('DELETE', `/blobs/${ID}`)).status).toBe(204)
    expect((await call('DELETE', `/blobs/${ID2}`)).status).toBe(204)
    expect(((await (await call('GET', '/attachments/retired')).json()) as { ids: string[] }).ids.sort()).toEqual([ID, ID2].sort())
    // Deleted ones don't count against the limit while they're kept.
    expect(((await (await call('GET', '/storage')).json()) as { used: number }).used).toBe(0)
    // Another device's note still shows ID: it's kept, and counts again. Someone else can't keep yours.
    expect(((await (await call('POST', '/attachments/keep', { json: { ids: [ID] }, user: 'other@example.com' })).json()) as { kept: number }).kept).toBe(0)
    expect(((await (await call('POST', '/attachments/keep', { json: { ids: [ID, 'nope'] } })).json()) as { kept: number }).kept).toBe(1)
    expect(((await (await call('GET', '/attachments/retired')).json()) as { ids: string[] }).ids).toEqual([ID2])
    expect(((await (await call('GET', '/storage')).json()) as { used: number }).used).toBe(400 * 1024)
    expect(await purgeRetired(db as never, bucket as never, Date.now() + RETIRE_MS + 60_000)).toBe(1)
    expect([...bucket.objects.keys()]).toEqual([`${ME}/${ID}`])
    expect((await call('POST', '/attachments/keep', { json: { ids: 'x' } })).status).toBe(400)
  })

  it('uploads a large file as an R2 multipart upload, checking every part and the total', async () => {
    const { call, bucket } = setup()
    const size = FILE_PART_BYTES * 2 + 123
    const bytes = data(size, 7)
    const { parts } = (await (await call('POST', '/files', { json: { id: ID, size, key: KEY, header: HEADER } })).json()) as CreateFileResponse
    expect(parts).toBe(3)
    expect(bucket.uploads.size).toBe(1)

    const slice = (n: number) => bytes.slice((n - 1) * FILE_PART_BYTES, n * FILE_PART_BYTES)
    expect((await call('PUT', `/files/${ID}/parts/1`, { bytes: slice(1).slice(1) })).status).toBe(400)
    expect((await call('PUT', `/files/${ID}/parts/4`, { bytes: slice(3) })).status).toBe(400)
    expect((await call('PUT', `/files/${ID}/parts/1`, { bytes: slice(1), headers: { 'Content-Length': 'x' } })).status).toBe(411)
    const etags: FilePart[] = []
    for (const n of [1, 2, 3]) etags.push((await (await call('PUT', `/files/${ID}/parts/${n}`, { bytes: slice(n) })).json()) as FilePart)

    expect((await call('POST', `/files/${ID}/complete`, { json: { parts: etags.slice(0, 2) } })).status).toBe(400)
    expect((await call('POST', `/files/${ID}/complete`, { json: { parts: [{ ...etags[0], etag: 'wrong' }, etags[1], etags[2]] } })).status).toBe(400)
    expect((await call('POST', `/files/${ID}/complete`, { json: { parts: etags } })).status).toBe(200)
    expect(bucket.uploads.size).toBe(0)
    // Done: no more parts, and completing again is harmless.
    expect((await call('PUT', `/files/${ID}/parts/1`, { bytes: slice(1) })).status).toBe(409)
    expect((await call('POST', `/files/${ID}/complete`, { json: { parts: etags } })).status).toBe(200)

    const got = await call('GET', `/files/${ID}`)
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes)
    expect(got.headers.get('X-File-Key')).toBe(KEY)
  }, 30_000)

  it('refuses what it should: sizes over the limit, bad keys, a reused id, no bucket', async () => {
    const { call } = setup({ maxMb: '1' })
    const ok = { id: ID, size: 100, key: KEY, header: HEADER }
    expect((await call('POST', '/files', { json: { ...ok, size: 2 * 1024 * 1024 } })).status).toBe(413)
    expect((await call('POST', '/files', { json: { ...ok, size: 8 } })).status).toBe(400)
    expect((await call('POST', '/files', { json: { ...ok, id: 'nope' } })).status).toBe(400)
    expect((await call('POST', '/files', { json: { ...ok, key: 'not base64!' } })).status).toBe(400)
    expect((await call('POST', '/files', { json: { ...ok, header: 'x'.repeat(5000) } })).status).toBe(400)
    expect((await call('POST', '/files', { json: ok })).status).toBe(201)
    expect((await call('POST', '/files', { json: ok })).status).toBe(409)
    expect((await call('PUT', `/files/${ID2}/parts/1`, { bytes: data(100) })).status).toBe(404)
    expect((await call('GET', `/files/${ID2}`)).status).toBe(404)

    const me = await (await call('GET', '/me')).json()
    expect(me).toMatchObject({ attachments: true, maxUploadBytes: 1024 * 1024 })

    const off = setup({ bucket: null })
    expect((await off.call('POST', '/files', { json: ok })).status).toBe(501)
    expect((await off.call('GET', '/storage')).status).toBe(501)
  })

  it('a file that never got all its parts is not served, and is cleaned up after a day', async () => {
    const { call, bucket, db } = setup()
    const size = FILE_PART_BYTES + 10
    await call('POST', '/files', { json: { id: ID, size, key: KEY, header: HEADER } })
    await call('PUT', `/files/${ID}/parts/1`, { bytes: data(FILE_PART_BYTES) })
    expect((await call('GET', `/files/${ID}`)).status).toBe(404)
    expect(await purgeStaleUploads(db as never, bucket as never, Date.now())).toBe(0)
    expect(await purgeStaleUploads(db as never, bucket as never, Date.now() + STALE_UPLOAD_MS + 1)).toBe(1)
    expect(bucket.uploads.size).toBe(0)
    expect(await db.prepare('SELECT 1 FROM files WHERE id = ?').bind(ID).first()).toBeNull()
  })

  it('counts storage per user and for the whole bucket', async () => {
    const bucket = memoryR2()
    await bucket.put(`${ME}/${ID}`, data(300))
    await bucket.put(`${ME}/${ID2}`, data(200))
    await bucket.put(`other@example.com/${ID}`, data(1000))
    await bucket.put(`backups/${ME}/2026-11-23.json`, data(50))
    expect(await storageInfo(sqliteD1() as never, bucket as never, ME, null)).toMatchObject({ used: 500, bucket: 1550, partial: false })
    const { call } = setup({ bucket })
    expect(await (await call('GET', '/storage')).json()).toMatchObject({ used: 500, bucket: 1550, freeTier: 10e9 })
  })
})

describe('a storage limit for each person', () => {
  const MB = 1024 * 1024
  const start = (call: ReturnType<typeof setup>['call'], id: string, size: number, user?: string) =>
    call('POST', '/files', { json: { id, size, key: KEY, header: HEADER }, user })

  it('refuses an upload that would go past it, counting the whole file from the start', async () => {
    const { call } = setup({ quotaMb: '1' })
    const ok = await start(call, ID, 600 * 1024)
    expect(ok.status).toBe(201)
    // The first file isn't even sent yet: it already counts.
    const over = await start(call, ID2, 500 * 1024)
    expect(over.status).toBe(507)
    expect(await over.json()).toMatchObject({ error: 'quota_exceeded', limit: MB })
    // Small one-piece blobs count too.
    expect((await call('PUT', `/blobs/${ID2}`, { bytes: new Uint8Array(500 * 1024) })).status).toBe(507)
    expect((await call('PUT', `/blobs/${ID2}`, { bytes: new Uint8Array(100 * 1024) })).status).toBe(201)
    // Someone else has their own allowance.
    expect((await start(call, ID2, 900 * 1024, 'other@example.com')).status).toBe(201)
  })

  it('makes room again when something is deleted, and shows the limit on the meter', async () => {
    const { call, db, bucket } = setup({ quotaMb: '1' })
    const bytes = data(700 * 1024)
    await start(call, ID, bytes.length)
    await call('PUT', `/files/${ID}/parts/1`, { bytes })
    await call('POST', `/files/${ID}/complete`, { json: {} })
    expect((await start(call, ID2, 400 * 1024)).status).toBe(507)
    expect((await call('DELETE', `/files/${ID}`)).status).toBe(204)
    expect((await start(call, ID2, 400 * 1024)).status).toBe(201)

    const meter = await storageInfo(db as never, bucket as never, ME, MB)
    expect(meter.limit).toBe(MB)
    expect((await (await call('GET', '/storage')).json()) as { limit: number }).toMatchObject({ limit: MB })
  })

  it('is off unless the deployment sets it', async () => {
    const { call } = setup()
    expect((await start(call, ID, 200 * MB)).status).toBe(201)
    expect((await (await call('GET', '/storage')).json()) as { limit: null }).toMatchObject({ limit: null })
  })
})

describe('Range headers', () => {
  it('reads the forms browsers send and refuses the rest', () => {
    expect(parseRange(null, 100)).toBeNull()
    expect(parseRange('bytes=0-9', 100)).toEqual({ offset: 0, length: 10 })
    expect(parseRange('bytes=90-', 100)).toEqual({ offset: 90, length: 10 })
    expect(parseRange('bytes=90-500', 100)).toEqual({ offset: 90, length: 10 })
    expect(parseRange('bytes=-30', 100)).toEqual({ offset: 70, length: 30 })
    expect(parseRange('bytes=-300', 100)).toEqual({ offset: 0, length: 100 })
    for (const bad of ['bytes=100-', 'bytes=9-3', 'bytes=-', 'bytes=-0', 'items=0-1', 'bytes=0-1,5-6']) expect(parseRange(bad, 100)).toBe('invalid')
  })
})
