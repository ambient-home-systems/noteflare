/**
 * The NoteFlare wire protocol: request/response shapes of the HTTP API.
 * Shared by the Worker, the web app and third-party clients.
 * These fields are all the server ever sees — note content travels only as ciphertext.
 */

export interface KdfParams {
  name: 'argon2id'
  salt: string // base64
  memoryKiB: number
  iterations: number
  parallelism: number
}

export interface VaultRecord {
  kdf: KdfParams
  wrappedDek: string // base64(iv || ciphertext)
  recoveryDek: string // base64(iv || ciphertext)
  version: number
  /** Passkeys that can unlock the vault (WebAuthn PRF). Sent by GET /vault; ignored by PUT /vault. */
  passkeys?: PasskeyRecord[]
}

export interface PasskeyRecord {
  id: string // WebAuthn credential id, base64url
  name: string
  salt: string // base64, 32 bytes: the PRF input
  wrappedDek: string // base64(iv || ciphertext)
  createdAt: number
}

export const MAX_PASSKEYS = 10

export interface EncryptedNote {
  id: string
  ciphertext: string // base64
  iv: string // base64
  pinned: boolean
  archived: boolean
  trashedAt: number | null
  position: number
  version: number
  createdAt: number
  updatedAt: number
}

/** Largest note the server stores: its base64 ciphertext, about 384 KB of text. */
export const MAX_NOTE_CIPHERTEXT = 512 * 1024

export interface PutNoteBody {
  ciphertext: string
  iv: string
  pinned: boolean
  archived: boolean
  trashedAt: number | null
  position: number
  /** Version the client is editing; 0 = new note. */
  baseVersion: number
}

export interface MeResponse {
  email: string
  hasVault: boolean
  /** How this request was authenticated. */
  auth: 'session' | 'token'
  /** What the caller may do: a session or write token can change notes; a read token can only read. */
  scope: TokenScope
  /** True when this deployment has storage for encrypted attachments (an R2 bucket). */
  attachments: boolean
  /** Largest file this deployment takes, before encryption (MAX_UPLOAD_MB). */
  maxUploadBytes: number
}

// ---------------------------------------------------------------- API tokens

export type TokenScope = 'read' | 'write'

/** A personal access token as listed in the web app (the secret itself is shown only once). */
export interface ApiToken {
  id: string
  name: string
  /** First characters of the token, to recognise it, e.g. "nf_3fK9qa". */
  prefix: string
  scope: TokenScope
  createdAt: number
  lastUsedAt: number | null
  expiresAt: number | null
}

export interface CreateTokenBody {
  name: string
  scope: TokenScope
  /** Days until the token stops working; null = never expires. */
  expiresInDays: number | null
}

export interface CreateTokenResponse {
  /** The secret. Shown once; only its SHA-256 hash is stored. */
  token: string
  info: ApiToken
}

export const TOKEN_PREFIX = 'nf_'
export const MAX_TOKENS_PER_USER = 25

export interface BatchNoteItem extends Omit<PutNoteBody, 'baseVersion'> {
  id: string
}

export interface BatchResult {
  /** Notes created (ids that already exist are skipped). */
  created: { id: string; version: number; createdAt: number; updatedAt: number }[]
  skipped: string[]
}

/** Per-request limits for batch import (D1 Free: at most 50 queries per Worker invocation). */
export const BATCH_MAX_NOTES = 40
export const BATCH_MAX_BYTES = 8 * 1024 * 1024

// ---------------------------------------------------------------- attachments

/** Largest file a note can carry, before encryption. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
/** Image types clients show inside a note; any other attachment is only ever offered as a download. */
export const ATTACHMENT_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'] as const

// ---------------------------------------------------------------- files (attachment format v2)

/** Plaintext bytes per encrypted chunk of a file (see fileCrypto.ts). */
export const FILE_CHUNK_BYTES = 4 * 1024 * 1024
/** Bytes per uploaded part: two encrypted chunks. Every part but the last has exactly this size. */
export const FILE_PART_BYTES = 2 * (FILE_CHUNK_BYTES + 16)
/** Largest file when a deployment doesn't set MAX_UPLOAD_MB, before encryption. */
export const DEFAULT_MAX_UPLOAD_BYTES = 250 * 1024 * 1024
/** Video types clients play inside a note, muted and looping; larger ones are downloads. */
export const VIDEO_TYPES = ['video/mp4', 'video/webm'] as const

/** POST /files: start storing an encrypted file. */
export interface CreateFileBody {
  /** A new UUID chosen by the client. */
  id: string
  /** Size of the encrypted file in bytes (see `encryptedSize`). */
  size: number
  /** The file's key, wrapped by the data key (base64). */
  key: string
  /** The encrypted header: name, type, size and chunk size (base64). */
  header: string
}

export interface CreateFileResponse {
  id: string
  /** Bytes per part: send parts 1…`parts`, each this size except the last. */
  partSize: number
  parts: number
}

/** PUT /files/:id/parts/:n answers with the part's tag, which POST /files/:id/complete needs back. */
export interface FilePart {
  n: number
  etag: string
}

export interface CompleteFileBody {
  parts: FilePart[]
}

/** GET /storage: what the attachments use in R2. */
export interface StorageInfo {
  /** Bytes this user's attachments use (both formats, thumbnails included). */
  used: number
  /** Everything in the bucket: all users' attachments and the daily backups. */
  bucket: number
  /** What Cloudflare's free tier includes, for the meter. */
  freeTier: number
  /** True when there were too many objects to count them all; the numbers are then too low. */
  partial: boolean
}

// ---------------------------------------------------------------- bookmarks

/** What POST /api/unfurl says about a page (web app only). */
export interface UnfurlResult {
  /** Where the page ended up, after redirects. */
  url: string
  title?: string
  description?: string
  siteName?: string
  /** The site's icon, base64; the app turns it into a small PNG and encrypts it. */
  icon?: { type: string; data: string }
}

// ---------------------------------------------------------------- shared links

/** A read-only link to a snapshot of one note. The key is only in the link's #fragment. */
export interface ShareInfo {
  id: string // base64url, 22 chars
  noteId: string
  expiresAt: number | null
  createdAt: number
}

export interface CreateShareBody {
  id: string
  noteId: string
  ciphertext: string // base64, AES-GCM of {title, body}, AAD "share:<id>"
  iv: string // base64
  /** Days until it stops working; null = never. */
  days: 1 | 7 | 30 | null
}

/** What the public share endpoint returns: ciphertext only. */
export interface SharedNote {
  ciphertext: string
  iv: string
  expiresAt: number | null
}

export const SHARE_DAYS = [1, 7, 30, null] as const
export const MAX_SHARES_PER_USER = 200
/** A shared link's id: 11 characters; links made before v0.9 have 22. */
export const SHARE_ID_RE = /^(?:[A-Za-z0-9_-]{11}|[A-Za-z0-9_-]{22})$/
