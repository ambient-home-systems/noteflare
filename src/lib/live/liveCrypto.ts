/**
 * Live editing's encryption: each entry of a note's live document (a Yjs update) and each cursor
 * message is AES-256-GCM under the shared notebook's key (or, for your own notes, your data key),
 * with additional data that binds it to the note, the live session and what it is, so nothing
 * can be moved to another note or session, or passed off as the other kind. The server stores and relays the result and can
 * read none of it.
 */
import { fromB64, toB64 } from '../crypto'

export type LiveKind = 'doc' | 'aware'

/** Which note: `space:<space>:item:<id>` in a shared notebook, `note:<id>` among your own. */
export const liveNoteRef = (space: string | null, item: string) => (space ? `space:${space}:item:${item}` : `note:${item}`)

const aad = (note: string, session: string, kind: LiveKind) => new TextEncoder().encode(`${note}:live:${session}:${kind}`)

export async function sealLive(key: CryptoKey, note: string, session: string, kind: LiveKind, bytes: Uint8Array): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(note, session, kind) }, key, bytes as Uint8Array<ArrayBuffer>))
  return { iv: toB64(iv), ciphertext: toB64(ct) }
}

export async function openLive(key: CryptoKey, note: string, session: string, kind: LiveKind, iv: string, ciphertext: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: aad(note, session, kind) }, key, fromB64(ciphertext)))
}
