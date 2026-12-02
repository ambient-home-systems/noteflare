import { createRemoteJWKSet, jwtVerify } from 'jose'
import { explicitAuthMode } from './setup'

export interface AccessEnv {
  ACCESS_TEAM_DOMAIN: string
  ACCESS_AUD: string
  /** Only set in .dev.vars for local development. Ignored unless the request comes to localhost. */
  DEV_USER_EMAIL?: string
  /**
   * The administrators, checked by the Worker itself on top of the Access policy: comma- or
   * space-separated emails and "@domain" entries. They may also let others in (Settings → People,
   * `isAllowed`). Empty, with nobody added: whoever Access lets in.
   */
  ALLOWED_EMAILS?: string
  /**
   * `access` or `builtin`: where identity comes from (resolveAuthMode in worker/setup.ts,
   * docs/LOGIN-PLAN.md). In built-in mode the Access JWT and DEV_USER_EMAIL are ignored. The /api
   * middleware puts the mode in effect here, so everything after it reads one answer.
   */
  AUTH_MODE?: string
}

export const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** The administrators: the entries of ALLOWED_EMAILS (emails and "@domain"s), lowercased. */
export function adminList(env: Pick<AccessEnv, 'ALLOWED_EMAILS'>): string[] {
  return (env.ALLOWED_EMAILS ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

/** True when the list names this email or its "@domain". */
export function listMatches(list: readonly string[], email: string): boolean {
  const e = email.toLowerCase()
  const domain = e.slice(e.lastIndexOf('@'))
  return list.includes(e) || list.includes(domain)
}

/** An administrator: named by ALLOWED_EMAILS (directly or by "@domain"). With no list there are none. */
export function isAdmin(email: string, env: Pick<AccessEnv, 'ALLOWED_EMAILS'>): boolean {
  const list = adminList(env)
  return list.length > 0 && listMatches(list, email)
}

/** How long an isolate trusts its copy of the people list; a write in the same isolate clears it at once. */
export const PEOPLE_TTL_MS = 30_000
const peopleCache = new WeakMap<object, { at: number; emails: string[] }>()

/** The people an administrator added in Settings → People (D1 `allowed_people`), cached per isolate. */
export async function allowedPeople(db: D1Database, now = Date.now()): Promise<string[]> {
  const hit = peopleCache.get(db)
  if (hit && now - hit.at < PEOPLE_TTL_MS) return hit.emails
  let emails: string[]
  try {
    const { results } = await db.prepare('SELECT email FROM allowed_people').all<{ email: string }>()
    emails = results.map((r) => r.email)
  } catch {
    // The table can't be read (its migration isn't applied yet): nobody added, not cached. Administrators
    // still get in, and with none it stays open as it was before Settings → People existed.
    return []
  }
  peopleCache.set(db, { at: now, emails })
  return emails
}

/** Forget the cached people list (after adding or removing someone). */
export function clearPeopleCache(db: D1Database) {
  peopleCache.delete(db)
}

/**
 * May this verified email use NoteFlare? Administrators (ALLOWED_EMAILS) and the people they added
 * are allowed. With neither, everyone Cloudflare Access lets in is, as before people existed; in
 * built-in mode there is no Access policy behind the list, so then nobody is.
 * Sessions, API tokens and dev mode all ask here.
 */
export async function isAllowed(email: string, env: Pick<AccessEnv, 'ALLOWED_EMAILS' | 'AUTH_MODE'>, db: D1Database): Promise<boolean> {
  const admins = adminList(env)
  if (listMatches(admins, email)) return true
  const people = await allowedPeople(db)
  // The mode in effect is set explicitly on every request path (see the /api middleware).
  if (!admins.length && !people.length) return explicitAuthMode(env.AUTH_MODE) !== 'builtin'
  return listMatches(people, email)
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

function getJwks(teamDomain: string) {
  let jwks = jwksCache.get(teamDomain)
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`))
    jwksCache.set(teamDomain, jwks)
  }
  return jwks
}

/**
 * Verify the JWT Cloudflare Access attaches to each request: who it is, not whether they may use
 * NoteFlare (that's `isAllowed`). Headers are never trusted blindly: signature, issuer and audience
 * are checked. Returns the user's email, or null if the token isn't valid.
 */
export async function getAccessUser(req: Request, env: AccessEnv): Promise<string | null> {
  const teamDomain = env.ACCESS_TEAM_DOMAIN?.replace(/\/+$/, '')

  if (!teamDomain || !env.ACCESS_AUD) {
    // Dev mode: only when Access is NOT configured, DEV_USER_EMAIL is set, AND the request
    // is to localhost. A deployment with DEV_USER_EMAIL set by mistake stays locked (401).
    if (!env.DEV_USER_EMAIL || !LOCAL_HOSTS.has(new URL(req.url).hostname)) return null
    return env.DEV_USER_EMAIL.toLowerCase()
  }

  const token =
    req.headers.get('Cf-Access-Jwt-Assertion') ??
    getCookie(req.headers.get('Cookie'), 'CF_Authorization')
  if (!token) return null

  try {
    const { payload } = await jwtVerify(token, getJwks(teamDomain), {
      issuer: teamDomain,
      audience: env.ACCESS_AUD,
    })
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : null
    return email || null
  } catch {
    return null
  }
}

/**
 * True when a request can't have come through Cloudflare Access: the Access variables
 * are unset, or the request carries no Access token at all. Access adds a token to every
 * request it lets through, so a missing one means no Access application covers this
 * hostname yet. Only used to pick the message a locked-out visitor sees.
 */
export function isAccessMissing(req: Request, env: AccessEnv): boolean {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return true
  return !req.headers.get('Cf-Access-Jwt-Assertion') && !getCookie(req.headers.get('Cookie'), 'CF_Authorization')
}

export function getCookie(header: string | null, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return null
}
