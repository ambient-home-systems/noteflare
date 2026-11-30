/**
 * Earlier versions of notes (docs/PLAN.md section 9).
 *
 * A save that changed a note's title or text says `keep: true`. In the same D1 batch as the
 * update, the row it is about to overwrite is copied here as it is: the old ciphertext under the
 * additional data it already had, so the key that opened the note opens the copy and the server
 * learns nothing about what changed. At most one copy per note every REVISION_SPACING_MS, by the
 * server's clock. A copy is identified by the note version it holds.
 *
 * The daily cron keeps every copy for a day, then the first one kept on each UTC day (the note as
 * that day's editing left it) for 90 days, and counts what each person's copies take again.
 *
 * Every write that adds a statement from here to a batch falls back to the batch without it when
 * the tables aren't there yet (deployed before the migration ran): a save never fails over this.
 */
import { REVISION_SPACING_MS, type NoteRevision, type NoteRevisionInfo, type SpaceRole } from '../shared/types'

export type Result = { status: 200 | 201 | 204 | 400 | 403 | 404 | 409; body: unknown }
const fail = (status: Result['status'], error: string, extra: Record<string, unknown> = {}): Result => ({ status, body: { error, ...extra } })
const ok = (body: unknown, status: Result['status'] = 200): Result => ({ status, body })

export type RevisionScope = 'notes' | 'protected'
export type NoteTable = 'notes' | 'protected_notes'
export const scopeOf = (table: NoteTable): RevisionScope => (table === 'notes' ? 'notes' : 'protected')
const tableOf = (scope: RevisionScope): NoteTable => (scope === 'notes' ? 'notes' : 'protected_notes')

const DAY_MS = 24 * 60 * 60 * 1000
/** Thinned copies are kept this long after they were kept. */
export const REVISION_TTL_MS = 90 * DAY_MS
const VERSION_RE = /^[1-9]\d{0,14}$/

/** The revisions tables (or the usage column) aren't there yet: deployed before the migration ran. */
export const notMigrated = (err: unknown) => /no such (table|column)/i.test(String((err as Error)?.message ?? err))

/** Run `run`; when it failed only because the revisions tables aren't there yet, run `without` instead. */
export async function orWithout<T>(run: () => Promise<T>, without: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (notMigrated(err)) return without()
    throw err
  }
}

/** A `:version` path segment: a positive whole number, or null. */
export function parseVersion(v: string | undefined): number | null {
  if (!v || !VERSION_RE.test(v)) return null
  const n = Number(v)
  return Number.isSafeInteger(n) ? n : null
}

// ---------------------------------------------------------------- keeping a copy

/**
 * Copy your note's row, as it is at `baseVersion`, into the revisions table. With `spaced`, only
 * when the note's newest copy was kept at least REVISION_SPACING_MS ago. Does nothing when the
 * note isn't at that version, so a save that loses a conflict keeps nothing.
 */
export function keepNoteStatement(db: D1Database, scope: RevisionScope, user: string, id: string, baseVersion: number, now: number, spaced = true) {
  const spacing = spaced
    ? `AND COALESCE((SELECT r.created_at FROM note_revisions r
         WHERE r.user_id = ? AND r.scope = ? AND r.note_id = ?
         ORDER BY r.note_version DESC LIMIT 1), 0) <= ?`
    : ''
  return db
    .prepare(
      `INSERT INTO note_revisions (user_id, scope, note_id, note_version, ciphertext, iv, size, saved_at, created_at)
       SELECT user_id, ?, id, version, ciphertext, iv, LENGTH(ciphertext) + LENGTH(iv), updated_at, ?
       FROM ${tableOf(scope)} WHERE user_id = ? AND id = ? AND version = ? ${spacing}
       ON CONFLICT (user_id, scope, note_id, note_version) DO NOTHING`,
    )
    .bind(scope, now, user, id, baseVersion, ...(spaced ? [user, scope, id, now - REVISION_SPACING_MS] : []))
}

/**
 * The same for a shared note, for `user`'s save: only while they are its owner or an editor and,
 * when `keyVersion` is given, the notebook's key is still that one (as the save itself checks).
 */
export function keepItemStatement(db: D1Database, spaceId: string, itemId: string, user: string, baseVersion: number, now: number, opts: { keyVersion?: number; spaced?: boolean } = {}) {
  const spaced = opts.spaced ?? true
  const key = opts.keyVersion !== undefined ? 'AND (SELECT key_version FROM spaces WHERE id = ?) = ?' : ''
  const spacing = spaced
    ? `AND COALESCE((SELECT r.created_at FROM space_item_revisions r
         WHERE r.space_id = ? AND r.item_id = ?
         ORDER BY r.item_version DESC LIMIT 1), 0) <= ?`
    : ''
  return db
    .prepare(
      `INSERT INTO space_item_revisions (space_id, item_id, item_version, ciphertext, iv, key_version, size, saved_by, kept_by, saved_at, created_at)
       SELECT space_id, id, version, ciphertext, iv, key_version, LENGTH(ciphertext) + LENGTH(iv), updated_by, ?, updated_at, ?
       FROM space_items WHERE space_id = ? AND id = ? AND version = ?
         AND EXISTS (SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ? AND role IN ('owner', 'editor'))
         ${key} ${spacing}
       ON CONFLICT (space_id, item_id, item_version) DO NOTHING`,
    )
    .bind(
      user,
      now,
      spaceId,
      itemId,
      baseVersion,
      spaceId,
      user,
      ...(opts.keyVersion !== undefined ? [spaceId, opts.keyVersion] : []),
      ...(spaced ? [spaceId, itemId, now - REVISION_SPACING_MS] : []),
    )
}

/** A copy was kept: add its size to the keeper's total. Never fails the save. */
export async function countKeptNote(db: D1Database, user: string, scope: RevisionScope, id: string, version: number) {
  await db
    .prepare(
      `INSERT INTO storage_usage (user_id, bytes, counted_at, revision_bytes)
       SELECT ?, 0, 0, size FROM note_revisions WHERE user_id = ? AND scope = ? AND note_id = ? AND note_version = ?
       ON CONFLICT (user_id) DO UPDATE SET revision_bytes = revision_bytes + excluded.revision_bytes`,
    )
    .bind(user, user, scope, id, version)
    .run()
    .catch(() => {})
}

export async function countKeptItem(db: D1Database, keeper: string, spaceId: string, itemId: string, version: number) {
  await db
    .prepare(
      `INSERT INTO storage_usage (user_id, bytes, counted_at, revision_bytes)
       SELECT ?, 0, 0, size FROM space_item_revisions WHERE space_id = ? AND item_id = ? AND item_version = ?
       ON CONFLICT (user_id) DO UPDATE SET revision_bytes = revision_bytes + excluded.revision_bytes`,
    )
    .bind(keeper, spaceId, itemId, version)
    .run()
    .catch(() => {})
}

/**
 * A save, with the copy it replaces kept first in the same batch when `keep` says so. Returns the
 * update's result and whether a copy was kept.
 */
export async function saveKeeping(db: D1Database, update: D1PreparedStatement, keep: D1PreparedStatement | null): Promise<{ res: D1Result; kept: boolean }> {
  if (!keep) return { res: await update.run(), kept: false }
  return orWithout(
    async () => {
      const [k, res] = await db.batch([keep, update])
      return { res, kept: !!k.meta.changes && !!res.meta.changes }
    },
    async () => ({ res: await update.run(), kept: false }),
  )
}

// ---------------------------------------------------------------- forgetting copies

/**
 * Delete one copy of your note, or all of them, and take what they took off your total: the
 * decrement first, in the same batch. With `unless`, only once the note is gone from that table
 * (for a delete or a move in the same batch).
 */
export function forgetNoteStatements(db: D1Database, user: string, scope: RevisionScope, id: string, opts: { version?: number; unlessIn?: NoteTable } = {}) {
  const one = opts.version !== undefined ? ' AND note_version = ?' : ''
  const v = opts.version !== undefined ? [opts.version] : []
  const gone = opts.unlessIn ? ` AND NOT EXISTS (SELECT 1 FROM ${opts.unlessIn} WHERE user_id = ? AND id = ?)` : ''
  const g = opts.unlessIn ? [user, id] : []
  return [
    db
      .prepare(
        `UPDATE storage_usage SET revision_bytes = MAX(0, revision_bytes - (
           SELECT COALESCE(SUM(size), 0) FROM note_revisions WHERE user_id = ? AND scope = ? AND note_id = ?${one}))
         WHERE user_id = ?${gone}`,
      )
      .bind(user, scope, id, ...v, user, ...g),
    db.prepare(`DELETE FROM note_revisions WHERE user_id = ? AND scope = ? AND note_id = ?${one}${gone}`).bind(user, scope, id, ...v, ...g),
  ]
}

/** The same for a shared note: each copy comes off the total of whoever's save kept it. */
export function forgetItemStatements(db: D1Database, spaceId: string, itemId: string, opts: { version?: number; unlessThere?: boolean } = {}) {
  const one = opts.version !== undefined ? ' AND item_version = ?' : ''
  const v = opts.version !== undefined ? [opts.version] : []
  const gone = opts.unlessThere ? ' AND NOT EXISTS (SELECT 1 FROM space_items WHERE space_id = ? AND id = ?)' : ''
  const g = opts.unlessThere ? [spaceId, itemId] : []
  return [
    db
      .prepare(
        `UPDATE storage_usage SET revision_bytes = MAX(0, revision_bytes - (
           SELECT COALESCE(SUM(size), 0) FROM space_item_revisions r
           WHERE r.space_id = ? AND r.item_id = ?${one.replace('item_version', 'r.item_version')} AND r.kept_by = storage_usage.user_id))
         WHERE user_id IN (SELECT kept_by FROM space_item_revisions WHERE space_id = ? AND item_id = ?${one})${gone}`,
      )
      .bind(spaceId, itemId, ...v, spaceId, itemId, ...v, ...g),
    db.prepare(`DELETE FROM space_item_revisions WHERE space_id = ? AND item_id = ?${one}${gone}`).bind(spaceId, itemId, ...v, ...g),
  ]
}

/** Run `statements` (a delete, say) with `extra` after them in one batch, or without `extra` before the migration. */
export async function batchWith(db: D1Database, statements: D1PreparedStatement[], extra: D1PreparedStatement[]): Promise<D1Result[]> {
  return orWithout(
    () => db.batch([...statements, ...extra]),
    () => (statements.length === 1 ? statements[0].run().then((r) => [r]) : db.batch(statements)),
  )
}

// ---------------------------------------------------------------- your notes and Protected

interface NoteRevisionRow {
  note_version: number
  saved_at: number
  created_at: number
  size: number
  ciphertext?: string
  iv?: string
}

const toInfo = (r: NoteRevisionRow): NoteRevisionInfo => ({ version: r.note_version, savedAt: r.saved_at, keptAt: r.created_at, size: r.size })

export async function listNoteRevisions(db: D1Database, user: string, scope: RevisionScope, id: string): Promise<Result> {
  const { results } = await db
    .prepare('SELECT note_version, saved_at, created_at, size FROM note_revisions WHERE user_id = ? AND scope = ? AND note_id = ? ORDER BY note_version DESC')
    .bind(user, scope, id)
    .all<NoteRevisionRow>()
  return ok((results ?? []).map(toInfo))
}

export async function getNoteRevision(db: D1Database, user: string, scope: RevisionScope, id: string, version: number): Promise<Result> {
  const r = await db
    .prepare('SELECT note_version, saved_at, created_at, size, ciphertext, iv FROM note_revisions WHERE user_id = ? AND scope = ? AND note_id = ? AND note_version = ?')
    .bind(user, scope, id, version)
    .first<NoteRevisionRow>()
  return r ? ok({ ...toInfo(r), ciphertext: r.ciphertext!, iv: r.iv! } satisfies NoteRevision) : fail(404, 'not_found')
}

/** Keep your note as it is now, at `version`, whenever the last copy was kept (before a restore replaces it). */
export async function keepNoteNow(db: D1Database, user: string, scope: RevisionScope, id: string, input: unknown, now = Date.now()): Promise<Result> {
  const version = (input as { version?: unknown } | null)?.version
  if (!Number.isSafeInteger(version) || (version as number) < 1) return fail(400, 'bad_request')
  const v = version as number
  const res = await keepNoteStatement(db, scope, user, id, v, now, false).run()
  if (res.meta.changes) {
    await countKeptNote(db, user, scope, id, v)
    return getNoteRevision(db, user, scope, id, v).then((r) => ({ ...r, status: 201 as const }))
  }
  const kept = await getNoteRevision(db, user, scope, id, v)
  if (kept.status === 200) return kept
  const row = await db.prepare(`SELECT version FROM ${tableOf(scope)} WHERE user_id = ? AND id = ?`).bind(user, id).first<{ version: number }>()
  return row ? fail(409, 'conflict', { version: row.version }) : fail(404, 'not_found')
}

export async function deleteNoteRevisions(db: D1Database, user: string, scope: RevisionScope, id: string, version?: number): Promise<Result> {
  const [, del] = await db.batch(forgetNoteStatements(db, user, scope, id, { version }))
  return version !== undefined && !del.meta.changes ? fail(404, 'not_found') : ok(null, 204)
}

// ---------------------------------------------------------------- shared notebooks

interface ItemRevisionRow {
  item_version: number
  saved_at: number
  created_at: number
  size: number
  saved_by: string
  key_version: number
  ciphertext?: string
  iv?: string
}

const toItemInfo = (r: ItemRevisionRow): NoteRevisionInfo => ({
  version: r.item_version,
  savedAt: r.saved_at,
  keptAt: r.created_at,
  size: r.size,
  savedBy: r.saved_by,
  keyVersion: r.key_version,
})

/** Your role in the notebook, as the caller found it; null when you aren't in it. */
type Member = { role: SpaceRole } | null

export async function listItemRevisions(db: D1Database, m: Member, spaceId: string, itemId: string): Promise<Result> {
  if (!m) return fail(404, 'not_found')
  const { results } = await db
    .prepare('SELECT item_version, saved_at, created_at, size, saved_by, key_version FROM space_item_revisions WHERE space_id = ? AND item_id = ? ORDER BY item_version DESC')
    .bind(spaceId, itemId)
    .all<ItemRevisionRow>()
  return ok((results ?? []).map(toItemInfo))
}

export async function getItemRevision(db: D1Database, m: Member, spaceId: string, itemId: string, version: number): Promise<Result> {
  if (!m) return fail(404, 'not_found')
  const r = await db
    .prepare('SELECT item_version, saved_at, created_at, size, saved_by, key_version, ciphertext, iv FROM space_item_revisions WHERE space_id = ? AND item_id = ? AND item_version = ?')
    .bind(spaceId, itemId, version)
    .first<ItemRevisionRow>()
  return r ? ok({ ...toItemInfo(r), ciphertext: r.ciphertext!, iv: r.iv! } satisfies NoteRevision) : fail(404, 'not_found')
}

export async function keepItemNow(db: D1Database, m: Member, user: string, spaceId: string, itemId: string, input: unknown, now = Date.now()): Promise<Result> {
  if (!m) return fail(404, 'not_found')
  if (m.role === 'viewer') return fail(403, 'read_only')
  const version = (input as { version?: unknown } | null)?.version
  if (!Number.isSafeInteger(version) || (version as number) < 1) return fail(400, 'bad_request')
  const v = version as number
  const res = await keepItemStatement(db, spaceId, itemId, user, v, now, { spaced: false }).run()
  if (res.meta.changes) {
    await countKeptItem(db, user, spaceId, itemId, v)
    return getItemRevision(db, m, spaceId, itemId, v).then((r) => ({ ...r, status: 201 as const }))
  }
  const kept = await getItemRevision(db, m, spaceId, itemId, v)
  if (kept.status === 200) return kept
  const row = await db.prepare('SELECT version FROM space_items WHERE space_id = ? AND id = ?').bind(spaceId, itemId).first<{ version: number }>()
  return row ? fail(409, 'conflict', { version: row.version }) : fail(404, 'not_found')
}

export async function deleteItemRevisions(db: D1Database, m: Member, spaceId: string, itemId: string, version?: number): Promise<Result> {
  if (!m) return fail(404, 'not_found')
  if (m.role === 'viewer') return fail(403, 'read_only')
  const [, del] = await db.batch(forgetItemStatements(db, spaceId, itemId, { version }))
  return version !== undefined && !del.meta.changes ? fail(404, 'not_found') : ok(null, 204)
}

// ---------------------------------------------------------------- storage

/** What a person's earlier versions take, as counted; 0 before the migration. */
export async function revisionBytes(db: D1Database, user: string): Promise<number> {
  const r = await db
    .prepare('SELECT revision_bytes FROM storage_usage WHERE user_id = ?')
    .bind(user)
    .first<{ revision_bytes: number }>()
    .catch(() => null)
  return r?.revision_bytes ?? 0
}

// ---------------------------------------------------------------- the daily cron

/** Before the trash purge: the copies of your notes (or Protected notes) about to go with it. */
export async function purgeTrashedNoteRevisions(db: D1Database, scope: RevisionScope, cutoff: number) {
  await db
    .prepare(
      `DELETE FROM note_revisions WHERE rowid IN (
         SELECT r.rowid FROM ${tableOf(scope)} n JOIN note_revisions r ON r.user_id = n.user_id AND r.scope = ? AND r.note_id = n.id
         WHERE n.trashed_at IS NOT NULL AND n.trashed_at < ?)`,
    )
    .bind(scope, cutoff)
    .run()
    .catch(() => {})
}

/** The same for shared notes. */
export async function purgeTrashedItemRevisions(db: D1Database, cutoff: number) {
  await db
    .prepare(
      `DELETE FROM space_item_revisions WHERE rowid IN (
         SELECT r.rowid FROM space_items i JOIN space_item_revisions r ON r.space_id = i.space_id AND r.item_id = i.id
         WHERE i.trashed_at IS NOT NULL AND i.trashed_at < ?)`,
    )
    .bind(cutoff)
    .run()
    .catch(() => {})
}

/**
 * Daily: copies older than 90 days go; in the three whole UTC days that ended at least a day ago,
 * each note keeps only the first copy kept that day; then everyone's totals are counted again.
 * Three days, so a missed run heals itself (days already thinned cost almost nothing). Only the
 * recount reads the whole tables.
 */
export async function dailyRevisions(db: D1Database, now = Date.now()) {
  const to = Math.floor((now - DAY_MS) / DAY_MS) * DAY_MS
  const from = to - 3 * DAY_MS
  const expire = now - REVISION_TTL_MS
  const tables = [
    { table: 'note_revisions', version: 'note_version', note: ['user_id', 'scope', 'note_id'] },
    { table: 'space_item_revisions', version: 'item_version', note: ['space_id', 'item_id'] },
  ]
  for (const t of tables) {
    await db.prepare(`DELETE FROM ${t.table} WHERE created_at < ?`).bind(expire).run()
    const same = t.note.map((c) => `p.${c} = ${t.table}.${c}`).join(' AND ')
    await db
      .prepare(
        `DELETE FROM ${t.table}
         WHERE created_at >= ? AND created_at < ?
           AND COALESCE((SELECT p.created_at FROM ${t.table} p
                         WHERE ${same} AND p.${t.version} < ${t.table}.${t.version}
                         ORDER BY p.${t.version} DESC LIMIT 1), -1)
               >= ${t.table}.created_at - ${t.table}.created_at % ${DAY_MS}`,
      )
      .bind(from, to)
      .run()
  }
  await db.batch([
    db.prepare('UPDATE storage_usage SET revision_bytes = 0 WHERE revision_bytes != 0'),
    db.prepare(
      `INSERT INTO storage_usage (user_id, bytes, counted_at, revision_bytes)
       SELECT user_id, 0, 0, SUM(size) FROM note_revisions WHERE true GROUP BY user_id
       ON CONFLICT (user_id) DO UPDATE SET revision_bytes = revision_bytes + excluded.revision_bytes`,
    ),
    db.prepare(
      `INSERT INTO storage_usage (user_id, bytes, counted_at, revision_bytes)
       SELECT kept_by, 0, 0, SUM(size) FROM space_item_revisions WHERE true GROUP BY kept_by
       ON CONFLICT (user_id) DO UPDATE SET revision_bytes = revision_bytes + excluded.revision_bytes`,
    ),
  ])
}
