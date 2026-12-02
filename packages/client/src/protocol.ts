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
  /** Built-in sign-in for this account. Sent by GET /vault to the web app only; ignored by PUT /vault. */
  signIn?: SignInStatus
}

/** Which ways to sign in an account has set up (docs/LOGIN-PLAN.md). No secrets: only whether each exists. */
export interface SignInStatus {
  /** The passphrase's sign-in key is saved. */
  passphrase: boolean
  /** The recovery code's sign-in key is saved (made at setup, or with a new recovery code). */
  recovery: boolean
  /** An authenticator app is set up. */
  totp: boolean
  /** This browser is trusted for the account: the passphrase alone signs in here. */
  device: boolean
}

export interface PasskeyRecord {
  id: string // WebAuthn credential id, base64url
  name: string
  salt: string // base64, 32 bytes: the PRF input
  wrappedDek: string // base64(iv || ciphertext)
  createdAt: number
  /** It can sign in (built-in sign-in): the server verified it and keeps its public key. Absent: it only unlocks. */
  signIn?: boolean
}

/**
 * The PRF input of every passkey that signs in: SHA-256("noteflare:prf:signin:v1"), base64. Signing in
 * asks for a discoverable passkey with no list of credentials, which only the single `eval` form of the
 * PRF extension can serve, so the salt is the same for all of them. It is not a secret.
 */
export const SIGNIN_PRF_SALT = 'fhDiDxy6zcNSSBshn+Vdevdck4v8lSc3jCZ5A6dDM0Y='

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
  /**
   * Keep the copy this save replaces as an earlier version (see NoteRevisionInfo). Set when the
   * title or text changed; the server keeps at most one every REVISION_SPACING_MS. Ignored on a create.
   */
  keep?: boolean
}

/**
 * Move a note between your notes and your protected notes (web app only, POST /protected/move).
 * The note keeps its id, flags, position and creation time; its content is encrypted again for
 * the side it goes to.
 */
export interface MoveNoteBody {
  id: string
  /** Where it goes. */
  to: 'protected' | 'notes'
  /** The version the app has on the side it leaves. */
  baseVersion: number
  /** Its content for the side it goes to: additional data `protected:<id>`, or `note:<id>` for your notes. */
  ciphertext: string
  iv: string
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
  /** Where public links point (`https://<SHARE_HOST>`); absent when links use this origin. */
  shareOrigin?: string
  /** An iCloud link to the owner's ready-made iPhone Shortcut for saving links (IOS_SHORTCUT_URL); absent when unset. */
  iosShortcutUrl?: string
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

// ---------------------------------------------------------------- earlier versions (web app only)

/** The server keeps at most one earlier version of a note per this long (by its own clock). */
export const REVISION_SPACING_MS = 5 * 60 * 1000

/**
 * An earlier version of a note: the note's ciphertext as it was before a save replaced it, under
 * the same additional data. Routes: GET/POST/DELETE `{note}/revisions`, GET/DELETE `{note}/revisions/:version`,
 * where `{note}` is `/notes/:id`, `/protected/:id` or `/spaces/:id/items/:item`.
 */
export interface NoteRevisionInfo {
  /** The note version this copy holds; also its id. */
  version: number
  /** When this content was last saved (the note's `updatedAt` then). */
  savedAt: number
  /** When it was kept (the server's clock). */
  keptAt: number
  /** Bytes it takes (ciphertext and iv). */
  size: number
  /** Shared notebooks: who saved this content. */
  savedBy?: string
  /** Shared notebooks: the key version it is encrypted under. */
  keyVersion?: number
}

export interface NoteRevision extends NoteRevisionInfo {
  ciphertext: string
  iv: string
}

/** POST `{note}/revisions`: keep the note as it is now, at this version. */
export interface KeepRevisionBody {
  version: number
}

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
  /** Bytes this user's attachments use (both formats, thumbnails included, and files they added to shared notebooks). */
  used: number
  /** Everything in the bucket: all users' attachments and the daily backups. */
  bucket: number
  /** What Cloudflare's free tier includes, for the meter. */
  freeTier: number
  /** True when there were too many objects to count them all; the numbers are then too low. */
  partial: boolean
  /** The most each person may store (MAX_STORAGE_MB_PER_USER), in bytes; null when there's no limit. */
  limit: number | null
  /** Bytes of this person's earlier versions of notes, counted toward `limit` beside `used`. */
  versions: number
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
  /** The page's preview image (og:image), base64, when asked for; the app makes a smaller copy and encrypts it. */
  image?: { type: string; data: string }
  /** The page's HTML (at most 1 MB), when asked for: the app keeps a cleaned-up, encrypted copy. */
  page?: string
}

// ---------------------------------------------------------------- shared links

/** A read-only link to a snapshot of one note. The key is only in the link's #fragment. */
export interface ShareInfo {
  id: string // base64url, 22 chars
  noteId: string
  expiresAt: number | null
  createdAt: number
  /** Times the page decrypted it (bots that only fetch the page don't count). */
  views: number
  lastViewAt: number | null
  /** The link's key under the data key, so the owner can copy the link again (absent on older links and password links). */
  ownerKey?: string
  /** Set when a password makes the link key; the link then carries no key. */
  kdf?: ShareKdf
  /** The password under the data key, AAD "sharepass:<id>", so the owner can copy link and password together. */
  ownerPassword?: string
  /** When Update link last replaced the snapshot. */
  updatedAt?: number
  /** How many pictures the link shows. */
  files?: number
}

export interface CreateShareBody {
  id: string
  noteId: string
  ciphertext: string // base64, AES-GCM of {title, body}, AAD "share:<id>"
  iv: string // base64
  /** Days until it stops working; null = never. */
  days: 1 | 7 | 30 | null
  /** base64(iv || AES-GCM(data key, link key)), AAD "sharekey:<id>". Optional. */
  ownerKey?: string
  /** A password makes the link key: the link carries no key, the page asks for the password. */
  kdf?: ShareKdf
  /** base64(iv || AES-GCM(data key, password)), AAD "sharepass:<id>". Optional. */
  ownerPassword?: string
  /** Ids of the stored pictures the snapshot shows (their keys are inside it). At most MAX_SHARE_FILES. */
  files?: string[]
}

/** PUT /shares/:id ("Update link"): a new snapshot under the same address and key. */
export interface ReplaceShareBody {
  ciphertext: string
  iv: string
  files?: string[]
}

/** A change to a link: a new expiry (null = never) and, for a file link, a new download limit. */
export interface UpdateShareBody {
  expiresAt?: number | null
  maxDownloads?: number | null
}

/** One visit to a shared link. No IP address is kept. */
export interface ShareEvent {
  at: number
  kind: 'view' | 'download'
  /** Two-letter country code from Cloudflare, when known. */
  country: string | null
  /** Browser family: Chrome, Safari, Firefox, Edge, Opera, Bot or Other. */
  browser: string | null
}

// ---------------------------------------------------------------- file share links

/** The link key when a password protects a file link: PBKDF2-SHA256 over the password. */
export interface ShareKdf {
  name: 'PBKDF2-SHA256'
  salt: string // base64, 16 bytes
  iterations: number
}

/** POST /file-shares: a public link to one file (attachment format v2). */
export interface CreateFileShareBody {
  /** 11 characters of base64url, chosen by the browser. */
  id: string
  fileId: string
  /** The file key under the link key: base64(iv || AES-GCM), AAD "fileshare:<id>". */
  key: string
  /** The link key under the data key (see ShareInfo.ownerKey). Absent for a password link. */
  ownerKey?: string
  /** A note to the recipient: base64(iv || AES-GCM(link key, UTF-8)), AAD "fileshare:<id>:message". */
  message?: string
  /** Set when the link key comes from a password; the link then carries no key. */
  kdf?: ShareKdf
  /** The password under the data key, AAD "sharepass:<id>". Optional. */
  ownerPassword?: string
  expiresAt: number | null
  maxDownloads: number | null
}

export interface FileShareInfo {
  id: string
  fileId: string
  expiresAt: number | null
  maxDownloads: number | null
  downloads: number
  views: number
  lastDownloadAt: number | null
  lastViewAt: number | null
  createdAt: number
  password: boolean
  ownerKey?: string
  /** The password under the data key, AAD "sharepass:<id>" (see ShareInfo.ownerPassword). */
  ownerPassword?: string
}

/** GET /f/:id/info: what the public page needs to show and decrypt the file. */
export interface PublicFileShare {
  fileId: string
  key: string
  /** The file's encrypted header (name, type, size), under the file key. */
  header: string
  message?: string
  kdf?: ShareKdf
  /** Encrypted size in bytes. */
  size: number
  expiresAt: number | null
  /** Downloads left before the limit; null without one. */
  downloadsLeft: number | null
}

export const MAX_FILE_SHARES_PER_USER = 500
export const FILE_SHARE_ID_RE = /^[A-Za-z0-9_-]{11}$/
/** PBKDF2 rounds for a password link (OWASP's figure for SHA-256). */
export const SHARE_PBKDF2_ITERATIONS = 600_000
/** Most downloads a file link can allow, short of unlimited. */
export const MAX_SHARE_DOWNLOADS = 10_000

/** What the public share endpoint returns: ciphertext only. */
export interface SharedNote {
  ciphertext: string
  iv: string
  expiresAt: number | null
  /** A password link: the page makes the key from the password with these. */
  kdf?: ShareKdf
}

/** Pictures a note link may show (docs/PLAN.md section 19g): pictures only, each at most this large. */
export const MAX_SHARE_FILES = 30
export const MAX_SHARE_FILE_BYTES = 25 * 1024 * 1024

export const SHARE_DAYS = [1, 7, 30, null] as const
export const MAX_SHARES_PER_USER = 200
/** A shared link's id: 11 characters; links made before v0.9 have 22. */
export const SHARE_ID_RE = /^(?:[A-Za-z0-9_-]{11}|[A-Za-z0-9_-]{22})$/

// ---------------------------------------------------------------- shared notebooks (spaces)

/** Your identity key as stored: the public half, and the private half under your data key. */
export interface MyKey {
  publicKey: string
  wrappedPrivate: string
}

/** Someone else's public key, to share with them. */
export interface UserKey {
  email: string
  publicKey: string
}

export type SpaceRole = 'owner' | 'editor' | 'viewer'

export interface SpaceMember {
  email: string
  role: SpaceRole
  addedBy: string
  addedAt: number
}

/** A shared notebook you belong to, with its key wrapped for you. */
export interface SpaceInfo {
  id: string
  /** Its name, color and icon, under the space key: base64(iv || AES-GCM), AAD "space:<id>:meta". */
  meta: string
  keyVersion: number
  /** The current space key, wrapped for your public key (see keys.ts). */
  wrappedKey: string
  role: SpaceRole
  owner: string
  members: SpaceMember[]
  /** A member left: the owner's app should move the space to a new key. */
  rotateNeeded: boolean
  createdAt: number
}

export interface CreateSpaceBody {
  id: string
  meta: string
  /** The new space key (version 1), wrapped for your own public key. */
  wrappedKey: string
}

export interface AddMemberBody {
  email: string
  role: 'editor' | 'viewer'
  /** The current space key wrapped for their public key. */
  wrappedKey: string
  keyVersion: number
}

/**
 * Move a space to a new key, removing members at the same time. `keys` must cover every member
 * who stays (you included); `previous` is the old key sealed under the new one, so items not yet
 * re-encrypted stay readable: base64(iv || AES-GCM), AAD "space:<id>:prev:<old version>".
 */
export interface RotateSpaceBody {
  keyVersion: number
  meta: string
  previous: string
  keys: { email: string; wrappedKey: string }[]
  remove?: string[]
}

/** One version's key, sealed under the next version's. */
export interface SpaceKeyLink {
  version: number
  sealed: string
}

/** A shared note in a backup: still encrypted, under the space key of `keyVersion`. */
export interface BackupSpaceItem {
  id: string
  ciphertext: string
  iv: string
  keyVersion: number
  createdAt: number
  updatedAt: number
}

/** One shared notebook in a backup: everything needed to read it again, nothing in the clear. */
export interface BackupSpace {
  id: string
  /** Its name, color and icon, under the current key. */
  meta: string
  keyVersion: number
  /** The current key, wrapped for the backup's owner (`spacesFor`). */
  wrappedKey: string
  /** Older keys, each sealed under the next. */
  chain: SpaceKeyLink[]
  /** Its notes outside the trash. */
  items: BackupSpaceItem[]
}

/**
 * Your shared notebooks for a backup (GET /backup/spaces, and the daily backup). The identity
 * key's private half is wrapped by the data key, so the backup's passphrase opens all of it.
 */
export interface SpacesBackup {
  /** Whose: space keys are wrapped for this address. */
  spacesFor: string
  identity: { publicKey: string; wrappedPrivate: string }
  spaces: BackupSpace[]
}

/** A shared note as stored, with your own pin, archive and order. */
export interface SpaceItem {
  id: string
  ciphertext: string
  iv: string
  trashedAt: number | null
  version: number
  keyVersion: number
  createdAt: number
  updatedAt: number
  updatedBy: string
  pinned: boolean
  archived: boolean
  position: number
}

export interface PutSpaceItemBody {
  ciphertext: string
  iv: string
  /** The space key version it is encrypted under: always the current one. */
  keyVersion: number
  baseVersion: number
  trashedAt: number | null
  /** As on PutNoteBody: keep the copy this save replaces as an earlier version. */
  keep?: boolean
}

export interface SpaceItemFlags {
  pinned: boolean
  archived: boolean
  position: number
}

export const MAX_SPACES_PER_USER = 50
export const MAX_SPACE_MEMBERS = 50
export const MAX_SPACE_INVITES = 50

/**
 * Someone the owner of a shared notebook invited before they had set up NoteFlare (web app only).
 * `ready` once they have an identity key: the owner's app can then add them as a member.
 */
export interface SpaceInvite {
  spaceId: string
  email: string
  role: 'editor' | 'viewer'
  invitedBy: string
  createdAt: number
  ready: boolean
}
