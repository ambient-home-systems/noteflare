/**
 * Live editing's encryption: each entry of a note's live document (a Yjs update) and each cursor
 * message is AES-256-GCM under the shared notebook's key, with additional data that binds it to the
 * notebook, the note and what it is, so nothing can be moved to another note or passed off as the
 * other kind. The server stores and relays the result and can read none of it.
 */
import { fromB64, toB64 } from '../crypto'

export type LiveKind = 'doc' | 'aware'

const aad = (space: string, item: string, kind: LiveKind) => new TextEncoder().encode(`space:${space}:item:${item}:live:${kind}`)

export async function sealLive(key: CryptoKey, space: string, item: string, kind: LiveKind, bytes: Uint8Array): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(space, item, kind) }, key, bytes as Uint8Array<ArrayBuffer>))
  return { iv: toB64(iv), ciphertext: toB64(ct) }
}

export async function openLive(key: CryptoKey, space: string, item: string, kind: LiveKind, iv: string, ciphertext: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: aad(space, item, kind) }, key, fromB64(ciphertext)))
}
