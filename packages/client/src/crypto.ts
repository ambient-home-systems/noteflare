/**
 * End-to-end encryption for notes. Everything here runs in the browser;
 * the server only receives ciphertext and wrapped keys.
 *
 *   passphrase ──Argon2id──► KEK ─┐
 *                                 ├─ AES-GCM wrap ─► wrappedDek  (in D1)
 *   recovery code ──HKDF──► RKEK ─┤                  recoveryDek (in D1)
 *   passkey PRF ────HKDF──► PKEK ─┘                  passkeys.wrappedDek (in D1, one per passkey)
 *
 *   Built-in sign-in (docs/LOGIN-PLAN.md): from the same Argon2id output, and from the recovery code,
 *   HKDF gives a sign-in key each (authKey, recoveryAuthKey). Only their SHA-256 is kept in D1; the
 *   server never sees the passphrase, the Argon2id output, the recovery code or the data key.
 *
 *   DEK (random AES-256-GCM) ──► encrypts each note, AAD = "note:<id>"
 *                            ──► encrypts each attachment, AAD = "blob:<id>"
 */
// hash-wasm (Argon2id) is loaded on first use, so it isn't part of an app's first download.
let argon2: Promise<typeof import('hash-wasm')['argon2id']> | null = null
/** Start loading the key-derivation code early, e.g. while the passphrase is being typed. */
export const preloadKdf = () => (argon2 ??= import('hash-wasm').then((m) => m.argon2id))
import { ATTACHMENT_TYPES, type KdfParams, type VaultRecord } from './protocol.js'

const DEK_AAD = enc('noteflare:dek:v1')
const IV_BYTES = 12

/** Default Argon2id parameters (OWASP: m ≥ 19 MiB, t ≥ 2). */
export const DEFAULT_KDF = { memoryKiB: 64 * 1024, iterations: 3, parallelism: 1 } as const
/** Minimum accepted from the server, to prevent downgrade attacks. */
const MIN_KDF = { memoryKiB: 19 * 1024, iterations: 2 } as const
/** Maximum accepted, so a broken or hostile record can't freeze or crash the device. */
const MAX_KDF = { memoryKiB: 256 * 1024, iterations: 16, parallelism: 4 } as const

export interface NotePayload {
  title: string
  body: string
  color: NoteColor
  labels: string[]
  /** When to remind (ms since epoch); absent = no reminder. */
  reminder?: number
  /**
   * A random id for this reminder (128 bits, base64url), the only thing the server's reminder
   * schedule knows about it (see worker/push.ts). Set with the reminder, removed with it.
   */
  reminderToken?: string
  /** Original creation date (ms) of a note imported from another app. */
  importedCreatedAt?: number
  /** Original last-edit date (ms) of an imported note; dropped on its first edit here. */
  importedUpdatedAt?: number
  /**
   * When the title, text or labels last changed (ms). Unlike the server's `updatedAt`, pinning,
   * archiving or moving a note doesn't change it, so sorting by it doesn't shuffle the board.
   * Absent on notes not edited since it was added: the app then uses the times it has.
   */
  editedAt?: number
  /**
   * What this item is. Absent for a note. `category` holds a category: `title` is its name,
   * `color` its color. Clients show notes only and hide kinds they don't know.
   */
  kind?: string
  /** The id of the category this note is in. */
  category?: string
  /** A category's icon, by name (see CATEGORY_ICONS in the app). */
  icon?: string
  /** A subcategory's parent: the id of a top-level category. */
  parentId?: string
  /** A category's place among its siblings, once they've been put in order by hand; without it, by name. */
  order?: number
  /**
   * `yjs` once a note in a shared notebook has been edited live: its title and body are then kept
   * as a live document (encrypted updates beside the item), and these fields are its text as last
   * saved. Absent for an ordinary note.
   */
  format?: string
  /** For a live note: a fingerprint of the title and body the live document saved, to tell its own saves from other edits. */
  yhash?: string
  /** A bookmark's link and details (kind `bookmark`): `title` is its title, `body` your notes about it. */
  bookmark?: BookmarkFields
  /**
   * Top-level fields this version doesn't know (written by a newer app), kept as they are
   * so saving the note doesn't delete them. Not shown anywhere.
   */
  extra?: Record<string, unknown>
}

export interface BookmarkFields {
  url: string
  description?: string
  /** Saved to read later. */
  unread?: boolean
  siteName?: string
  /** The site's icon: the id of an encrypted file, like an attachment. */
  favicon?: string
  /** The page's preview image (og:image), made smaller: the id of an encrypted file. */
  image?: string
  /** A saved, cleaned-up copy of the page (HTML without scripts or pictures): the id of an encrypted file. */
  copy?: string
  /** When the copy was saved (ms). */
  copiedAt?: number
  /** Keys a newer version added; kept as they are. */
  [key: string]: unknown
}

/** Longest bookmark link accepted. */
export const MAX_BOOKMARK_URL = 4096

/** Fields of the encrypted JSON this version understands; every other key goes to `extra`. */
const KNOWN_FIELDS: ReadonlySet<string> = new Set([
  'title',
  'body',
  'color',
  'labels',
  'reminder',
  'reminderToken',
  'importedCreatedAt',
  'importedUpdatedAt',
  'editedAt',
  'kind',
  'category',
  'icon',
  'parentId',
  'order',
  'format',
  'yhash',
  'bookmark',
])

export const NOTE_COLORS = ['default', 'sand', 'sage', 'sky', 'lilac', 'rose', 'clay', 'slate'] as const
export type NoteColor = (typeof NOTE_COLORS)[number]

// ---------------------------------------------------------------- vault

export interface CreatedVault {
  record: VaultRecord
  dek: CryptoKey
  recoveryCode: string
  /** Sign-in key from the passphrase (base64, 32 bytes): sent once to save its hash, never stored on the device. */
  authKey: string
  /** Sign-in key from the recovery code (base64, 32 bytes). */
  recoveryAuthKey: string
}

export async function createVault(passphrase: string): Promise<CreatedVault> {
  const salt = randomBytes(16)
  const kdf: KdfParams = { name: 'argon2id', salt: toB64(salt), ...DEFAULT_KDF }
  const { kek, authKey } = await deriveKek(passphrase, kdf)

  const recoveryCode = generateRecoveryCode()
  const rkek = await deriveRecoveryKek(recoveryCode)

  const extractableDek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ])
  const record: VaultRecord = {
    kdf,
    wrappedDek: await wrap(extractableDek, kek),
    recoveryDek: await wrap(extractableDek, rkek),
    version: 0,
  }
  // The session uses a non-extractable copy: JS can't read the key bytes back.
  const dek = await unwrap(record.wrappedDek, kek, false)
  return { record, dek, recoveryCode, authKey, recoveryAuthKey: await deriveRecoveryAuthKey(recoveryCode) }
}

export class WrongSecretError extends Error {
  constructor() {
    super('Wrong passphrase or recovery code')
  }
}

export class UnsafeKdfError extends Error {
  constructor() {
    super('Unsafe KDF parameters from server — refusing to unlock')
  }
}

export async function unlockWithPassphrase(record: VaultRecord, passphrase: string, extractable = false) {
  return (await unlockWithPassphraseKeys(record, passphrase, extractable)).dek
}

/** Unlock with the passphrase, and also return its sign-in key from the same Argon2id run. */
export async function unlockWithPassphraseKeys(record: VaultRecord, passphrase: string, extractable = false): Promise<{ dek: CryptoKey; authKey: string }> {
  assertKdf(record.kdf)
  const { kek, authKey } = await deriveKek(passphrase, record.kdf)
  return { dek: await unwrap(record.wrappedDek, kek, extractable), authKey }
}

/**
 * The passphrase's keys, derived before the vault record is at hand (signing in): the sign-in key
 * to send, and the wrapping key, kept inside this object, to open the record the server answers with.
 */
export interface PassphraseKeys {
  readonly kdf: KdfParams
  readonly authKey: string
  /** @internal */
  readonly kek: CryptoKey
}

/**
 * Derive the passphrase's keys for these KDF settings, which may come from a server not yet signed
 * in to: they are checked against the safe bounds first, so a hostile server can't weaken the KDF.
 */
export async function derivePassphraseKeys(passphrase: string, kdf: KdfParams): Promise<PassphraseKeys> {
  assertKdf(kdf)
  const { kek, authKey } = await deriveKek(passphrase, kdf)
  return { kdf: { ...kdf }, authKey, kek }
}

/**
 * Open a record with keys from derivePassphraseKeys. Null when the record's KDF settings aren't the
 * ones the keys were made with (the passphrase changed meanwhile): derive again from the record.
 */
export async function unlockWithKeys(record: VaultRecord, keys: PassphraseKeys, extractable = false): Promise<CryptoKey | null> {
  const a = record.kdf
  const b = keys.kdf
  if (a.name !== b.name || a.salt !== b.salt || a.memoryKiB !== b.memoryKiB || a.iterations !== b.iterations || a.parallelism !== b.parallelism) return null
  return unwrap(record.wrappedDek, keys.kek, extractable)
}

/** The recovery code's sign-in key (base64, 32 bytes). Only computable while the code is at hand. */
export function recoveryAuthKey(code: string): Promise<string> {
  return deriveRecoveryAuthKey(code)
}

export async function unlockWithRecovery(record: VaultRecord, code: string, extractable = false) {
  const rkek = await deriveRecoveryKek(code)
  return unwrap(record.recoveryDek, rkek, extractable)
}

/**
 * Change passphrase: unwrap the DEK (extractable, only inside this function) with
 * the old passphrase or the recovery code, then wrap it with the new passphrase.
 * No note is re-encrypted. The recovery code stays the same.
 */
export async function rewrapVault(
  record: VaultRecord,
  secret: { passphrase: string } | { recoveryCode: string },
  newPassphrase: string,
): Promise<{ record: VaultRecord; dek: CryptoKey; authKey: string; proof: SignInProof }> {
  let dek: CryptoKey
  let proof: SignInProof
  if ('passphrase' in secret) {
    const opened = await unlockWithPassphraseKeys(record, secret.passphrase, true)
    dek = opened.dek
    proof = { currentAuthKey: opened.authKey }
  } else {
    dek = await unlockWithRecovery(record, secret.recoveryCode, true)
    // The code's sign-in key proves it, and saves it on an account that has none yet.
    const key = await deriveRecoveryAuthKey(secret.recoveryCode)
    proof = { currentRecoveryAuthKey: key, recoveryAuthKey: key }
  }

  const kdf: KdfParams = { name: 'argon2id', salt: toB64(randomBytes(16)), ...DEFAULT_KDF }
  const { kek, authKey } = await deriveKek(newPassphrase, kdf)
  const next: VaultRecord = { ...record, kdf, wrappedDek: await wrap(dek, kek) }
  return { record: next, dek: await unwrap(next.wrappedDek, kek, false), authKey, proof }
}

/**
 * What a vault update sends besides the record, to prove it's the owner (once the account has sign-in
 * keys) and to save the keys that go with the new record. All base64, 32 bytes.
 */
export interface SignInProof {
  currentAuthKey?: string
  currentRecoveryAuthKey?: string
  /** The recovery code's sign-in key, when the update holds the code (recovering), or a new code. */
  recoveryAuthKey?: string
}

/**
 * A new recovery code: unwrap the DEK with the passphrase (extractable, only inside this function)
 * and wrap it under a key from a fresh code. The passphrase's copy is unchanged and no note is
 * re-encrypted. Once the returned record is saved, the old code no longer opens it (an older copy of
 * the record, in a backup made before, still opens with the old code).
 */
export async function newRecoveryCode(
  record: VaultRecord,
  passphrase: string,
): Promise<{ record: VaultRecord; recoveryCode: string; authKey: string; recoveryAuthKey: string }> {
  const { dek, authKey } = await unlockWithPassphraseKeys(record, passphrase, true)
  const recoveryCode = generateRecoveryCode()
  const rkek = await deriveRecoveryKek(recoveryCode)
  return { record: { ...record, recoveryDek: await wrap(dek, rkek) }, recoveryCode, authKey, recoveryAuthKey: await deriveRecoveryAuthKey(recoveryCode) }
}

// ---------------------------------------------------------------- passkeys

/** Random PRF input for a new passkey (stored with it, not secret). */
export const newPasskeySalt = () => toB64(randomBytes(32))

/**
 * Wrap the data key for a passkey. `dek` must be extractable (from unlockWithPassphrase
 * with `extractable = true`); `prfOutput` is the passkey's PRF result for its salt.
 */
export async function wrapDekForPasskey(dek: CryptoKey, prfOutput: BufferSource, credentialId: string): Promise<string> {
  return wrap(dek, await derivePasskeyKek(prfOutput, credentialId))
}

/** Unwrap the data key with a passkey's PRF output. Wrong output → WrongSecretError. */
export async function unlockWithPasskey(wrappedDek: string, prfOutput: BufferSource, credentialId: string, extractable = false) {
  return unwrap(wrappedDek, await derivePasskeyKek(prfOutput, credentialId), extractable)
}

async function derivePasskeyKek(prfOutput: BufferSource, credentialId: string): Promise<CryptoKey> {
  if (prfOutput.byteLength < 32) throw new WrongSecretError()
  const ikm = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc('noteflare:passkey:v1'), info: enc(credentialId) },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  )
}

// ---------------------------------------------------------------- notes

export function encryptNote(dek: CryptoKey, id: string, payload: NotePayload) {
  return encryptPayload(dek, `note:${id}`, payload)
}

/** A note's payload under any key and additional data: your own notes use `note:<id>`, shared ones `space:<spaceId>:item:<id>`. */
export async function encryptPayload(key: CryptoKey, aad: string, payload: NotePayload) {
  const iv = randomBytes(IV_BYTES)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(aad) }, key, enc(JSON.stringify(plaintext(payload))))
  return { ciphertext: toB64(new Uint8Array(ct)), iv: toB64(iv) }
}

/**
 * The length of the base64 ciphertext encryptNote makes for this payload, without encrypting:
 * the JSON's UTF-8 bytes plus the 16-byte GCM tag, in base64. Compare with MAX_NOTE_CIPHERTEXT.
 */
export function noteCiphertextLength(payload: NotePayload): number {
  return Math.ceil((enc(JSON.stringify(plaintext(payload))).length + 16) / 3) * 4
}

export function decryptNote(dek: CryptoKey, id: string, ciphertext: string, iv: string): Promise<NotePayload> {
  return decryptPayload(dek, `note:${id}`, ciphertext, iv)
}

export async function decryptPayload(key: CryptoKey, aad: string, ciphertext: string, iv: string): Promise<NotePayload> {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: enc(aad) }, key, fromB64(ciphertext))
  const raw = JSON.parse(new TextDecoder().decode(pt)) as Partial<NotePayload> & Record<string, unknown>
  const extra = Object.fromEntries(Object.entries(raw).filter(([k]) => !KNOWN_FIELDS.has(k)))
  return {
    title: typeof raw.title === 'string' ? raw.title : '',
    body: typeof raw.body === 'string' ? raw.body : '',
    color: NOTE_COLORS.includes(raw.color as NoteColor) ? (raw.color as NoteColor) : 'default',
    labels: Array.isArray(raw.labels) ? raw.labels.filter((l) => typeof l === 'string') : [],
    ...dateField('reminder', raw.reminder),
    ...tokenField(raw.reminderToken),
    ...dateField('importedCreatedAt', raw.importedCreatedAt),
    ...dateField('importedUpdatedAt', raw.importedUpdatedAt),
    ...dateField('editedAt', raw.editedAt),
    ...textField('kind', raw.kind, 32),
    ...textField('category', raw.category, 64),
    ...textField('icon', raw.icon, 32),
    ...textField('parentId', raw.parentId, 64),
    ...orderField(raw.order),
    ...textField('format', raw.format, 16),
    ...textField('yhash', raw.yhash, 32),
    ...bookmarkField(raw.bookmark),
    ...extraField(extra),
  }
}

/** Plaintext of a note: the optional fields only when set. */
export function notePayload(n: NotePayload): NotePayload {
  return {
    title: n.title,
    body: n.body,
    color: n.color,
    labels: n.labels,
    ...dateField('reminder', n.reminder),
    ...tokenField(n.reminderToken),
    ...dateField('importedCreatedAt', n.importedCreatedAt),
    ...dateField('importedUpdatedAt', n.importedUpdatedAt),
    ...dateField('editedAt', n.editedAt),
    ...textField('kind', n.kind, 32),
    ...textField('category', n.category, 64),
    ...textField('icon', n.icon, 32),
    ...textField('parentId', n.parentId, 64),
    ...orderField(n.order),
    ...textField('format', n.format, 16),
    ...textField('yhash', n.yhash, 32),
    ...bookmarkField(n.bookmark),
    ...extraField(n.extra),
  }
}

/** The JSON that is encrypted: unknown fields at the top level again, known fields winning a name clash. */
function plaintext({ extra, ...known }: NotePayload): Record<string, unknown> {
  return extra ? { ...extra, ...known } : known
}

function extraField(extra: Record<string, unknown> | undefined): { extra?: Record<string, unknown> } {
  return extra && Object.keys(extra).length ? { extra } : {}
}

/** True when a note's title, text or labels differ: the edits that move `editedAt`. */
export function textEdited(a: Pick<NotePayload, 'title' | 'body' | 'labels'>, b: typeof a): boolean {
  return a.title !== b.title || a.body !== b.body || a.labels.join('\u0000') !== b.labels.join('\u0000')
}

/** The dates to show for a note: the original ones for an imported note. */
export function noteDates(n: NotePayload & { createdAt: number; updatedAt: number }): { createdAt: number; updatedAt: number } {
  return { createdAt: n.importedCreatedAt ?? n.createdAt, updatedAt: n.importedUpdatedAt ?? n.updatedAt }
}

/** A bookmark object with a usable link; its known fields checked, other keys kept. */
function bookmarkField(v: unknown): { bookmark?: BookmarkFields } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const { url, description, unread, siteName, favicon, ...rest } = v as Record<string, unknown>
  if (typeof url !== 'string' || !url || url.length > MAX_BOOKMARK_URL) return {}
  return {
    bookmark: {
      ...rest,
      url,
      ...textField('description', description, 2000),
      ...(unread === true && { unread: true }),
      ...textField('siteName', siteName, 200),
      ...textField('favicon', favicon, 64),
    },
  }
}

/** A short optional string: only when set and not too long. */
function textField<K extends string>(key: K, v: unknown, max: number): { [P in K]?: string } {
  return typeof v === 'string' && v && v.length <= max ? ({ [key]: v } as { [P in K]?: string }) : {}
}

function orderField(v: unknown): { order?: number } {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e9 ? { order: v } : {}
}

/** A new reminder token: 16 random bytes as 22 base64url characters. */
export function newReminderToken(): string {
  return toB64(randomBytes(16)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A reminder token: 22 base64url characters (16 random bytes). */
function tokenField(v: unknown): { reminderToken?: string } {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v) ? { reminderToken: v } : {}
}

function dateField<K extends string>(key: K, v: unknown): { [P in K]?: number } {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? ({ [key]: v } as { [P in K]?: number }) : {}
}

// ---------------------------------------------------------------- internals

/** HKDF salts of the sign-in keys. Changing one locks every account out of signing in. */
const AUTH_KEY_SALT = 'noteflare:auth:v1'
const RECOVERY_AUTH_KEY_SALT = 'noteflare:recovery-auth:v1'

/**
 * One Argon2id run gives both keys: the key that wraps the data key (the Argon2id output itself, as
 * it always was) and the sign-in key, HKDF-SHA256 of it. The raw output is overwritten before returning.
 */
async function deriveKek(passphrase: string, kdf: KdfParams): Promise<{ kek: CryptoKey; authKey: string }> {
  const argon2id = await preloadKdf()
  const raw = (await argon2id({
    password: passphrase.normalize('NFKC'),
    salt: fromB64(kdf.salt),
    memorySize: kdf.memoryKiB,
    iterations: kdf.iterations,
    parallelism: kdf.parallelism,
    hashLength: 32,
    outputType: 'binary',
  })) as Uint8Array<ArrayBuffer>
  try {
    const kek = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['wrapKey', 'unwrapKey'])
    const ikm = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits'])
    return { kek, authKey: await hkdfKey(ikm, AUTH_KEY_SALT) }
  } finally {
    raw.fill(0)
  }
}

async function deriveRecoveryAuthKey(code: string): Promise<string> {
  const ikm = await crypto.subtle.importKey('raw', enc(normalizeRecoveryCode(code)), 'HKDF', false, ['deriveBits'])
  return hkdfKey(ikm, RECOVERY_AUTH_KEY_SALT)
}

async function hkdfKey(ikm: CryptoKey, salt: string): Promise<string> {
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc(salt), info: new Uint8Array() }, ikm, 256))
  try {
    return toB64(bits)
  } finally {
    bits.fill(0)
  }
}

async function deriveRecoveryKek(code: string): Promise<CryptoKey> {
  const normalized = normalizeRecoveryCode(code)
  const ikm = await crypto.subtle.importKey('raw', enc(normalized), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc('noteflare:recovery:v1'), info: new Uint8Array() },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  )
}

async function wrap(key: CryptoKey, kek: CryptoKey): Promise<string> {
  const iv = randomBytes(IV_BYTES)
  const ct = await crypto.subtle.wrapKey('raw', key, kek, { name: 'AES-GCM', iv, additionalData: DEK_AAD })
  return toB64(concat(iv, new Uint8Array(ct)))
}

async function unwrap(wrapped: string, kek: CryptoKey, extractable: boolean): Promise<CryptoKey> {
  const bytes = fromB64(wrapped)
  try {
    return await crypto.subtle.unwrapKey(
      'raw',
      bytes.slice(IV_BYTES),
      kek,
      { name: 'AES-GCM', iv: bytes.slice(0, IV_BYTES), additionalData: DEK_AAD },
      { name: 'AES-GCM', length: 256 },
      extractable,
      ['encrypt', 'decrypt'],
    )
  } catch {
    throw new WrongSecretError()
  }
}

function assertKdf(kdf: KdfParams) {
  if (
    kdf.name !== 'argon2id' ||
    !Number.isInteger(kdf.memoryKiB) ||
    !Number.isInteger(kdf.iterations) ||
    !Number.isInteger(kdf.parallelism) ||
    kdf.memoryKiB < MIN_KDF.memoryKiB ||
    kdf.memoryKiB > MAX_KDF.memoryKiB ||
    kdf.iterations < MIN_KDF.iterations ||
    kdf.iterations > MAX_KDF.iterations ||
    kdf.parallelism < 1 ||
    kdf.parallelism > MAX_KDF.parallelism ||
    fromB64(kdf.salt).length < 16
  ) {
    throw new UnsafeKdfError()
  }
}

// Crockford base32 without look-alike characters (I, L, O, U). 25 chars ≈ 125 bits.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function generateRecoveryCode(): string {
  const bytes = randomBytes(25)
  const chars = Array.from(bytes, (b) => B32[b & 31])
  return chars.join('').match(/.{5}/g)!.join('-')
}

export function normalizeRecoveryCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
}

// ---------------------------------------------------------------- attachments

/** What a non-image file carries inside its ciphertext. */
export interface AttachmentFile {
  /** The file's own name, e.g. "report.pdf". */
  name: string
  /** The MIME type the uploader declared. Never use it to display the bytes in the app's origin. */
  type: string
}

const MAX_FILE_NAME = 255

/**
 * Encrypt an attachment for upload. The result is `iv || AES-GCM(plaintext)` with AAD
 * "blob:<id>", so the server learns neither the content, the file type nor the file name
 * and cannot hand back one attachment in place of another. The plaintext is
 *
 *   image:  type-length (1 byte, never 0) || type || bytes
 *   file:   0x00 || header-length (2 bytes, big endian) || JSON {"name","type"} || bytes
 *
 * Pass `name` to store a file; without it the image layout is used.
 */
export async function encryptBlob(dek: CryptoKey, id: string, bytes: Uint8Array, type: string, name?: string): Promise<Uint8Array<ArrayBuffer>> {
  let head: Uint8Array
  if (name === undefined) {
    const typeBytes = enc(type)
    if (!typeBytes.length || typeBytes.length > 255) throw new Error('Attachment type is empty or too long')
    head = concat(new Uint8Array([typeBytes.length]), typeBytes)
  } else {
    const meta: AttachmentFile = { name: name.slice(0, MAX_FILE_NAME), type: type.slice(0, 255) }
    const header = enc(JSON.stringify(meta))
    head = concat(new Uint8Array([0, header.length >> 8, header.length & 0xff]), header)
  }
  const iv = randomBytes(IV_BYTES)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(`blob:${id}`) }, dek, concat(head, bytes))
  return concat(iv, new Uint8Array(ct))
}

/**
 * Decrypt an attachment. `type` is an image type clients accept, or
 * "application/octet-stream" for everything else; `file` is set for a stored file.
 */
export async function decryptBlob(
  dek: CryptoKey,
  id: string,
  data: Uint8Array,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: string; file?: AttachmentFile }> {
  if (data.length <= IV_BYTES) throw new Error('Attachment is empty')
  const pt = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: data.slice(0, IV_BYTES), additionalData: enc(`blob:${id}`) },
      dek,
      data.slice(IV_BYTES),
    ),
  )
  const typeLength = pt[0] ?? 0
  if (typeLength === 0) {
    if (pt.length < 3) throw new Error('Attachment is damaged')
    const end = 3 + ((pt[1] << 8) | pt[2])
    if (end > pt.length) throw new Error('Attachment is damaged')
    const meta: unknown = JSON.parse(new TextDecoder().decode(pt.subarray(3, end)))
    const field = (key: string) => {
      const value = (meta as Record<string, unknown> | null)?.[key]
      return typeof value === 'string' ? value : ''
    }
    return { bytes: pt.slice(end), type: 'application/octet-stream', file: { name: field('name').slice(0, MAX_FILE_NAME), type: field('type') } }
  }
  const type = new TextDecoder().decode(pt.subarray(1, 1 + typeLength))
  return {
    bytes: pt.slice(1 + typeLength),
    type: (ATTACHMENT_TYPES as readonly string[]).includes(type) ? type : 'application/octet-stream',
  }
}

function randomBytes(n: number) {
  return crypto.getRandomValues(new Uint8Array(n))
}

function enc(s: string) {
  return new TextEncoder().encode(s)
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

export function toB64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

export function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
