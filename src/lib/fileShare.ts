/**
 * Public links to one file (format v2). No bytes are uploaded again: the file's own key is
 * wrapped under a new link key, which goes in the link's #fragment, or is made from a password
 * with PBKDF2 (then the link carries no key). The server stores only the wrapped key.
 *
 *   link key   16 random bytes, base64url in the fragment; or PBKDF2-SHA256(password, salt)
 *   key        base64(iv || AES-GCM(link key, file key)),    AAD "fileshare:<id>"
 *   message    base64(iv || AES-GCM(link key, UTF-8 text)),  AAD "fileshare:<id>:message"
 *   ownerKey   base64(iv || AES-GCM(data key, link key)),    AAD "sharekey:<id>"
 *
 * worker/fileSharePage.ts does the reverse in the recipient's browser. Note links (share.ts)
 * use the same owner copy, so either kind can be copied again from the Shared links screen.
 */
import { SHARE_PBKDF2_ITERATIONS, type CreateFileShareBody, type FileShareInfo, type ShareKdf } from '../../shared/types'
import { api, ApiError } from './api'
import { fromB64, toB64, unwrapFileKeyBytes } from './crypto'

const enc = (s: string) => new TextEncoder().encode(s)
export const b64url = (b: Uint8Array) => toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const fromB64url = (s: string) => fromB64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))

/** base64(iv || AES-GCM(key, plain)) with `aad`. */
export async function seal(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, aad: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(aad) }, key, plain))
  const out = new Uint8Array(12 + ct.length)
  out.set(iv)
  out.set(ct, 12)
  return toB64(out)
}

export async function unseal(key: CryptoKey, sealed: string, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  const data = fromB64(sealed)
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12), additionalData: enc(aad) }, key, data.slice(12)))
}

const aesKey = (raw: Uint8Array<ArrayBuffer>, usages: KeyUsage[]) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, usages)

/** The link key a password makes, as the share page makes it. */
export async function passwordKey(password: string, kdf: ShareKdf): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(kdf.salt), iterations: kdf.iterations },
    base,
    { name: 'AES-GCM', length: 128 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** The owner's copy of a link key: sealed under the data key so the link can be copied again later. */
export const sealOwnerKey = (dek: CryptoKey, id: string, raw: Uint8Array<ArrayBuffer>) => seal(dek, raw, `sharekey:${id}`)
/** The owner's copy of a link's password: sealed under the data key, AAD "sharepass:<id>" (docs/PLAN.md section 19b). */
export const sealOwnerPassword = (dek: CryptoKey, id: string, password: string) => seal(dek, enc(password), `sharepass:${id}`)
/** The password from the owner's copy. */
export const openOwnerPassword = async (dek: CryptoKey, id: string, sealed: string) => new TextDecoder().decode(await unseal(dek, sealed, `sharepass:${id}`))
/** The link key (base64url, as in the link) from the owner's copy. */
export const openOwnerKey = async (dek: CryptoKey, id: string, ownerKey: string) => b64url(await unseal(dek, ownerKey, `sharekey:${id}`))

export interface FileShareOptions {
  /** With a password the link carries no key; the recipient types the password. */
  password?: string
  message?: string
  expiresAt: number | null
  maxDownloads: number | null
  /** Iterations for the password; tests make it small. */
  iterations?: number
}

export interface SealedFileShare {
  body: CreateFileShareBody
  /** The link key, base64url, for the #fragment; absent for a password link. */
  key?: string
}

/** Make a link for a file whose key is `wrapped` (its X-File-Key). */
export async function sealFileShare(dek: CryptoKey, fileId: string, wrapped: string, opts: FileShareOptions): Promise<SealedFileShare> {
  const id = b64url(crypto.getRandomValues(new Uint8Array(8)))
  const fileKey = await unwrapFileKeyBytes(dek, fileId, wrapped)
  let linkKey: CryptoKey
  let raw: Uint8Array<ArrayBuffer> | undefined
  let kdf: ShareKdf | undefined
  if (opts.password) {
    kdf = { name: 'PBKDF2-SHA256', salt: toB64(crypto.getRandomValues(new Uint8Array(16))), iterations: opts.iterations ?? SHARE_PBKDF2_ITERATIONS }
    linkKey = await passwordKey(opts.password, kdf)
  } else {
    raw = crypto.getRandomValues(new Uint8Array(16))
    linkKey = await aesKey(raw, ['encrypt', 'decrypt'])
  }
  const message = opts.message?.trim()
  const body: CreateFileShareBody = {
    id,
    fileId,
    key: await seal(linkKey, fileKey, `fileshare:${id}`),
    ...(raw && { ownerKey: await sealOwnerKey(dek, id, raw) }),
    // The owner keeps the password, sealed, so "Copy link and password" works later too (19b).
    ...(opts.password && { ownerPassword: await sealOwnerPassword(dek, id, opts.password) }),
    ...(message && { message: await seal(linkKey, enc(message.slice(0, 2000)), `fileshare:${id}:message`) }),
    ...(kdf && { kdf }),
    expiresAt: opts.expiresAt,
    maxDownloads: opts.maxDownloads,
  }
  return { body, ...(raw && { key: b64url(raw) }) }
}

export const fileShareUrl = (origin: string, id: string, key?: string) => `${origin}/f/${id}${key ? `#${key}` : ''}`

/** The wrapped key of a stored file, from its first byte's response. */
export async function wrappedFileKey(fileId: string): Promise<string> {
  const res = await api.getFile(fileId, { headers: { Range: 'bytes=0-0' } })
  await res.body?.cancel().catch(() => {})
  const key = res.headers.get('X-File-Key')
  if (!key) throw new ApiError(404, { error: 'not_found' })
  return key
}

/** Create a link to a file and return its URL and info. */
export async function createFileShareLink(dek: CryptoKey, fileId: string, origin: string, opts: FileShareOptions): Promise<{ url: string; info: FileShareInfo }> {
  const wrapped = await wrappedFileKey(fileId)
  for (let attempt = 1; ; attempt++) {
    const sealed = await sealFileShare(dek, fileId, wrapped, opts)
    try {
      const info = await api.createFileShare(sealed.body)
      return { url: fileShareUrl(origin, sealed.body.id, sealed.key), info }
    } catch (e) {
      // The id is taken (the server never overwrites a link): seal again under a new one.
      const taken = e instanceof ApiError && e.status === 409 && (e.body as { error?: string } | null)?.error === 'conflict'
      if (!taken || attempt >= 3) throw e
    }
  }
}

/** What the recipient's page does, for tests: the file key and the message, from the link key or password. */
export async function openFileShareKey(id: string, body: Pick<CreateFileShareBody, 'key' | 'message' | 'kdf'>, secret: { key?: string; password?: string }) {
  const linkKey = body.kdf ? await passwordKey(secret.password ?? '', body.kdf) : await aesKey(fromB64url(secret.key ?? ''), ['decrypt'])
  const fileKey = await unseal(linkKey, body.key, `fileshare:${id}`)
  const message = body.message ? new TextDecoder().decode(await unseal(linkKey, body.message, `fileshare:${id}:message`)) : undefined
  return { fileKey, message }
}
