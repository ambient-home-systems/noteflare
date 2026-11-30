/**
 * Encrypted files (attachment format v2) in R2: uploads in parts, downloads with Range.
 *
 * The browser encrypts a file in chunks under a key of its own (packages/client/src/fileCrypto.ts)
 * and sends the ciphertext in parts of FILE_PART_BYTES, so no request comes near Cloudflare's
 * 100 MB body limit and the Worker never holds more than a part's stream. A file of one part is
 * a plain R2 put; a larger one is an R2 multipart upload.
 *
 * The object lives at "<user>/<id>", where one-piece attachments live, so one listing counts both
 * and deleting an attachment works the same for both. Its wrapped key and encrypted header are in
 * the object's custom metadata, so the object alone is enough to read it back; the `files` table
 * tracks uploads in progress and keeps a second copy of both.
 */
import { FILE_CHUNK_BYTES, FILE_PART_BYTES, type CompleteFileBody, type CreateFileResponse, type FilePart, type StorageInfo } from '../shared/types'
import { revisionBytes } from './revisions'

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/
/** R2 keeps at most 2 KB of custom metadata per object: the key (80 characters) and the header must fit. */
const MAX_KEY_B64 = 100
const MAX_HEADER_B64 = 1900
/** An upload not finished within a day is abandoned: the daily cron removes what it stored. */
export const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000
/** What Cloudflare's free tier includes in R2. */
export const R2_FREE_TIER_BYTES = 10 * 1000 ** 3
/** At most this many pages of 1000 objects are counted for the storage meter. */
const MAX_LIST_PAGES = 20
/** How long a person's counted usage is trusted (uploads add to it meanwhile) before R2 is listed again. */
export const USAGE_TTL_MS = 60 * 60 * 1000

export interface FileRow {
  user_id: string
  id: string
  size: number
  wrapped_key: string
  header: string
  state: 'uploading' | 'complete'
  upload_id: string | null
  created_at: number
}

export type Result = { status: 200 | 201 | 400 | 404 | 409 | 413 | 416 | 507; body: unknown }

export const objectKey = (user: string, id: string) => `${user}/${id}`
const partsOf = (size: number) => Math.max(1, Math.ceil(size / FILE_PART_BYTES))
/** Largest ciphertext for a file of `maxBytes` before encryption: a 16-byte tag per chunk. */
export const maxEncryptedSize = (maxBytes: number) => maxBytes + Math.max(1, Math.ceil(maxBytes / FILE_CHUNK_BYTES)) * 16

/** MAX_UPLOAD_MB from the environment, in bytes: 1 to 5000 MB, else 250 MB. */
export function maxUploadBytes(setting: string | undefined): number {
  const mb = Number(setting)
  return Number.isInteger(mb) && mb >= 1 && mb <= 5000 ? mb * 1024 * 1024 : 250 * 1024 * 1024
}

const fail = (status: Result['status'], error: string, message?: string): Result => ({ status, body: { error, ...(message && { message }) } })

/** MAX_STORAGE_MB_PER_USER from the environment, in bytes; null (no limit) when unset or not a positive whole number. */
export function storageLimitBytes(setting: string | undefined): number | null {
  const mb = Number(setting)
  return setting && Number.isSafeInteger(mb) && mb >= 1 && mb <= 100_000_000 ? mb * 1024 * 1024 : null
}

/** Bytes of files this person added to shared notebooks (stored as the notebook's, counted as theirs). */
async function sharedUploads(db: D1Database, user: string): Promise<number> {
  const r = await db
    .prepare(
      `SELECT COALESCE(SUM(f.size), 0) AS bytes FROM space_objects o
       JOIN files f ON f.id = o.id AND f.user_id = 'space:' || o.space_id
       WHERE o.created_by = ? AND NOT EXISTS (SELECT 1 FROM retired_objects r WHERE r.owner = f.user_id AND r.id = f.id)`,
    )
    .bind(user)
    .first<{ bytes: number }>()
    .catch(() => null) // before the shared-notebook tables exist
  return r?.bytes ?? 0
}

/** Count what a person's attachments take now, and keep the count. */
/** Bytes of your deleted attachments still kept: they don't count against your limit. */
async function retiredBytes(db: D1Database, owner: string): Promise<number> {
  const r = await db
    .prepare('SELECT COALESCE(SUM(size), 0) AS bytes FROM retired_objects WHERE owner = ?')
    .bind(owner)
    .first<{ bytes: number }>()
    .catch(() => null)
  return r?.bytes ?? 0
}

async function countUsage(db: D1Database, bucket: R2Bucket, user: string, now: number) {
  const [own, shared, retired] = await Promise.all([totalSize(bucket, `${user}/`), sharedUploads(db, user), retiredBytes(db, user)])
  const bytes = Math.max(0, own.bytes - retired) + shared
  await db
    .prepare('INSERT INTO storage_usage (user_id, bytes, counted_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET bytes = excluded.bytes, counted_at = excluded.counted_at')
    .bind(user, bytes, now)
    .run()
    .catch(() => {}) // before the table exists: the meter still works
  return { bytes, partial: own.partial }
}

/** What a person's attachments take, from the kept count when it's recent enough. */
async function attachmentBytes(db: D1Database, bucket: R2Bucket, user: string, now: number): Promise<number> {
  const kept = await db.prepare('SELECT bytes, counted_at FROM storage_usage WHERE user_id = ?').bind(user).first<{ bytes: number; counted_at: number }>()
  if (kept && now - kept.counted_at < USAGE_TTL_MS) return kept.bytes
  return (await countUsage(db, bucket, user, now)).bytes
}

/** What counts toward a person's limit: their attachments and their earlier versions of notes. */
export async function usedBytes(db: D1Database, bucket: R2Bucket, user: string, now = Date.now()): Promise<number> {
  const [files, versions] = await Promise.all([attachmentBytes(db, bucket, user, now), revisionBytes(db, user)])
  return files + versions
}

/**
 * Whether `size` more bytes fit under the person's limit; the refusal to send back when they don't.
 * Counted against the uploader, also when the file goes into a shared notebook.
 */
export async function checkQuota(db: D1Database, bucket: R2Bucket, user: string, limit: number | null, size: number): Promise<Result | null> {
  if (limit === null) return null
  const used = await usedBytes(db, bucket, user)
  if (used + size <= limit) return null
  const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`
  return {
    status: 507,
    body: { error: 'quota_exceeded', used, limit, message: `Your attachments and earlier versions of notes take ${mb(used)} of the ${mb(limit)} this deployment allows each person. Delete some to make room.` },
  }
}

/** An upload was accepted: add it to the kept count. */
export async function addUsage(db: D1Database, user: string, bytes: number) {
  await db.prepare('UPDATE storage_usage SET bytes = bytes + ? WHERE user_id = ?').bind(bytes, user).run()
}

/** Something was deleted: count again next time. Never fails the delete. */
export async function recountUsage(db: D1Database, user: string) {
  try {
    await db.prepare('UPDATE storage_usage SET counted_at = 0 WHERE user_id = ?').bind(user).run()
  } catch {
    /* before the table exists: nothing kept to correct */
  }
}

async function row(db: D1Database, user: string, id: string) {
  return db.prepare('SELECT * FROM files WHERE user_id = ? AND id = ?').bind(user, id).first<FileRow>()
}

/** POST /files: check what the browser is about to send, and open the upload. */
export async function createFile(db: D1Database, bucket: R2Bucket, user: string, maxBytes: number, input: unknown): Promise<Result> {
  const b = input as Record<string, unknown> | null
  const id = typeof b?.id === 'string' ? b.id.toLowerCase() : ''
  const size = b?.size
  const key = b?.key
  const header = b?.header
  if (!ID_RE.test(id)) return fail(400, 'invalid_id')
  if (!Number.isSafeInteger(size) || (size as number) < 16) return fail(400, 'invalid_size')
  if ((size as number) > maxEncryptedSize(maxBytes)) {
    return fail(413, 'too_large', `A file can be at most ${Math.round(maxBytes / 1024 / 1024)} MB.`)
  }
  if (typeof key !== 'string' || key.length > MAX_KEY_B64 || !B64_RE.test(key)) return fail(400, 'invalid_key')
  if (typeof header !== 'string' || header.length > MAX_HEADER_B64 || !B64_RE.test(header)) return fail(400, 'invalid_header')
  if (await row(db, user, id)) return fail(409, 'exists')

  const parts = partsOf(size as number)
  const customMetadata = { key, header }
  const uploadId = parts > 1 ? (await bucket.createMultipartUpload(objectKey(user, id), { customMetadata })).uploadId : null
  await db
    .prepare(
      `INSERT INTO files (user_id, id, size, wrapped_key, header, state, upload_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'uploading', ?, ?)`,
    )
    .bind(user, id, size, key, header, uploadId, Date.now())
    .run()
  return { status: 201, body: { id, partSize: FILE_PART_BYTES, parts } satisfies CreateFileResponse }
}

/**
 * PUT /files/:id/parts/:n: stream one part to R2. The length must be exactly what the part
 * should hold, so the parts add up to the size declared at the start and R2 takes the stream
 * without buffering it.
 */
export async function putPart(
  db: D1Database,
  bucket: R2Bucket,
  user: string,
  id: string,
  n: number,
  length: number,
  body: ReadableStream | null,
): Promise<Result> {
  const r = await row(db, user, id.toLowerCase())
  if (!r) return fail(404, 'not_found')
  if (r.state !== 'uploading') return fail(409, 'already_complete')
  const parts = partsOf(r.size)
  if (!Number.isInteger(n) || n < 1 || n > parts) return fail(400, 'invalid_part')
  const expected = n < parts ? FILE_PART_BYTES : r.size - FILE_PART_BYTES * (parts - 1)
  if (length !== expected || !body) return fail(400, 'wrong_size', `Part ${n} must be exactly ${expected} bytes.`)
  const key = objectKey(user, r.id)
  if (!r.upload_id) {
    const object = await bucket.put(key, body, { customMetadata: { key: r.wrapped_key, header: r.header } })
    return { status: 200, body: { n, etag: object?.etag ?? '' } satisfies FilePart }
  }
  const part = await bucket.resumeMultipartUpload(key, r.upload_id).uploadPart(n, body)
  return { status: 200, body: { n, etag: part.etag } satisfies FilePart }
}

/** POST /files/:id/complete: join the parts and check the result is exactly the declared size. */
export async function completeFile(db: D1Database, bucket: R2Bucket, user: string, id: string, input: unknown): Promise<Result> {
  const r = await row(db, user, id.toLowerCase())
  if (!r) return fail(404, 'not_found')
  if (r.state === 'complete') return { status: 200, body: { id: r.id, size: r.size } }
  const key = objectKey(user, r.id)
  if (r.upload_id) {
    const parts = (input as CompleteFileBody | null)?.parts
    const count = partsOf(r.size)
    const valid =
      Array.isArray(parts) &&
      parts.length === count &&
      parts.every((p, i) => p && p.n === i + 1 && typeof p.etag === 'string' && p.etag.length > 0 && p.etag.length < 200)
    if (!valid) return fail(400, 'invalid_parts', `Send all ${count} parts in order, each with the etag its upload returned.`)
    try {
      await bucket.resumeMultipartUpload(key, r.upload_id).complete(parts.map((p) => ({ partNumber: p.n, etag: p.etag })))
    } catch {
      return fail(400, 'incomplete', 'Some parts are missing or were sent again since; upload them and try again.')
    }
  }
  const head = await bucket.head(key)
  if (!head || head.size !== r.size) {
    await bucket.delete(key)
    await db.prepare('DELETE FROM files WHERE user_id = ? AND id = ?').bind(user, r.id).run()
    return fail(400, 'incomplete', 'The stored file is not the size that was declared. Upload it again.')
  }
  await db.prepare("UPDATE files SET state = 'complete', upload_id = NULL WHERE user_id = ? AND id = ?").bind(user, r.id).run()
  return { status: 200, body: { id: r.id, size: r.size } }
}

/** A `Range: bytes=…` header as an offset and length within `size`; null without one; 'invalid' when it can't be served. */
export function parseRange(header: string | null | undefined, size: number): { offset: number; length: number } | null | 'invalid' {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (!m[1] && !m[2])) return 'invalid'
  if (!m[1]) {
    const suffix = Number(m[2])
    if (!suffix) return 'invalid'
    const length = Math.min(suffix, size)
    return { offset: size - length, length }
  }
  const start = Number(m[1])
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  if (start >= size || end < start) return 'invalid'
  return { offset: start, length: end - start + 1 }
}

/**
 * GET /files/:id: the encrypted file, whole or a byte range of it. The wrapped key and the
 * encrypted header come in `X-File-Key` and `X-File-Header`; the total size in `X-File-Size`.
 */
export async function getFile(bucket: R2Bucket, user: string, id: string, range: string | null | undefined): Promise<Response | Result> {
  const key = objectKey(user, id.toLowerCase())
  const head = await bucket.head(key)
  const meta = head?.customMetadata
  if (!head || !meta?.key || !meta?.header) return fail(404, 'not_found')
  const wanted = parseRange(range, head.size)
  if (wanted === 'invalid') return fail(416, 'invalid_range')
  const object = await bucket.get(key, wanted ? { range: wanted } : undefined)
  if (!object || !('body' in object)) return fail(404, 'not_found')
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(wanted ? wanted.length : head.size),
    'Accept-Ranges': 'bytes',
    // Not kept in the browser's HTTP cache: the app keeps its own encrypted copy, which signing out deletes.
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-File-Key': meta.key,
    'X-File-Header': meta.header,
    'X-File-Size': String(head.size),
  }
  if (wanted) headers['Content-Range'] = `bytes ${wanted.offset}-${wanted.offset + wanted.length - 1}/${head.size}`
  return new Response(object.body, { status: wanted ? 206 : 200, headers })
}

/** How long a deleted attachment is kept before it's removed for good, unless a device says it's still used. */
export const RETIRE_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Delete an attachment from the app: kept (still encrypted, still readable) for RETIRE_MS, in case a
 * note on another device still uses it, then removed by the cron. An upload still in progress, or
 * an object that isn't there, goes at once.
 */
export async function retireStored(db: D1Database, bucket: R2Bucket, owner: string, id: string, now = Date.now()) {
  const key = id.toLowerCase()
  const r = await row(db, owner, key).catch(() => null)
  if (r?.state === 'uploading') return deleteStored(db, bucket, owner, key)
  const object = await bucket.head(objectKey(owner, key))
  if (!object) return deleteStored(db, bucket, owner, key)
  try {
    await db
      .prepare('INSERT INTO retired_objects (owner, id, size, retired_at) VALUES (?, ?, ?, ?) ON CONFLICT (owner, id) DO NOTHING')
      .bind(owner, key, object.size, now)
      .run()
  } catch {
    await deleteStored(db, bucket, owner, key) // before the table exists: delete as before
  }
}

/** The deleted attachments still kept for these owners (you, and the shared notebooks you're in). */
export async function retiredIds(db: D1Database, owners: string[]): Promise<string[]> {
  if (!owners.length) return []
  const { results } = await db
    .prepare(`SELECT DISTINCT id FROM retired_objects WHERE owner IN (${owners.map(() => '?').join(',')})`)
    .bind(...owners)
    .all<{ id: string }>()
  return results.map((r) => r.id)
}

/** A device still uses these: keep them. Returns how many were kept. */
export async function keepRetired(db: D1Database, owners: string[], ids: string[]): Promise<number> {
  if (!owners.length || !ids.length) return 0
  const r = await db
    .prepare(`DELETE FROM retired_objects WHERE owner IN (${owners.map(() => '?').join(',')}) AND id IN (${ids.map(() => '?').join(',')})`)
    .bind(...owners, ...ids.map((i) => i.toLowerCase()))
    .run()
  return r.meta.changes ?? 0
}

/** Daily: remove deleted attachments nobody said they still use within RETIRE_MS. */
export async function purgeRetired(db: D1Database, bucket: R2Bucket, now = Date.now()) {
  const { results } = await db
    .prepare('SELECT owner, id FROM retired_objects WHERE retired_at < ? LIMIT 500')
    .bind(now - RETIRE_MS)
    .all<{ owner: string; id: string }>()
  for (const r of results) {
    await deleteStored(db, bucket, r.owner, r.id).catch(() => {})
    await db.prepare('DELETE FROM retired_objects WHERE owner = ? AND id = ?').bind(r.owner, r.id).run()
    // A shared notebook's file: its record of who added it goes too.
    if (r.owner.startsWith('space:')) await db.prepare('DELETE FROM space_objects WHERE id = ?').bind(r.id).run().catch(() => {})
  }
  return results.length
}

/** Remove an attachment of either format at once, and any upload of it still in progress. */
export async function deleteStored(db: D1Database, bucket: R2Bucket, user: string, id: string) {
  const r = await row(db, user, id.toLowerCase()).catch(() => null) // the table may not exist yet
  const key = objectKey(user, id.toLowerCase())
  if (r?.state === 'uploading' && r.upload_id) await bucket.resumeMultipartUpload(key, r.upload_id).abort().catch(() => {})
  await bucket.delete(key)
  if (r) await db.prepare('DELETE FROM files WHERE user_id = ? AND id = ?').bind(user, r.id).run()
}

/** Daily: remove what abandoned uploads stored (a closed tab, a lost connection). */
export async function purgeStaleUploads(db: D1Database, bucket: R2Bucket, now = Date.now()) {
  const { results } = await db
    .prepare("SELECT user_id, id, upload_id FROM files WHERE state = 'uploading' AND created_at < ?")
    .bind(now - STALE_UPLOAD_MS)
    .all<Pick<FileRow, 'user_id' | 'id' | 'upload_id'>>()
  for (const r of results) {
    const key = objectKey(r.user_id, r.id)
    if (r.upload_id) await bucket.resumeMultipartUpload(key, r.upload_id).abort().catch(() => {})
    await bucket.delete(key).catch(() => {})
    await db.prepare('DELETE FROM files WHERE user_id = ? AND id = ?').bind(r.user_id, r.id).run()
  }
  return results.length
}

/** Total size of the objects under `prefix` (everything without one), and whether all were counted. */
async function totalSize(bucket: R2Bucket, prefix?: string): Promise<{ bytes: number; partial: boolean }> {
  let bytes = 0
  let cursor: string | undefined
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const list = await bucket.list({ prefix, cursor, limit: 1000 })
    for (const o of list.objects) bytes += o.size
    if (!list.truncated) return { bytes, partial: false }
    cursor = list.cursor
  }
  return { bytes, partial: true }
}

/** GET /storage: what this user's attachments take (and their limit), and the whole bucket, for the meter. */
export async function storageInfo(db: D1Database, bucket: R2Bucket, user: string, limit: number | null): Promise<StorageInfo> {
  const [mine, all] = await Promise.all([countUsage(db, bucket, user, Date.now()), totalSize(bucket)])
  const versions = await revisionBytes(db, user)
  return { used: mine.bytes, bucket: all.bytes, freeTier: R2_FREE_TIER_BYTES, partial: mine.partial || all.partial, limit, versions }
}
