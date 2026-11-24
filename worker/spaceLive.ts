/**
 * Live editing in shared notebooks, on the server's side: each note's live document is a list of
 * encrypted entries in `space_updates`, under the notebook's key. The app sends a `seed` (the note's
 * text as a first Yjs update, accepted once per note), then `update`s with batches of edits, and
 * now and then a `snapshot` that stands for every entry up to a given one, which are then removed.
 * The server can read none of them: it checks who may write, keeps the order (`seq`) and relays
 * them through the notebook's Durable Object (worker/roomObject.ts) to the others with it open.
 */
import type { SpaceRole } from '../shared/types'

/** An entry as it's stored and handed out. */
export interface LiveEntry {
  seq: number
  kind: 'seed' | 'update' | 'snapshot'
  keyVersion: number
  iv: string
  ciphertext: string
  by: string
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/
/** One update (a batch of keystrokes) is small; a seed or snapshot carries the whole note. */
export const MAX_UPDATE_CHARS = 256 * 1024
export const MAX_DOC_CHARS = 1_900_000
/** Entries handed out at once when a note is opened. */
const MAX_ENTRIES = 5000

export const canEdit = (role: SpaceRole | undefined) => role === 'owner' || role === 'editor'

/** Checks a sealed entry from the app: base64 fields of a sane size, and a key version. */
export function validSealed(b: unknown, max: number): b is { keyVersion: number; iv: string; ciphertext: string } {
  const x = b as { keyVersion?: unknown; iv?: unknown; ciphertext?: unknown } | null
  return (
    !!x &&
    Number.isSafeInteger(x.keyVersion) &&
    (x.keyVersion as number) >= 1 &&
    typeof x.iv === 'string' &&
    x.iv.length === 16 &&
    B64.test(x.iv) &&
    typeof x.ciphertext === 'string' &&
    x.ciphertext.length > 0 &&
    x.ciphertext.length <= max &&
    B64.test(x.ciphertext)
  )
}

const toEntry = (r: { seq: number; kind: string; key_version: number; iv: string; ciphertext: string; created_by: string }): LiveEntry => ({
  seq: r.seq,
  kind: r.kind as LiveEntry['kind'],
  keyVersion: r.key_version,
  iv: r.iv,
  ciphertext: r.ciphertext,
  by: r.created_by,
})

/** A note's live document, oldest entry first (after `after`, when given). */
export async function listEntries(db: D1Database, spaceId: string, itemId: string, after = 0): Promise<LiveEntry[]> {
  const { results } = await db
    .prepare('SELECT seq, kind, key_version, iv, ciphertext, created_by FROM space_updates WHERE space_id = ? AND item_id = ? AND seq > ? ORDER BY seq LIMIT ?')
    .bind(spaceId, itemId, after, MAX_ENTRIES)
    .all<{ seq: number; kind: string; key_version: number; iv: string; ciphertext: string; created_by: string }>()
  return results.map(toEntry)
}

/** Whether the note exists in the space (live documents are for notes that are there). */
export async function itemExists(db: D1Database, spaceId: string, itemId: string): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM space_items WHERE space_id = ? AND id = ?').bind(spaceId, itemId).first())
}

/**
 * Add an entry. A seed goes in only when the note has no entries yet (in one statement, so two
 * apps starting the same note at once can't both seed it): null when it was refused for that.
 */
export async function addEntry(
  db: D1Database,
  spaceId: string,
  itemId: string,
  kind: 'seed' | 'update',
  sealed: { keyVersion: number; iv: string; ciphertext: string },
  user: string,
  now = Date.now(),
): Promise<LiveEntry | null> {
  const values = [spaceId, itemId, kind, sealed.keyVersion, sealed.iv, sealed.ciphertext, user, now]
  const row =
    kind === 'seed'
      ? await db
          .prepare(
            `INSERT INTO space_updates (space_id, item_id, kind, key_version, iv, ciphertext, created_by, created_at)
             SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM space_updates WHERE space_id = ? AND item_id = ?)
             RETURNING seq`,
          )
          .bind(...values, spaceId, itemId)
          .first<{ seq: number }>()
      : await db
          .prepare('INSERT INTO space_updates (space_id, item_id, kind, key_version, iv, ciphertext, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq')
          .bind(...values)
          .first<{ seq: number }>()
  if (!row) return null
  return { seq: row.seq, kind, keyVersion: sealed.keyVersion, iv: sealed.iv, ciphertext: sealed.ciphertext, by: user }
}

/**
 * A snapshot: the whole document as of entry `upTo`, which the app had applied. It replaces every
 * entry up to that one, in one transaction; entries after it stay. Two apps compacting at once
 * leave two snapshots, which is harmless: applying a Yjs update twice changes nothing.
 */
export async function addSnapshot(
  db: D1Database,
  spaceId: string,
  itemId: string,
  upTo: number,
  sealed: { keyVersion: number; iv: string; ciphertext: string },
  user: string,
  now = Date.now(),
): Promise<number> {
  const [, inserted] = await db.batch<{ seq: number }>([
    db.prepare('DELETE FROM space_updates WHERE space_id = ? AND item_id = ? AND seq <= ?').bind(spaceId, itemId, upTo),
    db
      .prepare('INSERT INTO space_updates (space_id, item_id, kind, key_version, iv, ciphertext, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq')
      .bind(spaceId, itemId, 'snapshot', sealed.keyVersion, sealed.iv, sealed.ciphertext, user, now),
  ])
  return inserted.results[0]?.seq ?? 0
}
