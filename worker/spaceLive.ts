/**
 * Live editing, on the server's side: each note's live document is a list of encrypted entries,
 * in `space_updates` for a shared notebook (under its key) or `note_updates` for your own notes
 * (under your data key, between your devices). The app sends a `seed` (the note's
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

/** Whose live documents: a shared notebook's, or one person's own notes. */
export type LiveScope = { space: string } | { user: string }

/** The table and the column that hold a scope's entries, and where its notes are. */
function where(scope: LiveScope) {
  return 'space' in scope
    ? { table: 'space_updates', col: 'space_id', id: scope.space, items: 'space_items', itemsCol: 'space_id' }
    : { table: 'note_updates', col: 'user_id', id: scope.user, items: 'notes', itemsCol: 'user_id' }
}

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
export async function listEntries(db: D1Database, scope: LiveScope, itemId: string, after = 0): Promise<LiveEntry[]> {
  const w = where(scope)
  const { results } = await db
    .prepare(`SELECT seq, kind, key_version, iv, ciphertext, created_by FROM ${w.table} WHERE ${w.col} = ? AND item_id = ? AND seq > ? ORDER BY seq LIMIT ?`)
    .bind(w.id, itemId, after, MAX_ENTRIES)
    .all<{ seq: number; kind: string; key_version: number; iv: string; ciphertext: string; created_by: string }>()
  return results.map(toEntry)
}

/** Whether the note exists there (live documents are for notes that are there). */
export async function itemExists(db: D1Database, scope: LiveScope, itemId: string): Promise<boolean> {
  const w = where(scope)
  return !!(await db.prepare(`SELECT 1 FROM ${w.items} WHERE ${w.itemsCol} = ? AND id = ?`).bind(w.id, itemId).first())
}

/**
 * Add an entry. A seed goes in only when the note has no entries yet (in one statement, so two
 * apps starting the same note at once can't both seed it): null when it was refused for that.
 */
export async function addEntry(
  db: D1Database,
  scope: LiveScope,
  itemId: string,
  kind: 'seed' | 'update',
  sealed: { keyVersion: number; iv: string; ciphertext: string },
  user: string,
  now = Date.now(),
): Promise<LiveEntry | null> {
  const w = where(scope)
  const values = [w.id, itemId, kind, sealed.keyVersion, sealed.iv, sealed.ciphertext, user, now]
  const row =
    kind === 'seed'
      ? await db
          .prepare(
            `INSERT INTO ${w.table} (${w.col}, item_id, kind, key_version, iv, ciphertext, created_by, created_at)
             SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM ${w.table} WHERE ${w.col} = ? AND item_id = ?)
             RETURNING seq`,
          )
          .bind(...values, w.id, itemId)
          .first<{ seq: number }>()
      : await db
          .prepare(`INSERT INTO ${w.table} (${w.col}, item_id, kind, key_version, iv, ciphertext, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq`)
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
  scope: LiveScope,
  itemId: string,
  upTo: number,
  sealed: { keyVersion: number; iv: string; ciphertext: string },
  user: string,
  now = Date.now(),
): Promise<number> {
  const w = where(scope)
  const [, inserted] = await db.batch<{ seq: number }>([
    db.prepare(`DELETE FROM ${w.table} WHERE ${w.col} = ? AND item_id = ? AND seq <= ?`).bind(w.id, itemId, upTo),
    db
      .prepare(`INSERT INTO ${w.table} (${w.col}, item_id, kind, key_version, iv, ciphertext, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq`)
      .bind(w.id, itemId, 'snapshot', sealed.keyVersion, sealed.iv, sealed.ciphertext, user, now),
  ])
  return inserted.results[0]?.seq ?? 0
}

/** A note's live document goes (deleted for good, or moved to Protected, which isn't edited live). */
export async function forgetEntries(db: D1Database, scope: LiveScope, itemId: string) {
  const w = where(scope)
  await db.prepare(`DELETE FROM ${w.table} WHERE ${w.col} = ? AND item_id = ?`).bind(w.id, itemId).run().catch(() => {})
}

/** Daily: live documents of your own notes that are gone (deleted for good, or moved to Protected). */
export async function purgeNoteUpdates(db: D1Database) {
  await db
    .prepare('DELETE FROM note_updates WHERE NOT EXISTS (SELECT 1 FROM notes n WHERE n.user_id = note_updates.user_id AND n.id = note_updates.item_id)')
    .run()
    .catch(() => {})
}
