/**
 * Keys for notes shared between people on one deployment ("spaces": shared notebooks).
 *
 * Each person's own notes stay under their data key. Sharing adds two kinds of key:
 *
 *   identity key   an ECDH P-256 key pair per person. The public half (raw, uncompressed,
 *                  base64) is published; the private half (PKCS #8) is wrapped by the person's
 *                  data key: base64(iv || AES-GCM), AAD "identity:v1".
 *   space key      a random AES-256 key per shared notebook and key version. Each member gets
 *                  it wrapped for their public key:
 *                    shared  = ECDH(ephemeral private, member public)
 *                    kek     = HKDF-SHA256(shared, salt = ephemeral public, info)
 *                    wrapped = base64(ephemeral public (65) || iv (12) || AES-GCM(kek, space key, AAD = info))
 *                  with info = "noteflare:space:<spaceId>:<version>:<member email>", so a wrapped
 *                  key can't be passed off as another space's, version's or member's.
 *
 * Removing someone moves the space to a new key version; the new key seals the old one (the
 * key chain), so remaining members can still read items not yet re-encrypted.
 *
 * Items in a space are notes encrypted under the space key with AAD "space:<spaceId>:item:<id>",
 * so ciphertext can't move between spaces or between items; the space's own details (name,
 * color, icon) use "space:<spaceId>:meta".
 *
 * The server sees public keys, wrapped keys and who is in which space; never a private key, a
 * space key or content. A fingerprint of a public key lets two people check, in person or on a
 * call, that the server handed out the right key.
 */
import { decryptPayload, encryptPayload, fromB64, toB64, type NotePayload } from './crypto.js'

const IV_BYTES = 12
const EC = { name: 'ECDH', namedCurve: 'P-256' } as const
const enc = (s: string) => new TextEncoder().encode(s)

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) (out.set(p, at), (at += p.length))
  return out
}

async function seal(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(aad) }, key, plain))
  return concat(iv, ct)
}

async function unseal(key: CryptoKey, sealed: Uint8Array<ArrayBuffer>, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, IV_BYTES), additionalData: enc(aad) }, key, sealed.slice(IV_BYTES)))
}

// ---------------------------------------------------------------- identity keys

export interface Identity {
  /** Raw uncompressed P-256 public key, base64: what others wrap space keys for. */
  publicKey: string
  /** The private key under the data key, base64: stored on the server, opened at unlock. */
  wrappedPrivate: string
  /** The private key, ready for ECDH; never leaves this device. */
  privateKey: CryptoKey
}

const IDENTITY_AAD = 'identity:v1'

/** A new identity key pair, its private half wrapped by the data key. */
export async function createIdentity(dek: CryptoKey): Promise<Identity> {
  const pair = (await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair
  const publicKey = toB64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  const wrappedPrivate = toB64(await seal(dek, pkcs8, IDENTITY_AAD))
  return { publicKey, wrappedPrivate, privateKey: await crypto.subtle.importKey('pkcs8', pkcs8, EC, false, ['deriveBits']) }
}

/** The private key from its stored, wrapped form. Throws on a wrong data key or damaged data. */
export async function openIdentity(dek: CryptoKey, wrappedPrivate: string): Promise<CryptoKey> {
  const pkcs8 = await unseal(dek, fromB64(wrappedPrivate), IDENTITY_AAD)
  return crypto.subtle.importKey('pkcs8', pkcs8, EC, false, ['deriveBits'])
}

/** A published public key, checked to be a point on P-256. */
export async function importPublicKey(publicKey: string): Promise<CryptoKey> {
  const raw = fromB64(publicKey)
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('Not a P-256 public key')
  return crypto.subtle.importKey('raw', raw, EC, true, [])
}

const BASE32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no I, O, 0 or 1: easy to read aloud

/** Eight groups of four characters from the SHA-256 of a public key: enough to tell keys apart by eye. */
export async function fingerprint(publicKey: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', fromB64(publicKey)))
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of hash) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5 && out.length < 32) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
    if (out.length >= 32) break
  }
  return out.match(/.{4}/g)!.join(' ')
}

// ---------------------------------------------------------------- space keys

export interface SpaceKey {
  key: CryptoKey
  /** The key's bytes, to wrap for members; kept in memory only. */
  raw: Uint8Array<ArrayBuffer>
}

export async function createSpaceKey(): Promise<SpaceKey> {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  return { raw, key: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) }
}

const spaceInfo = (spaceId: string, version: number, member: string) => `noteflare:space:${spaceId}:${version}:${member.trim().toLowerCase()}`

async function kekFor(privateKey: CryptoKey, publicKey: CryptoKey, salt: Uint8Array<ArrayBuffer>, info: string): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256)
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc(info) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/** A space key wrapped for one member's public key. */
export async function wrapSpaceKey(raw: Uint8Array<ArrayBuffer>, spaceId: string, version: number, member: string, memberPublicKey: string): Promise<string> {
  const ephemeral = (await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair
  const epk = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey))
  const info = spaceInfo(spaceId, version, member)
  const kek = await kekFor(ephemeral.privateKey, await importPublicKey(memberPublicKey), epk, info)
  return toB64(concat(epk, await seal(kek, raw, info)))
}

/** The space key from what was wrapped for me. Throws when it was wrapped for someone else, another space or version, or changed. */
export async function unwrapSpaceKey(wrapped: string, spaceId: string, version: number, me: string, privateKey: CryptoKey): Promise<SpaceKey> {
  const data = fromB64(wrapped)
  if (data.length < 65 + IV_BYTES + 16) throw new Error('Wrapped space key is too short')
  const epk = data.slice(0, 65)
  const info = spaceInfo(spaceId, version, me)
  const kek = await kekFor(privateKey, await importPublicKey(toB64(epk)), epk, info)
  const raw = await unseal(kek, data.slice(65), info)
  return { raw, key: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) }
}

/**
 * The key chain: each new version of a space key seals the version before it, AAD
 * "space:<spaceId>:prev:<old version>". Anyone holding the current key can read items that
 * haven't been re-encrypted yet; a member removed before a rotation never gets the new key.
 */
export async function sealPreviousKey(next: CryptoKey, spaceId: string, oldVersion: number, oldRaw: Uint8Array<ArrayBuffer>): Promise<string> {
  return toB64(await seal(next, oldRaw, `space:${spaceId}:prev:${oldVersion}`))
}

export async function openPreviousKey(next: CryptoKey, spaceId: string, oldVersion: number, sealed: string): Promise<SpaceKey> {
  const raw = await unseal(next, fromB64(sealed), `space:${spaceId}:prev:${oldVersion}`)
  return { raw, key: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) }
}

// ---------------------------------------------------------------- items

export const spaceItemAad = (spaceId: string, id: string) => `space:${spaceId}:item:${id}`
export const spaceMetaAad = (spaceId: string) => `space:${spaceId}:meta`

/**
 * A shared note, encrypted under its space's key. It carries `format`: `text` while its text is the
 * whole note, `yjs` once it has been edited live (its title and body are then its live document's
 * text as last saved; see src/lib/live).
 */
export function encryptSpaceItem(spaceKey: CryptoKey, spaceId: string, id: string, payload: NotePayload) {
  return encryptPayload(spaceKey, spaceItemAad(spaceId, id), { ...payload, format: payload.format ?? 'text' })
}

export function decryptSpaceItem(spaceKey: CryptoKey, spaceId: string, id: string, ciphertext: string, iv: string): Promise<NotePayload> {
  return decryptPayload(spaceKey, spaceItemAad(spaceId, id), ciphertext, iv)
}

/** A shared notebook's name, color and icon, under its key. */
export interface SpaceMeta {
  name: string
  color?: string
  icon?: string
}

export async function encryptSpaceMeta(spaceKey: CryptoKey, spaceId: string, meta: SpaceMeta) {
  return toB64(await seal(spaceKey, enc(JSON.stringify(meta)), spaceMetaAad(spaceId)))
}

export async function decryptSpaceMeta(spaceKey: CryptoKey, spaceId: string, sealed: string): Promise<SpaceMeta> {
  const raw = JSON.parse(new TextDecoder().decode(await unseal(spaceKey, fromB64(sealed), spaceMetaAad(spaceId)))) as Partial<SpaceMeta>
  return {
    name: typeof raw.name === 'string' ? raw.name.slice(0, 200) : '',
    ...(typeof raw.color === 'string' && { color: raw.color.slice(0, 32) }),
    ...(typeof raw.icon === 'string' && { icon: raw.icon.slice(0, 32) }),
  }
}
