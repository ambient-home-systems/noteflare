/**
 * Shared notebooks ("spaces"): identity keys, spaces, members, the key chain and shared notes.
 *
 * The server stores public keys, wrapped keys, ciphertext and who is in which space; the
 * crypto is in packages/client/src/keys.ts. Every request checks membership, and every write
 * checks the role and the space's current key version in the same statement that writes, so a
 * member removed a moment ago, a viewer, or an app still on an old key can't slip a write in.
 */
import {
  MAX_NOTE_CIPHERTEXT,
  MAX_SPACE_INVITES,
  MAX_SPACE_MEMBERS,
  MAX_SPACES_PER_USER,
  type AddMemberBody,
  type CreateSpaceBody,
  type MyKey,
  type PutSpaceItemBody,
  type RotateSpaceBody,
  type SpaceInfo,
  type SpaceInvite,
  type SpaceItem,
  type SpaceItemFlags,
  type SpaceKeyLink,
  type SpaceMember,
  type SpaceRole,
  type UserKey,
  type BackupSpace,
  type SpacesBackup,
} from '../shared/types'
import { batchWith, countKeptItem, forgetItemStatements, keepItemStatement, purgeTrashedItemRevisions, saveKeeping } from './revisions'

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}$/
const MAX_META = 2000
const MAX_WRAPPED = 400
/** Trashed shared notes go after 30 days, like your own. */
const TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000

export type Result = { status: 200 | 201 | 204 | 400 | 403 | 404 | 409; body: unknown }
const fail = (status: Result['status'], error: string, extra: Record<string, unknown> = {}): Result => ({ status, body: { error, ...extra } })
const ok = (body: unknown, status: Result['status'] = 200): Result => ({ status, body })
const isB64 = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && B64_RE.test(v)
const email = (v: unknown) => (typeof v === 'string' && EMAIL_RE.test(v.trim()) ? v.trim().toLowerCase() : null)

// ---------------------------------------------------------------- identity keys

export async function getMyKey(db: D1Database, user: string): Promise<Result> {
  const row = await db.prepare('SELECT public_key, wrapped_private FROM user_keys WHERE user_id = ?').bind(user).first<{ public_key: string; wrapped_private: string }>()
  return row ? ok({ publicKey: row.public_key, wrappedPrivate: row.wrapped_private } satisfies MyKey) : fail(404, 'not_found')
}

/** Publish your key. It can't be replaced by another one: spaces have keys wrapped for it. */
export async function putMyKey(db: D1Database, user: string, input: unknown, now = Date.now()): Promise<Result> {
  const b = input as Partial<MyKey> | null
  if (!b || !isB64(b.publicKey, 100) || !isB64(b.wrappedPrivate, 600)) return fail(400, 'bad_request')
  const existing = await db.prepare('SELECT public_key FROM user_keys WHERE user_id = ?').bind(user).first<{ public_key: string }>()
  if (!existing) {
    await db.prepare('INSERT INTO user_keys (user_id, public_key, wrapped_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(user, b.publicKey, b.wrappedPrivate, now, now).run()
    return ok({ publicKey: b.publicKey, wrappedPrivate: b.wrappedPrivate }, 201)
  }
  if (existing.public_key !== b.publicKey) return fail(409, 'key_exists')
  await db.prepare('UPDATE user_keys SET wrapped_private = ?, updated_at = ? WHERE user_id = ?').bind(b.wrappedPrivate, now, user).run()
  return ok({ publicKey: b.publicKey, wrappedPrivate: b.wrappedPrivate })
}

/** Someone's public key, to share with them. Only people who have opened NoteFlare have one. */
export async function getUserKey(db: D1Database, who: string): Promise<Result> {
  const e = email(who)
  if (!e) return fail(400, 'bad_request')
  const row = await db.prepare('SELECT public_key FROM user_keys WHERE user_id = ?').bind(e).first<{ public_key: string }>()
  return row ? ok({ email: e, publicKey: row.public_key } satisfies UserKey) : fail(404, 'not_found')
}

// ---------------------------------------------------------------- spaces and members

interface Membership {
  role: SpaceRole
  key_version: number
  owner_id: string
}

/** Your role in a shared notebook and its current key version, or null when you're not in it. */
export async function memberOf(db: D1Database, spaceId: string, user: string): Promise<{ role: SpaceRole; keyVersion: number } | null> {
  const m = await membership(db, spaceId, user)
  return m ? { role: m.role, keyVersion: m.key_version } : null
}

async function membership(db: D1Database, spaceId: string, user: string): Promise<Membership | null> {
  if (!ID_RE.test(spaceId)) return null
  return db
    .prepare('SELECT m.role, s.key_version, s.owner_id FROM space_members m JOIN spaces s ON s.id = m.space_id WHERE m.space_id = ? AND m.user_id = ?')
    .bind(spaceId, user)
    .first<Membership>()
}

interface SpaceRow {
  id: string
  owner_id: string
  meta: string
  key_version: number
  rotate_needed: number
  created_at: number
  role: SpaceRole
  wrapped_key: string
}

/** Every space you belong to, with its members and its key wrapped for you. */
export async function listSpaces(db: D1Database, user: string): Promise<SpaceInfo[]> {
  const { results: spaces } = await db
    .prepare(
      `SELECT s.id, s.owner_id, s.meta, s.key_version, s.rotate_needed, s.created_at, m.role, m.wrapped_key
       FROM spaces s JOIN space_members m ON m.space_id = s.id AND m.user_id = ? ORDER BY s.created_at`,
    )
    .bind(user)
    .all<SpaceRow>()
  if (!spaces?.length) return []
  const { results: members } = await db
    .prepare(
      `SELECT mm.space_id, mm.user_id, mm.role, mm.added_by, mm.added_at FROM space_members mm
       JOIN space_members me ON me.space_id = mm.space_id AND me.user_id = ? ORDER BY mm.added_at`,
    )
    .bind(user)
    .all<{ space_id: string; user_id: string; role: SpaceRole; added_by: string; added_at: number }>()
  return spaces.map((s) => ({
    id: s.id,
    meta: s.meta,
    keyVersion: s.key_version,
    wrappedKey: s.wrapped_key,
    role: s.role,
    owner: s.owner_id,
    rotateNeeded: !!s.rotate_needed,
    createdAt: s.created_at,
    members: (members ?? [])
      .filter((m) => m.space_id === s.id)
      .map((m): SpaceMember => ({ email: m.user_id, role: m.role, addedBy: m.added_by, addedAt: m.added_at })),
  }))
}

export async function createSpace(db: D1Database, user: string, input: unknown, now = Date.now()): Promise<Result> {
  const b = input as Partial<CreateSpaceBody> | null
  if (!b || typeof b.id !== 'string' || !ID_RE.test(b.id) || !isB64(b.meta, MAX_META) || !isB64(b.wrappedKey, MAX_WRAPPED)) return fail(400, 'bad_request')
  if (!(await db.prepare('SELECT 1 FROM user_keys WHERE user_id = ?').bind(user).first())) return fail(409, 'no_key', { message: 'Publish your key first.' })
  const count = await db.prepare('SELECT COUNT(*) AS n FROM space_members WHERE user_id = ?').bind(user).first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_SPACES_PER_USER) return fail(409, 'too_many_spaces')
  const id = b.id.toLowerCase()
  if (await db.prepare('SELECT 1 FROM spaces WHERE id = ?').bind(id).first()) return fail(409, 'exists')
  await db.batch([
    db.prepare('INSERT INTO spaces (id, owner_id, meta, key_version, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)').bind(id, user, b.meta, now, now),
    db.prepare("INSERT INTO space_members (space_id, user_id, role, wrapped_key, key_version, added_by, added_at) VALUES (?, ?, 'owner', ?, 1, ?, ?)").bind(id, user, b.wrappedKey, user, now),
  ])
  return ok((await listSpaces(db, user)).find((s) => s.id === id), 201)
}

/** A new name, color or icon (re-encrypted under the current key). Owner and editors. */
export async function updateSpaceMeta(db: D1Database, user: string, spaceId: string, input: unknown, now = Date.now()): Promise<Result> {
  const meta = (input as { meta?: unknown } | null)?.meta
  if (!isB64(meta, MAX_META)) return fail(400, 'bad_request')
  const m = await membership(db, spaceId, user)
  if (!m) return fail(404, 'not_found')
  if (m.role === 'viewer') return fail(403, 'read_only')
  await db.prepare('UPDATE spaces SET meta = ?, updated_at = ? WHERE id = ?').bind(meta, now, spaceId.toLowerCase()).run()
  return ok({ meta })
}

/** The owner deletes the space and everything in it. */
export async function deleteSpace(db: D1Database, user: string, spaceId: string): Promise<Result> {
  const m = await membership(db, spaceId, user)
  if (!m) return fail(404, 'not_found')
  if (m.role !== 'owner') return fail(403, 'owner_only')
  const id = spaceId.toLowerCase()
  await db.batch(
    ['space_item_flags', 'space_items', 'space_keys', 'space_members', 'space_invites'].map((t) => db.prepare(`DELETE FROM ${t} WHERE space_id = ?`).bind(id)).concat(db.prepare('DELETE FROM spaces WHERE id = ?').bind(id)),
  )
  await db.prepare('DELETE FROM space_updates WHERE space_id = ?').bind(id).run().catch(() => {})
  // Its earlier versions; the storage totals catch up at the next daily recount.
  await db.prepare('DELETE FROM space_item_revisions WHERE space_id = ?').bind(id).run().catch(() => {})
  return ok(null, 204)
}

/** The owner adds someone, with the current key wrapped for their public key. */
export async function addMember(db: D1Database, user: string, spaceId: string, input: unknown, now = Date.now()): Promise<Result> {
  const b = input as Partial<AddMemberBody> | null
  const who = email(b?.email)
  if (!b || !who || (b.role !== 'editor' && b.role !== 'viewer') || !isB64(b.wrappedKey, MAX_WRAPPED) || !Number.isInteger(b.keyVersion)) return fail(400, 'bad_request')
  const m = await membership(db, spaceId, user)
  if (!m) return fail(404, 'not_found')
  if (m.role !== 'owner') return fail(403, 'owner_only')
  if (b.keyVersion !== m.key_version) return fail(409, 'stale_key', { keyVersion: m.key_version })
  if (!(await db.prepare('SELECT 1 FROM user_keys WHERE user_id = ?').bind(who).first())) return fail(404, 'no_key', { message: 'They need to open NoteFlare once first.' })
  const count = await db.prepare('SELECT COUNT(*) AS n FROM space_members WHERE space_id = ?').bind(spaceId.toLowerCase()).first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_SPACE_MEMBERS) return fail(409, 'too_many_members')
  const res = await db
    .prepare(
      `INSERT INTO space_members (space_id, user_id, role, wrapped_key, key_version, added_by, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(space_id, user_id) DO NOTHING`,
    )
    .bind(spaceId.toLowerCase(), who, b.role, b.wrappedKey, b.keyVersion, user, now)
    .run()
  if (!res.meta.changes) return fail(409, 'already_member')
  // They were waiting as an invite: now they're in.
  await db.prepare('DELETE FROM space_invites WHERE space_id = ? AND email = ?').bind(spaceId.toLowerCase(), who).run()
  return ok({ email: who, role: b.role, addedBy: user, addedAt: now } satisfies SpaceMember, 201)
}

// ---------------------------------------------------------------- pending invites

interface InviteRow {
  space_id: string
  email: string
  role: 'editor' | 'viewer'
  invited_by: string
  created_at: number
  ready: number
}

const INVITE_SELECT = `SELECT i.space_id, i.email, i.role, i.invited_by, i.created_at,
  EXISTS (SELECT 1 FROM user_keys k WHERE k.user_id = i.email) AS ready
  FROM space_invites i`

const toInvite = (r: InviteRow): SpaceInvite => ({ spaceId: r.space_id, email: r.email, role: r.role, invitedBy: r.invited_by, createdAt: r.created_at, ready: !!r.ready })

/** The owner checks the space is theirs: 404 for anyone not in it, 403 for other members. */
async function ownerOf(db: D1Database, spaceId: string, user: string): Promise<Result | null> {
  const m = await membership(db, spaceId, user)
  if (!m) return fail(404, 'not_found')
  if (m.role !== 'owner') return fail(403, 'owner_only')
  return null
}

/** A space's pending invites, each with whether that person has set up NoteFlare yet. Owner only. */
export async function listInvites(db: D1Database, user: string, spaceId: string): Promise<Result> {
  const refused = await ownerOf(db, spaceId, user)
  if (refused) return refused
  const { results } = await db.prepare(`${INVITE_SELECT} WHERE i.space_id = ? ORDER BY i.created_at, i.email`).bind(spaceId.toLowerCase()).all<InviteRow>()
  return ok((results ?? []).map(toInvite))
}

/** Every pending invite to the spaces you own, so your app can say who's ready to add. */
export async function listMyInvites(db: D1Database, user: string): Promise<SpaceInvite[]> {
  const { results } = await db
    .prepare(`${INVITE_SELECT} JOIN spaces s ON s.id = i.space_id AND s.owner_id = ? ORDER BY i.created_at, i.email`)
    .bind(user)
    .all<InviteRow>()
  return (results ?? []).map(toInvite)
}

/**
 * Invite someone who can't be added yet. The server keeps who and with which role; nothing is
 * wrapped for them until the owner's app adds them. Inviting again changes the role.
 */
export async function createInvite(db: D1Database, user: string, spaceId: string, input: unknown, now = Date.now()): Promise<Result> {
  const b = input as { email?: unknown; role?: unknown } | null
  const who = email(b?.email)
  if (!who || who.length > 254 || (b?.role !== 'editor' && b?.role !== 'viewer')) return fail(400, 'bad_request')
  const refused = await ownerOf(db, spaceId, user)
  if (refused) return refused
  if (who === user) return fail(400, 'bad_request')
  const id = spaceId.toLowerCase()
  if (await db.prepare('SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ?').bind(id, who).first()) return fail(409, 'already_member')
  const existing = await db.prepare('SELECT 1 FROM space_invites WHERE space_id = ? AND email = ?').bind(id, who).first()
  if (!existing) {
    const count = await db.prepare('SELECT COUNT(*) AS n FROM space_invites WHERE space_id = ?').bind(id).first<{ n: number }>()
    if ((count?.n ?? 0) >= MAX_SPACE_INVITES) return fail(409, 'too_many_invites')
  }
  await db
    .prepare(
      `INSERT INTO space_invites (space_id, email, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(space_id, email) DO UPDATE SET role = excluded.role`,
    )
    .bind(id, who, b.role, user, now)
    .run()
  const row = await db.prepare(`${INVITE_SELECT} WHERE i.space_id = ? AND i.email = ?`).bind(id, who).first<InviteRow>()
  return ok(toInvite(row!), existing ? 200 : 201)
}

/** The owner takes an invite back. */
export async function deleteInvite(db: D1Database, user: string, spaceId: string, who: string): Promise<Result> {
  const target = email(who)
  if (!target) return fail(400, 'bad_request')
  const refused = await ownerOf(db, spaceId, user)
  if (refused) return refused
  const res = await db.prepare('DELETE FROM space_invites WHERE space_id = ? AND email = ?').bind(spaceId.toLowerCase(), target).run()
  return res.meta.changes ? ok(null, 204) : fail(404, 'not_found')
}

/** The owner changes someone's role between editor and viewer. */
export async function setMemberRole(db: D1Database, user: string, spaceId: string, who: string, input: unknown): Promise<Result> {
  const role = (input as { role?: unknown } | null)?.role
  const target = email(who)
  if (!target || (role !== 'editor' && role !== 'viewer')) return fail(400, 'bad_request')
  const m = await membership(db, spaceId, user)
  if (!m) return fail(404, 'not_found')
  if (m.role !== 'owner') return fail(403, 'owner_only')
  const res = await db.prepare("UPDATE space_members SET role = ? WHERE space_id = ? AND user_id = ? AND role != 'owner'").bind(role, spaceId.toLowerCase(), target).run()
  return res.meta.changes ? ok({ email: target, role }) : fail(404, 'not_found')
}

/**
 * Leave a space. The owner can't (they delete it instead), and removing someone else goes
 * through `rotateSpace`, so they never see what's written after. After a member leaves, the
 * space is marked for the owner's app to move it to a new key.
 */
export async function leaveSpace(db: D1Database, user: string, spaceId: string): Promise<Result> {
  const m = await membership(db, spaceId, user)
  if (!m) return fail(404, 'not_found')
  if (m.role === 'owner') return fail(400, 'owner_cannot_leave')
  const id = spaceId.toLowerCase()
  await db.batch([
    db.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?').bind(id, user),
    db.prepare('DELETE FROM space_item_flags WHERE space_id = ? AND user_id = ?').bind(id, user),
    db.prepare('UPDATE spaces SET rotate_needed = 1 WHERE id = ?').bind(id),
  ])
  return ok(null, 204)
}

/**
 * Move a space to a new key version, removing members in the same step. The new key must be
 * wrapped for exactly the members who stay, and the old key sealed under the new one.
 */
export async function rotateSpace(db: D1Database, user: string, spaceId: string, input: unknown, now = Date.now()): Promise<Result> {
  const b = input as Partial<RotateSpaceBody> | null
  if (!b || !Number.isInteger(b.keyVersion) || !isB64(b.meta, MAX_META) || !isB64(b.previous, MAX_WRAPPED) || !Array.isArray(b.keys) || (b.remove !== undefined && !Array.isArray(b.remove))) {
    return fail(400, 'bad_request')
  }
  const m = await membership(db, spaceId, user)
  if (!m) return fail(404, 'not_found')
  if (m.role !== 'owner') return fail(403, 'owner_only')
  if (b.keyVersion !== m.key_version + 1) return fail(409, 'stale_key', { keyVersion: m.key_version })
  const id = spaceId.toLowerCase()
  const { results } = await db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').bind(id).all<{ user_id: string }>()
  const current = new Set((results ?? []).map((r) => r.user_id))
  const remove = new Set((b.remove ?? []).map(email))
  if (remove.has(null) || remove.has(user) || [...remove].some((r) => !current.has(r!))) return fail(400, 'bad_remove')
  const keys = new Map<string, string>()
  for (const k of b.keys) {
    const who = email(k?.email)
    if (!who || !isB64(k.wrappedKey, MAX_WRAPPED) || keys.has(who)) return fail(400, 'bad_keys')
    keys.set(who, k.wrappedKey)
  }
  const staying = [...current].filter((u) => !remove.has(u))
  if (keys.size !== staying.length || staying.some((u) => !keys.has(u))) return fail(400, 'bad_keys', { message: 'Wrap the new key for every member who stays, and no one else.' })
  await db.batch([
    db.prepare('INSERT INTO space_keys (space_id, version, sealed) VALUES (?, ?, ?)').bind(id, m.key_version, b.previous),
    db.prepare('UPDATE spaces SET key_version = ?, meta = ?, rotate_needed = 0, updated_at = ? WHERE id = ? AND key_version = ?').bind(b.keyVersion, b.meta, now, id, m.key_version),
    ...staying.map((u) => db.prepare('UPDATE space_members SET wrapped_key = ?, key_version = ? WHERE space_id = ? AND user_id = ?').bind(keys.get(u), b.keyVersion, id, u)),
    ...[...remove].flatMap((u) => [
      db.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?').bind(id, u),
      db.prepare('DELETE FROM space_item_flags WHERE space_id = ? AND user_id = ?').bind(id, u),
    ]),
  ])
  return ok((await listSpaces(db, user)).find((s) => s.id === id))
}

/** The key chain: each old version's key, sealed under the next. Members only. */
export async function keyChain(db: D1Database, user: string, spaceId: string): Promise<Result> {
  if (!(await membership(db, spaceId, user))) return fail(404, 'not_found')
  const { results } = await db.prepare('SELECT version, sealed FROM space_keys WHERE space_id = ? ORDER BY version').bind(spaceId.toLowerCase()).all<SpaceKeyLink>()
  return ok(results ?? [])
}

/** Everyone in a space (for live updates); read before a change that may remove some. */
export async function spaceMemberIds(db: D1Database, spaceId: string): Promise<string[]> {
  if (!ID_RE.test(spaceId)) return []
  const { results } = await db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').bind(spaceId.toLowerCase()).all<{ user_id: string }>()
  return (results ?? []).map((r) => r.user_id)
}

// ---------------------------------------------------------------- shared notes

interface ItemRow {
  id: string
  ciphertext: string
  iv: string
  trashed_at: number | null
  version: number
  key_version: number
  created_at: number
  updated_at: number
  updated_by: string
  pinned: number | null
  archived: number | null
  position: number | null
}

const toItem = (r: ItemRow): SpaceItem => ({
  id: r.id,
  ciphertext: r.ciphertext,
  iv: r.iv,
  trashedAt: r.trashed_at,
  version: r.version,
  keyVersion: r.key_version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  updatedBy: r.updated_by,
  pinned: !!r.pinned,
  archived: !!r.archived,
  position: r.position ?? r.created_at,
})

const ITEM_SELECT = `SELECT i.id, i.ciphertext, i.iv, i.trashed_at, i.version, i.key_version, i.created_at, i.updated_at, i.updated_by,
  f.pinned, f.archived, f.position
  FROM space_items i
  JOIN space_members m ON m.space_id = i.space_id AND m.user_id = ?
  LEFT JOIN space_item_flags f ON f.space_id = i.space_id AND f.item_id = i.id AND f.user_id = ?`

/** Shared notes changed after `since`, oldest first, paged like your own notes. */
export async function listItems(db: D1Database, user: string, spaceId: string, since: number, page?: { limit: number; after?: string }): Promise<Result> {
  if (!(await membership(db, spaceId, user))) return fail(404, 'not_found')
  const where = page?.after ? '(i.updated_at > ? OR (i.updated_at = ? AND i.id > ?))' : 'i.updated_at > ?'
  const binds: (string | number)[] = [user, user, spaceId.toLowerCase(), since, ...(page?.after ? [since, page.after] : [])]
  if (page) binds.push(page.limit)
  const { results } = await db
    .prepare(`${ITEM_SELECT} WHERE i.space_id = ? AND ${where} ORDER BY i.updated_at, i.id${page ? ' LIMIT ?' : ''}`)
    .bind(...binds)
    .all<ItemRow>()
  return ok((results ?? []).map(toItem))
}

export async function itemIndex(db: D1Database, user: string, spaceId: string): Promise<Result> {
  if (!(await membership(db, spaceId, user))) return fail(404, 'not_found')
  const { results } = await db.prepare('SELECT id, version FROM space_items WHERE space_id = ?').bind(spaceId.toLowerCase()).all<{ id: string; version: number }>()
  return ok(results ?? [])
}

async function readItem(db: D1Database, user: string, spaceId: string, itemId: string) {
  return db.prepare(`${ITEM_SELECT} WHERE i.space_id = ? AND i.id = ?`).bind(user, user, spaceId.toLowerCase(), itemId.toLowerCase()).first<ItemRow>()
}

export async function getItem(db: D1Database, user: string, spaceId: string, itemId: string): Promise<Result> {
  const row = ID_RE.test(itemId) ? await readItem(db, user, spaceId, itemId) : null
  return row ? ok(toItem(row)) : fail(404, 'not_found')
}

/**
 * Create (baseVersion 0) or update a shared note. Editors and the owner only, under the space's
 * current key; the role and the key version are checked in the statement that writes. The
 * server stamps the trash time, as for your own notes.
 */
export async function putItem(db: D1Database, user: string, spaceId: string, itemId: string, input: unknown, now = Date.now()): Promise<Result> {
  const b = input as Partial<PutSpaceItemBody> | null
  if (
    !ID_RE.test(itemId) ||
    !b ||
    !isB64(b.ciphertext, MAX_NOTE_CIPHERTEXT) ||
    !isB64(b.iv, 24) ||
    !Number.isInteger(b.keyVersion) ||
    !Number.isInteger(b.baseVersion) ||
    (b.trashedAt !== null && !(typeof b.trashedAt === 'number' && Number.isFinite(b.trashedAt)))
  ) {
    return fail(400, 'bad_request')
  }
  const m = await membership(db, spaceId, user)
  if (!m) return fail(404, 'not_found')
  if (m.role === 'viewer') return fail(403, 'read_only')
  if (b.keyVersion !== m.key_version) return fail(409, 'stale_key', { keyVersion: m.key_version })
  const id = spaceId.toLowerCase()
  const item = itemId.toLowerCase()
  const trashed = b.trashedAt !== null ? 1 : 0
  const allowed = `EXISTS (SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ? AND role IN ('owner', 'editor'))
    AND (SELECT key_version FROM spaces WHERE id = ?) = ?`
  const res =
    b.baseVersion === 0
      ? await db
          .prepare(
            `INSERT INTO space_items (space_id, id, ciphertext, iv, trashed_at, version, key_version, created_at, updated_at, updated_by)
             SELECT ?, ?, ?, ?, CASE WHEN ? THEN ? END, 1, ?, ?, ?, ? WHERE ${allowed}
             ON CONFLICT(space_id, id) DO NOTHING`,
          )
          .bind(id, item, b.ciphertext, b.iv, trashed, now, b.keyVersion, now, now, user, id, user, id, b.keyVersion)
          .run()
      : await saveKeeping(
          db,
          db
            .prepare(
              `UPDATE space_items SET ciphertext = ?, iv = ?, trashed_at = CASE WHEN ? THEN COALESCE(trashed_at, ?) END,
                 version = version + 1, key_version = ?, updated_at = ?, updated_by = ?
               WHERE space_id = ? AND id = ? AND version = ? AND ${allowed}`,
            )
            .bind(b.ciphertext, b.iv, trashed, now, b.keyVersion, now, user, id, item, b.baseVersion, id, user, id, b.keyVersion),
          // A save that changed the title or text keeps the copy it replaces, counted as this person's.
          b.keep === true ? keepItemStatement(db, id, item, user, b.baseVersion!, now, { keyVersion: b.keyVersion }) : null,
        ).then(async ({ res, kept }) => {
          if (kept) await countKeptItem(db, user, id, item, b.baseVersion!)
          return res
        })
  const row = await readItem(db, user, id, item)
  if (!res.meta.changes) return row ? fail(409, 'conflict', { current: toItem(row) }) : fail(404, 'not_found')
  return ok(toItem(row!))
}

/** Delete a shared note forever. It must be in the trash; editors and the owner only. */
export async function deleteItem(db: D1Database, user: string, spaceId: string, itemId: string): Promise<Result> {
  const m = await membership(db, spaceId, user)
  if (!m) return fail(404, 'not_found')
  if (m.role === 'viewer') return fail(403, 'read_only')
  const id = spaceId.toLowerCase()
  const item = itemId.toLowerCase()
  // Its earlier versions go in the same batch, only once it's gone.
  const [res] = await batchWith(
    db,
    [db.prepare('DELETE FROM space_items WHERE space_id = ? AND id = ? AND trashed_at IS NOT NULL').bind(id, item)],
    forgetItemStatements(db, id, item, { unlessThere: true }),
  )
  if (!res.meta.changes) return fail(404, 'not_found')
  await db.prepare('DELETE FROM space_item_flags WHERE space_id = ? AND item_id = ?').bind(id, item).run()
  // Its live document goes with it.
  await db.prepare('DELETE FROM space_updates WHERE space_id = ? AND item_id = ?').bind(id, item).run().catch(() => {})
  return ok(null, 204)
}

/** Your own pin, archive and order for a shared note. Any member, viewers included. */
export async function putFlags(db: D1Database, user: string, spaceId: string, itemId: string, input: unknown): Promise<Result> {
  const b = input as Partial<SpaceItemFlags> | null
  if (!b || typeof b.pinned !== 'boolean' || typeof b.archived !== 'boolean' || typeof b.position !== 'number' || !Number.isFinite(b.position)) return fail(400, 'bad_request')
  if (!ID_RE.test(itemId) || !(await readItem(db, user, spaceId, itemId))) return fail(404, 'not_found')
  await db
    .prepare(
      `INSERT INTO space_item_flags (space_id, item_id, user_id, pinned, archived, position) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(space_id, item_id, user_id) DO UPDATE SET pinned = excluded.pinned, archived = excluded.archived, position = excluded.position`,
    )
    .bind(spaceId.toLowerCase(), itemId.toLowerCase(), user, b.pinned ? 1 : 0, b.archived ? 1 : 0, b.position)
    .run()
  return ok(toItem((await readItem(db, user, spaceId, itemId))!))
}

/** Daily: shared notes in the trash for 30 days go, with everyone's flags for them. */
export async function purgeSpaceTrash(db: D1Database, now = Date.now()) {
  const cutoff = now - TRASH_TTL_MS
  await purgeTrashedItemRevisions(db, cutoff)
  await db.batch([
    db.prepare('DELETE FROM space_item_flags WHERE EXISTS (SELECT 1 FROM space_items i WHERE i.space_id = space_item_flags.space_id AND i.id = space_item_flags.item_id AND i.trashed_at < ?)').bind(cutoff),
    db.prepare('DELETE FROM space_items WHERE trashed_at IS NOT NULL AND trashed_at < ?').bind(cutoff),
  ])
  // Live documents of notes that are gone.
  await db
    .prepare('DELETE FROM space_updates WHERE NOT EXISTS (SELECT 1 FROM space_items i WHERE i.space_id = space_updates.space_id AND i.id = space_updates.item_id)')
    .run()
    .catch(() => {})
}

// ---------------------------------------------------------------- backups

/**
 * Your shared notebooks for a backup, as stored: your identity key (private half under your data
 * key), and for each notebook its key wrapped for you, the key chain and its notes outside the
 * trash. Null when you have no identity key or no shared notebooks.
 */
export async function backupSpaces(db: D1Database, user: string): Promise<SpacesBackup | null> {
  const identity = await db.prepare('SELECT public_key, wrapped_private FROM user_keys WHERE user_id = ?').bind(user).first<{ public_key: string; wrapped_private: string }>()
  if (typeof identity?.wrapped_private !== 'string' || typeof identity.public_key !== 'string') return null
  const { results: rows } = await db
    .prepare(
      `SELECT s.id, s.meta, m.key_version, m.wrapped_key FROM spaces s
       JOIN space_members m ON m.space_id = s.id AND m.user_id = ? ORDER BY s.created_at`,
    )
    .bind(user)
    .all<{ id: string; meta: string; key_version: number; wrapped_key: string }>()
  if (!rows?.length) return null
  const spaces: BackupSpace[] = []
  for (const r of rows) {
    const [{ results: chain }, { results: items }] = await Promise.all([
      db.prepare('SELECT version, sealed FROM space_keys WHERE space_id = ? ORDER BY version').bind(r.id).all<SpaceKeyLink>(),
      db
        .prepare(
          `SELECT id, ciphertext, iv, key_version, created_at, updated_at FROM space_items
           WHERE space_id = ? AND trashed_at IS NULL ORDER BY updated_at, id`,
        )
        .bind(r.id)
        .all<{ id: string; ciphertext: string; iv: string; key_version: number; created_at: number; updated_at: number }>(),
    ])
    spaces.push({
      id: r.id,
      meta: r.meta,
      keyVersion: r.key_version,
      wrappedKey: r.wrapped_key,
      chain: chain ?? [],
      items: (items ?? []).map((i) => ({ id: i.id, ciphertext: i.ciphertext, iv: i.iv, keyVersion: i.key_version, createdAt: i.created_at, updatedAt: i.updated_at })),
    })
  }
  return { spacesFor: user, identity: { publicKey: identity.public_key, wrappedPrivate: identity.wrapped_private }, spaces }
}

// ---------------------------------------------------------------- attachments

/** Who owns a shared notebook's stored attachments, in `files` and in R2 keys. */
export const spaceOwner = (spaceId: string) => `space:${spaceId.toLowerCase()}`

/** You may add or remove attachments in this notebook (an owner or editor). */
export async function canWriteSpace(db: D1Database, spaceId: string, user: string) {
  const m = await membership(db, spaceId, user)
  return !!m && m.role !== 'viewer'
}

/** The shared notebook a stored attachment belongs to, when you're in it and may `write` (or just read). */
export async function spaceOfObject(db: D1Database, id: string, user: string, write = false): Promise<string | null> {
  let row: { space_id: string } | null = null
  try {
    row = await db.prepare('SELECT space_id FROM space_objects WHERE id = ?').bind(id.toLowerCase()).first<{ space_id: string }>()
  } catch {
    return null // before the migration that adds the table
  }
  if (!row) return null
  const m = await membership(db, row.space_id, user)
  return m && (!write || m.role !== 'viewer') ? row.space_id : null
}

export async function recordSpaceObject(db: D1Database, id: string, spaceId: string, user: string) {
  await db
    .prepare('INSERT INTO space_objects (id, space_id, created_by, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(id.toLowerCase(), spaceId.toLowerCase(), user, Date.now())
    .run()
}

/** The ids of everything stored for a notebook, to remove them with it. */
export async function spaceObjects(db: D1Database, spaceId: string): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT id FROM space_objects WHERE space_id = ?')
    .bind(spaceId.toLowerCase())
    .all<{ id: string }>()
    .catch(() => ({ results: [] as { id: string }[] }))
  return (results ?? []).map((r) => r.id)
}

export async function forgetSpaceObjects(db: D1Database, ids: string[]) {
  if (ids.length) await db.batch(ids.map((id) => db.prepare('DELETE FROM space_objects WHERE id = ?').bind(id)))
}
