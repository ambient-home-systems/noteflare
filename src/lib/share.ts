/**
 * Shared links: a read-only snapshot of one note. The snapshot is encrypted here; only the
 * ciphertext is uploaded. worker/shares.ts serves the page that decrypts it, with the same format.
 *
 *   link key   16 random bytes, base64url in the link's #fragment (browsers never send it), or made
 *              from a password with PBKDF2-SHA256 (then the link carries no key: docs/PLAN.md 19c)
 *   snapshot   AES-GCM(link key, JSON {title, body, sharedAt, files?}), AAD "share:<id>"
 *   files      for each picture the link shows (19g): its file id → its file key (base64). Inside the
 *              snapshot, so the file keys are under the link key; the server only learns the ids
 *   ownerKey   the link key under the data key, AAD "sharekey:<id>", to copy or update the link later
 *   ownerPassword  the password under the data key, AAD "sharepass:<id>" (19b), for a password link
 *
 * "Update link" (19f) seals the note as it is now under the same id and key: the address sent keeps working.
 */
import { SHARE_PBKDF2_ITERATIONS, type CreateShareBody, type ShareInfo, type ShareKdf } from '../../shared/types'
import { api, ApiError } from './api'
import { fromB64 as fromStdB64, toB64 as b64 } from './crypto'
import { openOwnerKey, openOwnerPassword, passwordKey, sealOwnerKey, sealOwnerPassword } from './fileShare'

type Days = CreateShareBody['days']

// toB64 encodes in chunks: a note's ciphertext is too large to spread into one call.
const b64url = (b: Uint8Array) => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
/** Standard or URL-safe base64, padded or not. */
const fromB64 = (s: string) => fromStdB64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))
const aad = (id: string) => new TextEncoder().encode(`share:${id}`)

/** What a link shows. */
export interface ShareSnapshot {
  title: string
  body: string
  /** When the snapshot was taken (absent in links made before it was kept). */
  sharedAt?: number
  /** Pictures the link shows: file id → file key, base64. */
  files?: Record<string, string>
}

/** What opens a link: its key (base64url, from the link), or a password with the link's PBKDF2 settings. */
export type ShareSecret = { key: string } | { password: string; kdf: ShareKdf }

export interface SealedShare {
  /** What is sent to the server. */
  body: CreateShareBody
  /** The key, base64url; only ever in the link. Absent for a password link. */
  key?: string
}

export interface ShareOptions {
  /** A password makes the key; the link then carries none and the page asks for it. */
  password?: string
  /** PBKDF2 rounds for the password (tests make it small). */
  iterations?: number
  /** Pictures to show: file id → file key (base64). */
  files?: Record<string, string>
  now?: number
}

async function linkKey(secret: ShareSecret): Promise<CryptoKey> {
  if ('password' in secret) return passwordKey(secret.password, secret.kdf)
  return crypto.subtle.importKey('raw', fromB64(secret.key), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function sealSnapshot(id: string, key: CryptoKey, snap: ShareSnapshot): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const pt = new TextEncoder().encode(JSON.stringify(snap))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(id) }, key, pt))
  return { ciphertext: b64(ct), iv: b64(iv) }
}

const snapshotOf = (note: { title: string; body: string }, opts: ShareOptions): ShareSnapshot => ({
  title: note.title,
  body: note.body,
  sharedAt: opts.now ?? Date.now(),
  ...(opts.files && Object.keys(opts.files).length && { files: opts.files }),
})

/**
 * Encrypt a snapshot of a note for a new link.
 * The id is only an address (8 random bytes); the key is a single-use AES-128-GCM key (16 random
 * bytes) or one made from a password. Links made before v0.9 have a 16-byte id and a 32-byte key;
 * openShare and the share page read both.
 */
export async function sealShare(note: { id: string; title: string; body: string }, days: Days, dek?: CryptoKey, opts: ShareOptions = {}): Promise<SealedShare> {
  const id = b64url(crypto.getRandomValues(new Uint8Array(8)))
  let key: CryptoKey
  let raw: Uint8Array<ArrayBuffer> | undefined
  let kdf: ShareKdf | undefined
  if (opts.password) {
    kdf = { name: 'PBKDF2-SHA256', salt: b64(crypto.getRandomValues(new Uint8Array(16))), iterations: opts.iterations ?? SHARE_PBKDF2_ITERATIONS }
    key = await passwordKey(opts.password, kdf)
  } else {
    raw = crypto.getRandomValues(new Uint8Array(16))
    key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt'])
  }
  const sealed = await sealSnapshot(id, key, snapshotOf(note, opts))
  // With the data key, the owner keeps a copy of the link key (or the password), to copy or update the link later.
  const ownerKey = dek && raw ? await sealOwnerKey(dek, id, raw) : undefined
  const ownerPassword = dek && opts.password ? await sealOwnerPassword(dek, id, opts.password) : undefined
  const files = opts.files ? Object.keys(opts.files) : []
  return {
    body: { id, noteId: note.id, ...sealed, days, ...(ownerKey && { ownerKey }), ...(kdf && { kdf }), ...(ownerPassword && { ownerPassword }), ...(files.length && { files }) },
    ...(raw && { key: b64url(raw) }),
  }
}

function readSnapshot(pt: ArrayBuffer): ShareSnapshot {
  const raw = JSON.parse(new TextDecoder().decode(pt)) as Partial<Record<keyof ShareSnapshot, unknown>>
  const files = raw.files && typeof raw.files === 'object' ? Object.fromEntries(Object.entries(raw.files as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string')) : null
  return {
    title: typeof raw.title === 'string' ? raw.title : '',
    body: typeof raw.body === 'string' ? raw.body : '',
    ...(Number.isSafeInteger(raw.sharedAt) && { sharedAt: raw.sharedAt as number }),
    ...(files && Object.keys(files).length && { files }),
  }
}

/** Decrypt a shared snapshot with the link's key or its password (the share page does the same in plain JS). */
export async function openShareWith(id: string, secret: ShareSecret, ciphertext: string, iv: string): Promise<ShareSnapshot> {
  const k = await linkKey(secret)
  return readSnapshot(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: aad(id) }, k, fromB64(ciphertext)))
}

/** Decrypt a shared snapshot with the key from its link. */
export const openShare = (id: string, key: string, ciphertext: string, iv: string) => openShareWith(id, { key }, ciphertext, iv)

/** A link's address: with its key after #, or without one for a password link. */
export const shareUrl = (id: string, key: string | undefined, origin = location.origin) => `${origin}/s/${id}${key ? `#${key}` : ''}`

/** Where public links point: the share host when the deployment has one. Set from /me. */
let linkOrigin: string | null = null
export const setShareOrigin = (origin: string | undefined) => void (linkOrigin = origin ?? null)
export const shareOrigin = () => linkOrigin ?? location.origin

/** Create a link to a note and return it with its info. */
export async function createShareLink(
  note: { id: string; title: string; body: string },
  days: Days,
  dek?: CryptoKey,
  opts: ShareOptions = {},
): Promise<{ url: string; info: ShareInfo }> {
  for (let attempt = 1; ; attempt++) {
    const sealed = await sealShare(note, days, dek, opts)
    try {
      const info = await api.createShare(sealed.body)
      return { url: shareUrl(sealed.body.id, sealed.key, shareOrigin()), info }
    } catch (e) {
      // The id is taken (the server never overwrites a link): seal again under a new one.
      const taken = e instanceof ApiError && e.status === 409 && (e.body as { error?: string } | null)?.error === 'conflict'
      if (!taken || attempt >= 3) throw e
    }
  }
}

/** What the owner can do with a link they made: copy it again (with its password), and update it. */
export async function ownerSecret(dek: CryptoKey, info: Pick<ShareInfo, 'id' | 'ownerKey' | 'ownerPassword' | 'kdf'>): Promise<ShareSecret | null> {
  if (info.ownerKey) return { key: await openOwnerKey(dek, info.id, info.ownerKey) }
  if (info.ownerPassword && info.kdf) return { password: await openOwnerPassword(dek, info.id, info.ownerPassword), kdf: info.kdf }
  return null
}

/** "Update link": the note as it is now, under the same address and key. Null when this link can't be updated (an older one). */
export async function updateShareLink(
  dek: CryptoKey,
  info: Pick<ShareInfo, 'id' | 'ownerKey' | 'ownerPassword' | 'kdf'>,
  note: { title: string; body: string },
  opts: Pick<ShareOptions, 'files' | 'now'> = {},
): Promise<ShareInfo | null> {
  const secret = await ownerSecret(dek, info)
  if (!secret) return null
  const sealed = await sealSnapshot(info.id, await linkKey(secret), snapshotOf(note, opts))
  return api.replaceShare(info.id, { ...sealed, files: opts.files ? Object.keys(opts.files) : [] })
}
