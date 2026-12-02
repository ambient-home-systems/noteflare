import type { AccessEnv } from './auth'

/**
 * Deployment settings: which way people sign in (AUTH_MODE), the Cloudflare Access values when a
 * deployment uses Access, and settings kept in D1 (`settings`).
 *
 * NoteFlare used to create its own Access application from a first-run screen and save its values in
 * D1. That setup is gone (built-in sign-in needs no Access), but values it saved are still read, so a
 * deployment set up that way keeps running in Access mode.
 */

/** Key/value settings kept in D1 (table `settings`). An interface so tests can use a Map. */
export interface SettingsStore {
  get(keys: string[]): Promise<Record<string, string>>
  set(values: Record<string, string>): Promise<void>
  delete(key: string): Promise<void>
}

export function d1Settings(db: D1Database): SettingsStore {
  return {
    async get(keys) {
      try {
        const { results } = await db
          .prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => '?').join(',')})`)
          .bind(...keys)
          .all<{ key: string; value: string }>()
        return Object.fromEntries(results.map((r) => [r.key, r.value]))
      } catch (e) {
        // `bun run deploy` applies migrations after the new code is live: no table yet = nothing saved.
        if (String(e).includes('no such table')) return {}
        throw e
      }
    },
    async set(values) {
      const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      await db.batch(Object.entries(values).map(([k, v]) => stmt.bind(k, v)))
    },
    async delete(key) {
      await db.prepare('DELETE FROM settings WHERE key = ?').bind(key).run()
    },
  }
}

const K = { team: 'access_team_domain', aud: 'access_aud', emails: 'allowed_emails' } as const

/** "todo" is the placeholder the Deploy to Cloudflare form needs, because it refuses empty values. */
export const isUnset = (v?: string) => !v || !v.trim() || v.trim().toLowerCase() === 'todo'

let saved: { at: number; value: Record<string, string> } | null = null
const SAVED_TTL_MS = 10_000

/** Forget the cached settings (after setup, and between tests). */
export function clearSettingsCache() {
  saved = null
}

/**
 * The Access settings in effect. Values set in wrangler.jsonc win; otherwise the ones saved in D1
 * (by the old in-app setup, or `allowed_emails` set by hand). Unset values come back as '' (no Access).
 * A change in D1 is seen within SAVED_TTL_MS while Access isn't set up.
 */
export async function resolveAccess<E extends AccessEnv>(env: E, store: SettingsStore): Promise<E> {
  const emails = isUnset(env.ALLOWED_EMAILS) ? '' : env.ALLOWED_EMAILS!
  if (!isUnset(env.ACCESS_TEAM_DOMAIN) && !isUnset(env.ACCESS_AUD)) return { ...env, ALLOWED_EMAILS: emails }
  // A finished setup never changes, so it is cached for good; "not set up yet" only briefly. While no
  // administrator is named anywhere (a new deployment), read every time: the first one is saved in D1
  // as they finish setting up, and their very next request must already see it, in any isolate.
  const noAdminsYet = !emails && !saved?.value[K.emails]
  if (!saved || (!saved.value[K.aud] && (noAdminsYet || Date.now() - saved.at > SAVED_TTL_MS))) {
    saved = { at: Date.now(), value: await store.get([K.team, K.aud, K.emails]) }
  }
  const s = saved.value
  // No Access: ALLOWED_EMAILS may live in D1 (`allowed_emails`) instead of wrangler.jsonc, so a public
  // repository needn't publish the administrators' addresses. wrangler.jsonc wins when it names any.
  if (!s[K.team] || !s[K.aud]) return { ...env, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: emails || s[K.emails] || '' }
  return { ...env, ACCESS_TEAM_DOMAIN: s[K.team], ACCESS_AUD: s[K.aud], ALLOWED_EMAILS: emails || s[K.emails] || '' }
}

/** True when Access isn't set up (neither its variables nor values saved in D1). */
export const needsSetup = (resolved: AccessEnv) => !resolved.ACCESS_TEAM_DOMAIN || !resolved.ACCESS_AUD

/**
 * Who someone is comes from: `access` (the Cloudflare Access JWT, or DEV_USER_EMAIL on localhost),
 * or `builtin` (NoteFlare's own sign-in; docs/LOGIN-PLAN.md).
 *
 * AUTH_MODE set to "builtin" or "access" (any case, trimmed) decides. Otherwise (unset, "todo", or
 * anything else) it follows the deployment: `access` when Access is set up (its two variables, or the
 * values the old in-app setup saved in D1), or in local development (DEV_USER_EMAIL on localhost stands
 * in for Access); `builtin` otherwise. So an existing Access deployment stays as it is, and a new one
 * signs people in itself.
 */
export type AuthMode = 'access' | 'builtin'

/** AUTH_MODE when it names a mode; null when it's unset or anything else. */
export function explicitAuthMode(value: string | undefined): AuthMode | null {
  const v = isUnset(value) ? '' : value!.trim().toLowerCase()
  return v === 'builtin' || v === 'access' ? v : null
}

/** The mode in effect: AUTH_MODE when it says one, else `access` if Access resolves for this request. */
export function resolveAuthMode(env: { AUTH_MODE?: string }, accessResolves: boolean): AuthMode {
  return explicitAuthMode(env.AUTH_MODE) ?? (accessResolves ? 'access' : 'builtin')
}

/** IOS_SHORTCUT_URL when it is an iCloud Shortcuts link; anything else (or "todo") is ignored. */
export function iosShortcutUrl(value: string | undefined): string | undefined {
  const v = value?.trim()
  return v && /^https:\/\/www\.icloud\.com\/shortcuts\/[A-Za-z0-9]+$/.test(v) ? v : undefined
}
