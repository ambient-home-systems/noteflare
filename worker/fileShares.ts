/**
 * Public links to one file: /f/<id>#<key>, served on the share hostname.
 *
 * The browser makes a random link key, wraps the file's own key under it (format v2 gives every
 * file one) and sends only the wrapped key; the link key stays in the #fragment, or comes from a
 * password. Nothing is uploaded again. The page at /f/<id> (fileSharePage.ts) fetches the
 * wrapped key and the file's encrypted header, decrypts them, and on Download:
 *
 *   POST /f/<id>/start   counts the download, enforcing the limit and the expiry in one
 *                        statement, and answers with a ticket good for a few hours;
 *   GET  /f/<id>/data    with that ticket, streams the encrypted file (Range works), so a
 *                        resumed download isn't counted twice and can't get around the limit.
 *
 * Views are counted when the page asks for the link (a link-preview bot that only loads the
 * page isn't). Each view and download is logged with its country and browser family; no IP.
 */
import {
  FILE_SHARE_ID_RE,
  MAX_FILE_SHARES_PER_USER,
  MAX_SHARE_DOWNLOADS,
  type CreateFileShareBody,
  type FileShareInfo,
  type PublicFileShare,
  type ShareEvent,
  type ShareKdf,
  type UpdateShareBody,
} from '../shared/types'
import { objectKey, parseRange } from './files'

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/
const TICKET_RE = /^[A-Za-z0-9_-]{32}$/
/** How long a started download may take, resumes included. */
export const TICKET_MS = 6 * 60 * 60 * 1000
/** The longest a link can be set to last: a year. */
const MAX_LIFETIME_MS = 366 * 24 * 60 * 60 * 1000
const MAX_MESSAGE_B64 = 4000
const MAX_EVENTS = 200

export interface FileShareRow {
  id: string
  user_id: string
  file_id: string
  wrapped_key: string
  owner_key: string | null
  message: string | null
  kdf: string | null
  /** The password under the owner's data key (docs/PLAN.md section 19b). */
  owner_password?: string | null
  expires_at: number | null
  max_downloads: number | null
  downloads: number
  views: number
  last_download_at: number | null
  last_view_at: number | null
  created_at: number
}

export type Result = { status: 200 | 201 | 204 | 400 | 403 | 404 | 409 | 410 | 416; body: unknown }
const fail = (status: Result['status'], error: string, message?: string): Result => ({ status, body: { error, ...(message && { message }) } })

export const toFileShareInfo = (r: FileShareRow): FileShareInfo => ({
  id: r.id,
  fileId: r.file_id,
  expiresAt: r.expires_at,
  maxDownloads: r.max_downloads,
  downloads: r.downloads,
  views: r.views,
  lastDownloadAt: r.last_download_at,
  lastViewAt: r.last_view_at,
  createdAt: r.created_at,
  password: !!r.kdf,
  ...(r.owner_key && { ownerKey: r.owner_key }),
  ...(r.owner_password && { ownerPassword: r.owner_password }),
})

const isB64 = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && B64_RE.test(v)

function validExpiry(v: unknown, now: number): v is number | null {
  return v === null || (Number.isSafeInteger(v) && (v as number) > now && (v as number) <= now + MAX_LIFETIME_MS)
}
const validLimit = (v: unknown): v is number | null => v === null || (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_SHARE_DOWNLOADS)

export function validKdf(v: unknown): v is ShareKdf {
  const k = v as Partial<ShareKdf> | null
  return !!k && k.name === 'PBKDF2-SHA256' && isB64(k.salt, 32) && Number.isInteger(k.iterations) && k.iterations! >= 100_000 && k.iterations! <= 10_000_000
}

/** The browser family from a User-Agent: enough to read a log, too coarse to follow anyone. */
export function browserFamily(ua: string | null | undefined): string | null {
  if (!ua) return null
  if (/bot|crawl|spider|preview|facebookexternalhit|slack|discord|whatsapp|telegram/i.test(ua)) return 'Bot'
  if (/Edg\//.test(ua)) return 'Edge'
  if (/OPR\/|Opera/.test(ua)) return 'Opera'
  if (/Firefox\/|FxiOS/.test(ua)) return 'Firefox'
  if (/Chrome\/|CriOS/.test(ua)) return 'Chrome'
  if (/Safari\//.test(ua)) return 'Safari'
  return 'Other'
}

export interface Visit {
  country: string | null
  browser: string | null
}

async function logEvent(db: D1Database, shareId: string, kind: ShareEvent['kind'], at: number, visit: Visit) {
  await db.prepare('INSERT INTO share_events (share_id, kind, at, country, browser) VALUES (?, ?, ?, ?, ?)').bind(shareId, kind, at, visit.country, visit.browser).run()
}

// ---------------------------------------------------------------- the owner (web app only)

/** POST /file-shares. The file must be a complete v2 file of this user. */
export async function createFileShare(db: D1Database, bucket: R2Bucket, user: string, input: unknown, now = Date.now()): Promise<Result> {
  const b = input as Partial<CreateFileShareBody> | null
  if (
    !b ||
    typeof b.id !== 'string' ||
    !FILE_SHARE_ID_RE.test(b.id) ||
    typeof b.fileId !== 'string' ||
    !ID_RE.test(b.fileId) ||
    !isB64(b.key, 200) ||
    (b.ownerKey !== undefined && !isB64(b.ownerKey, 200)) ||
    (b.message !== undefined && !isB64(b.message, MAX_MESSAGE_B64)) ||
    (b.kdf !== undefined && !validKdf(b.kdf)) ||
    (b.ownerPassword !== undefined && (!b.kdf || !isB64(b.ownerPassword, 1200))) ||
    !validExpiry(b.expiresAt ?? null, now) ||
    !validLimit(b.maxDownloads ?? null)
  ) {
    return fail(400, 'bad_request')
  }
  const fileId = b.fileId.toLowerCase()
  const head = await bucket.head(objectKey(user, fileId))
  if (!head?.customMetadata?.key) return fail(404, 'not_found', 'Only files in the chunked format can be shared by link; upload the file again to share it.')
  const count = await db.prepare('SELECT COUNT(*) AS n FROM file_shares WHERE user_id = ?').bind(user).first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_FILE_SHARES_PER_USER) return fail(409, 'too_many_shares', `Revoke a link first (limit ${MAX_FILE_SHARES_PER_USER}).`)
  const row: FileShareRow = {
    id: b.id,
    user_id: user,
    file_id: fileId,
    wrapped_key: b.key,
    owner_key: b.ownerKey ?? null,
    message: b.message ?? null,
    kdf: b.kdf ? JSON.stringify({ name: b.kdf.name, salt: b.kdf.salt, iterations: b.kdf.iterations }) : null,
    owner_password: b.ownerPassword ?? null,
    expires_at: b.expiresAt ?? null,
    max_downloads: b.maxDownloads ?? null,
    downloads: 0,
    views: 0,
    last_download_at: null,
    last_view_at: null,
    created_at: now,
  }
  const res = await db
    .prepare(
      `INSERT INTO file_shares (id, user_id, file_id, wrapped_key, owner_key, message, kdf, owner_password, expires_at, max_downloads, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    )
    .bind(row.id, user, row.file_id, row.wrapped_key, row.owner_key, row.message, row.kdf, row.owner_password, row.expires_at, row.max_downloads, now)
    .run()
  if (!res.meta.changes) return fail(409, 'conflict')
  return { status: 201, body: toFileShareInfo(row) }
}

/** GET /file-shares: every file link of this user that hasn't expired, newest first. */
export async function listFileShares(db: D1Database, user: string, now = Date.now()): Promise<FileShareInfo[]> {
  const { results } = await db
    .prepare('SELECT * FROM file_shares WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC')
    .bind(user, now)
    .all<FileShareRow>()
  return (results ?? []).map(toFileShareInfo)
}

/** PATCH /file-shares/:id: a new expiry or download limit. */
export async function updateFileShare(db: D1Database, user: string, id: string, input: unknown, now = Date.now()): Promise<Result> {
  const b = input as UpdateShareBody | null
  if (!b || (b.expiresAt !== undefined && !validExpiry(b.expiresAt, now)) || (b.maxDownloads !== undefined && !validLimit(b.maxDownloads))) {
    return fail(400, 'bad_request')
  }
  const row = await db.prepare('SELECT * FROM file_shares WHERE user_id = ? AND id = ?').bind(user, id).first<FileShareRow>()
  if (!row) return fail(404, 'not_found')
  const next = { ...row, ...(b.expiresAt !== undefined && { expires_at: b.expiresAt }), ...(b.maxDownloads !== undefined && { max_downloads: b.maxDownloads }) }
  await db.prepare('UPDATE file_shares SET expires_at = ?, max_downloads = ? WHERE id = ?').bind(next.expires_at, next.max_downloads, id).run()
  return { status: 200, body: toFileShareInfo(next) }
}

/** DELETE /file-shares/:id: the link stops working at once, downloads in progress included. */
export async function revokeFileShare(db: D1Database, user: string, id: string): Promise<boolean> {
  const res = await db.prepare('DELETE FROM file_shares WHERE user_id = ? AND id = ?').bind(user, id).run()
  if (!res.meta.changes) return false
  await db.batch([
    db.prepare('DELETE FROM file_share_tickets WHERE share_id = ?').bind(id),
    db.prepare('DELETE FROM share_events WHERE share_id = ?').bind(id),
  ])
  return true
}

/** Every link to a file goes with the file. */
export async function revokeFileSharesOf(db: D1Database, user: string, fileId: string) {
  const { results } = await db.prepare('SELECT id FROM file_shares WHERE user_id = ? AND file_id = ?').bind(user, fileId).all<{ id: string }>()
  for (const { id } of results ?? []) await revokeFileShare(db, user, id)
}

/** GET /share-events/:id: the latest visits to one of this user's note or file links. */
export async function listShareEvents(db: D1Database, user: string, id: string): Promise<ShareEvent[] | null> {
  const owned = await db
    .prepare('SELECT 1 FROM file_shares WHERE user_id = ? AND id = ? UNION SELECT 1 FROM shares WHERE user_id = ? AND id = ?')
    .bind(user, id, user, id)
    .first()
  if (!owned) return null
  const { results } = await db
    .prepare(`SELECT kind, at, country, browser FROM share_events WHERE share_id = ? ORDER BY at DESC LIMIT ${MAX_EVENTS}`)
    .bind(id)
    .all<ShareEvent>()
  return results ?? []
}

// ---------------------------------------------------------------- the public side

/** Why a link can't be used now, or null when it can. */
function closed(row: Pick<FileShareRow, 'expires_at' | 'max_downloads' | 'downloads'>, now: number): Result | null {
  if (row.expires_at !== null && row.expires_at <= now) return fail(410, 'expired')
  if (row.max_downloads !== null && row.downloads >= row.max_downloads) return fail(410, 'used_up')
  return null
}

/** GET /f/:id/info: what the page needs, counted as a view. */
export async function openFileShare(db: D1Database, bucket: R2Bucket, id: string, visit: Visit, now = Date.now()): Promise<Result> {
  if (!FILE_SHARE_ID_RE.test(id)) return fail(404, 'not_found')
  const row = await db.prepare('SELECT * FROM file_shares WHERE id = ?').bind(id).first<FileShareRow>()
  if (!row) return fail(404, 'not_found')
  const shut = closed(row, now)
  if (shut) return shut
  const head = await bucket.head(objectKey(row.user_id, row.file_id))
  if (!head?.customMetadata?.header) return fail(404, 'not_found')
  await db.prepare('UPDATE file_shares SET views = views + 1, last_view_at = ? WHERE id = ?').bind(now, id).run()
  await logEvent(db, id, 'view', now, visit)
  const body: PublicFileShare = {
    fileId: row.file_id,
    key: row.wrapped_key,
    header: head.customMetadata.header,
    ...(row.message && { message: row.message }),
    ...(row.kdf && { kdf: JSON.parse(row.kdf) as ShareKdf }),
    size: head.size,
    expiresAt: row.expires_at,
    downloadsLeft: row.max_downloads === null ? null : row.max_downloads - row.downloads,
  }
  return { status: 200, body }
}

const newTicket = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_')
}

/**
 * POST /f/:id/start: count a download and hand out a ticket for its bytes. The count, the
 * limit and the expiry are one statement, so two people can't both take the last download.
 */
export async function startDownload(db: D1Database, id: string, visit: Visit, now = Date.now()): Promise<Result> {
  if (!FILE_SHARE_ID_RE.test(id)) return fail(404, 'not_found')
  const counted = await db
    .prepare(
      `UPDATE file_shares SET downloads = downloads + 1, last_download_at = ?
       WHERE id = ? AND (max_downloads IS NULL OR downloads < max_downloads) AND (expires_at IS NULL OR expires_at > ?)
       RETURNING downloads, max_downloads`,
    )
    .bind(now, id, now)
    .first<{ downloads: number; max_downloads: number | null }>()
  if (!counted) {
    const row = await db.prepare('SELECT expires_at, max_downloads, downloads FROM file_shares WHERE id = ?').bind(id).first<FileShareRow>()
    return row ? (closed(row, now) ?? fail(410, 'used_up')) : fail(404, 'not_found')
  }
  const ticket = newTicket()
  await db.prepare('INSERT INTO file_share_tickets (token, share_id, expires_at) VALUES (?, ?, ?)').bind(ticket, id, now + TICKET_MS).run()
  await logEvent(db, id, 'download', now, visit)
  return { status: 200, body: { ticket, downloadsLeft: counted.max_downloads === null ? null : counted.max_downloads - counted.downloads } }
}

/** GET /f/:id/data?t=<ticket>: the encrypted file, whole or a range, for a download already counted. */
export async function shareData(db: D1Database, bucket: R2Bucket, id: string, ticket: string | undefined, range: string | null | undefined, now = Date.now()): Promise<Response | Result> {
  if (!FILE_SHARE_ID_RE.test(id) || !ticket || !TICKET_RE.test(ticket)) return fail(403, 'no_ticket')
  const row = await db
    .prepare(
      `SELECT s.user_id, s.file_id FROM file_share_tickets t JOIN file_shares s ON s.id = t.share_id
       WHERE t.token = ? AND t.share_id = ? AND t.expires_at > ?`,
    )
    .bind(ticket, id, now)
    .first<Pick<FileShareRow, 'user_id' | 'file_id'>>()
  if (!row) return fail(403, 'no_ticket')
  const key = objectKey(row.user_id, row.file_id)
  const head = await bucket.head(key)
  if (!head) return fail(404, 'not_found')
  const wanted = parseRange(range, head.size)
  if (wanted === 'invalid') return fail(416, 'invalid_range')
  const object = await bucket.get(key, wanted ? { range: wanted } : undefined)
  if (!object || !('body' in object)) return fail(404, 'not_found')
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(wanted ? wanted.length : head.size),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }
  if (wanted) headers['Content-Range'] = `bytes ${wanted.offset}-${wanted.offset + wanted.length - 1}/${head.size}`
  return new Response(object.body, { status: wanted ? 206 : 200, headers })
}

/** Daily: expired links and tickets go, and the log of links that are gone. */
export async function purgeFileShares(db: D1Database, now = Date.now()) {
  await db.batch([
    db.prepare('DELETE FROM file_shares WHERE expires_at IS NOT NULL AND expires_at <= ?').bind(now),
    db.prepare('DELETE FROM file_share_tickets WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM share_events WHERE share_id NOT IN (SELECT id FROM file_shares UNION SELECT id FROM shares)'),
  ])
}

export { logEvent }
