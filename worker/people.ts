/**
 * Settings → People: who may use NoteFlare besides the administrators.
 *
 * Administrators are ALLOWED_EMAILS (wrangler.jsonc, or the emails the in-app Access setup saved).
 * They can't be added or removed here. People are extra emails or "@domain"s an administrator adds;
 * they live in D1 (`allowed_people`). Only administrators may read or change the list. Removing
 * someone only stops them signing in (within PEOPLE_TTL_MS in other isolates); their data stays.
 */
import { adminList, clearPeopleCache, isAdmin, listMatches, type AccessEnv } from './auth'

export interface Person {
  email: string
  addedBy: string
  addedAt: number
}

export interface PeopleList {
  admins: string[]
  people: Person[]
  /** False with no administrators: then everyone Access lets in may use NoteFlare, and nobody manages the list. */
  editable: boolean
}

type Result = { status: 200 | 201 | 204 | 400 | 403 | 404 | 409; body: unknown }
const fail = (status: Result['status'], error: string): Result => ({ status, body: { error } })

/** A plausible address (one @, a dot in the domain, no spaces) or "@domain", lowercased; null otherwise. */
export function normalizeEntry(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const s = input.trim().toLowerCase()
  if (!s || s.length > 254) return null
  return /^([^\s@,;<>"]+)?@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(s) ? s : null
}

export async function listPeople(db: D1Database, access: AccessEnv, user: string): Promise<Result> {
  if (!isAdmin(user, access)) return fail(403, 'admin_only')
  const { results } = await db
    .prepare('SELECT email, added_by, added_at FROM allowed_people ORDER BY added_at, email')
    .all<{ email: string; added_by: string; added_at: number }>()
  const body: PeopleList = {
    admins: adminList(access),
    people: results.map((r) => ({ email: r.email, addedBy: r.added_by, addedAt: r.added_at })),
    editable: true,
  }
  return { status: 200, body }
}

export async function addPerson(db: D1Database, access: AccessEnv, user: string, input: unknown, now = Date.now()): Promise<Result> {
  if (!isAdmin(user, access)) return fail(403, 'admin_only')
  const email = normalizeEntry((input as { email?: unknown } | null)?.email)
  if (!email) return fail(400, 'invalid_email')
  const admins = adminList(access)
  // An administrator is always allowed; a domain an administrator entry already covers is too.
  if (admins.includes(email) || (!email.startsWith('@') && listMatches(admins, email))) return fail(409, 'is_admin')
  const res = await db
    .prepare('INSERT INTO allowed_people (email, added_by, added_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING')
    .bind(email, user, now)
    .run()
  if (!res.meta.changes) return fail(409, 'already_added')
  clearPeopleCache(db)
  const person: Person = { email, addedBy: user, addedAt: now }
  return { status: 201, body: person }
}

export async function removePerson(db: D1Database, access: AccessEnv, user: string, raw: string): Promise<Result> {
  if (!isAdmin(user, access)) return fail(403, 'admin_only')
  const email = raw.trim().toLowerCase()
  if (adminList(access).includes(email)) return fail(409, 'is_admin')
  const res = await db.prepare('DELETE FROM allowed_people WHERE email = ?').bind(email).run()
  clearPeopleCache(db)
  if (!res.meta.changes) return fail(404, 'not_found')
  return { status: 204, body: null }
}
