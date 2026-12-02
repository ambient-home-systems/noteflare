import { Hono, type Context, type Next } from 'hono'
import { cors } from 'hono/cors'
import { adminList, getAccessUser, isAccessMissing, isAdmin, isAllowed, LOCAL_HOSTS, type AccessEnv } from './auth'
import { addPerson, listPeople, removePerson } from './people'
import { clearSettingsCache, d1Settings, explicitAuthMode, iosShortcutUrl, isUnset, needsSetup, resolveAccess, resolveAuthMode, type AuthMode } from './setup'
import { clearSessionCache, clearSessionCookie, createSession, endOtherSessions, endSession, endSessionsOfRemoved, hasSessionCookie, purgeSessions, readSessionToken, sessionCookie, verifySession } from './sessions'
import { clearFailures, purgeThrottle, recordFailure, retryAfterMs, throttleKey } from './authThrottle'
import { fakeSalt, forgetOtherDevices, keyMatches, normalizeEmail, parseKey, trustDevice, trustedDevice, verifierOf } from './signIn'
import { confirmTotp, hasTotp, otpauthUri, removeTotp, startTotp, useTotp } from './totp'
import { b64url, fromB64url, relyingParty, saveChallenge, spendChallenge, transportsOf, webauthnUserId } from './webauthn'
import { createInvite, ensureSetupCode, inviteFor, latestInvites, nameFirstAdmin, replaceSetupCode, setupCodeMatches, spendInvite } from './invites'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { generateToken, hashToken, toApiToken, tokenPrefix, verifyToken, type TokenRow } from './tokens'
import { openApiSpec } from './openapi'
import { backupKey, isBackupDate, listBackups, runScheduledBackups, toNote, toVault, type NoteRow, type VaultRow } from './backups'
import { versionInfo, type UpdateEnv } from './updates'
import { notifyLive, notifySpace } from './live'
import * as live from './spaceLive'
const liveStore = live // inside noteRoutes, `live` is its notify helper
import { isRateLimited, rateLimitedBody, RETRY_AFTER_S, type RateLimiter } from './rateLimit'
import { fetchPictures, unfurl, UnfurlError } from './unfurl'
import * as push from './push'
import { addUsage, checkQuota, completeFile, createFile, deleteStored, getFile, keepRetired, maxUploadBytes, purgeRetired, purgeStaleUploads, putPart, recountUsage, retiredIds, retireStored, storageInfo, storageLimitBytes } from './files'
import { checkShareFiles, countShareView, publicShare, purgeShares, revokeNoteShares, setShareFiles, SHARE_COLUMNS, shareFile, sharePage, sharePageHeaders, toShareInfo, type ShareRow } from './shares'
import {
  browserFamily,
  createFileShare,
  listFileShares,
  listShareEvents,
  openFileShare,
  purgeFileShares,
  revokeFileShare,
  revokeFileSharesOf,
  shareData,
  startDownload,
  updateFileShare,
  validKdf,
  type Visit,
} from './fileShares'
import { FILE_SHARE_SW, fileSharePage } from './fileSharePage'
import * as spaces from './spaces'
import * as revisions from './revisions'
import {
  BATCH_MAX_BYTES,
  BATCH_MAX_NOTES,
  MAX_ATTACHMENT_BYTES,
  MAX_NOTE_CIPHERTEXT,
  MAX_PASSKEYS,
  SIGNIN_PRF_SALT,
  MAX_SHARES_PER_USER,
  SHARE_DAYS,
  SHARE_ID_RE,
  MAX_TOKENS_PER_USER,
  type BatchNoteItem,
  type BatchResult,
  type CreateTokenBody,
  type CreateTokenResponse,
  type CreateShareBody,
  type ReplaceShareBody,
  type ShareInfo,
  type UpdateShareBody,
  type EncryptedNote,
  type KdfParams,
  type MeResponse,
  type SignInStatus,
  type MoveNoteBody,
  type PasskeyRecord,
  type PutNoteBody,
  type SpaceRole,
  type TokenScope,
  type VaultRecord,
} from '../shared/types'

interface Env extends AccessEnv, UpdateEnv, push.PushEnv {
  DB: D1Database
  ASSETS: Fetcher
  /** Optional R2 bucket for encrypted attachments. Without it the feature is off. */
  ATTACHMENTS?: R2Bucket
  /** Durable Object namespace for live sync. Without it other devices pick changes up by polling. */
  LIVE?: DurableObjectNamespace
  /** Live editing rooms, one per shared notebook (worker/roomObject.ts). */
  ROOMS?: DurableObjectNamespace
  /** Optional per-IP limits (wrangler.jsonc `ratelimits`). Without them nothing is limited. */
  TOKEN_LIMITER?: RateLimiter
  /** Per-IP limit on the sign-in routes a stranger can call (built-in sign-in). */
  AUTH_LIMITER?: RateLimiter
  /** Per-IP limit on fetching pages for bookmark previews. */
  UNFURL_LIMITER?: RateLimiter
  /** Largest file, in MB before encryption (default 250). */
  MAX_UPLOAD_MB?: string
  /** The most each person's attachments may take, in MB; unset for no limit. */
  MAX_STORAGE_MB_PER_USER?: string
  /**
   * The hostname public links are served on (no Access application in front of it). That host
   * serves only the shared-link pages and their API; the vault never loads there. Unset: links
   * are served on this deployment's own host, as before.
   */
  SHARE_HOST?: string
  /** An iCloud Shortcuts link (https://www.icloud.com/shortcuts/…) the iPhone capture section offers. */
  IOS_SHORTCUT_URL?: string
  /** Per-IP limit on the public link routes. */
  SHARE_LIMITER?: RateLimiter
  /** Per-IP limit on push subscriptions and the reminder schedule. */
  PUSH_LIMITER?: RateLimiter
}

export { LiveSync } from './liveObject'
export { SpaceRoom } from './roomObject'

type Vars = {
  user: string
  scope: TokenScope
  via: 'session' | 'token'
  access: AccessEnv
  /** Built-in sign-in: the id of the session row this request came with. Unset in Access mode. */
  sessionId?: string
  /** How this request is signed in: resolved once (modeFor), the same answer everywhere after. */
  mode?: AuthMode
}
type Ctx = Context<{ Bindings: Env; Variables: Vars }>

const MAX_CIPHERTEXT = MAX_NOTE_CIPHERTEXT // ~384 KB plaintext / note
/** Largest page of GET /notes. */
const MAX_NOTES_PAGE = 1000
const ID_RE = /^[0-9a-f-]{36}$/i
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/
/** Encryption adds an IV, an auth tag and the hidden file name and type to each attachment. */
const MAX_BLOB_BYTES = MAX_ATTACHMENT_BYTES + 4096
const TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
/** Same bounds the clients enforce before deriving a key (see KDF_LIMITS in packages/client). */
const KDF_LIMITS = { memoryKiB: [19 * 1024, 256 * 1024], iterations: [2, 16], parallelism: [1, 4] } as const
const inRange = (v: unknown, [lo, hi]: readonly [number, number]) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi

/**
 * Two mounts of the same routes:
 * - /api      — the web app. Authenticated by Cloudflare Access (browser session).
 * - /api/v1   — the public API for other clients. Authenticated by personal access
 *               tokens (`Authorization: Bearer nf_…`), never by cookies, so it is
 *               safe to open to any origin with CORS.
 */
const api = new Hono<{ Bindings: Env; Variables: Vars }>()
const isV1 = (c: Ctx) => c.req.path.startsWith('/api/v1/')

/**
 * The sign-in routes a stranger may call (built-in sign-in, docs/LOGIN-PLAN.md). They have no
 * identity, are `404` in Access mode, and pass the per-IP AUTH_LIMITER before any D1 work.
 * Every other /api/auth route needs a signed-in session like the rest of /api.
 */
const PUBLIC_AUTH_PATH = /^\/api\/auth\/(?:prelogin|login|recover|passkey\/(?:options|verify)|invite\/(?:check|redeem)|bootstrap)$/

api.use('*', async (c, next) => {
  // Sign-in is for the web app only: never under /api/v1, where a token would reach it.
  if (isV1(c) && c.req.path.startsWith('/api/v1/auth/')) return c.json({ error: 'not_found' }, 404)
  const mode = await modeFor(c)
  if (mode === 'builtin' && !isV1(c)) {
    // With NoteFlare's own cookie, a change must come from NoteFlare's own pages (on top of the
    // SameSite=Strict cookie and the JSON rule below).
    if (c.req.method !== 'GET' && !sameOriginOrLocal(c)) {
      return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403, { 'Cache-Control': 'no-store' })
    }
  }
  if (PUBLIC_AUTH_PATH.test(c.req.path)) {
    if (mode !== 'builtin') return c.json({ error: 'not_found' }, 404, { 'Cache-Control': 'no-store' })
    if (await isRateLimited(c.env.AUTH_LIMITER, c.req.raw)) return tooMany(c, { 'Cache-Control': 'no-store' })
    if (c.req.method === 'POST' && !c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
      return c.json({ error: 'unsupported_media_type', message: 'Send JSON with Content-Type: application/json.' }, 415, { 'Cache-Control': 'no-store' })
    }
    await next()
    c.header('Cache-Control', 'no-store')
    return
  }

  const access = await accessFor(c)
  if (isV1(c)) {
    const m = /^Bearer\s+(\S+)$/i.exec(c.req.header('Authorization') ?? '')
    if (!m) return unauthorized(c, 'unauthorized', 'Send a NoteFlare API token: Authorization: Bearer nf_…')
    if (await isRateLimited(c.env.TOKEN_LIMITER, c.req.raw)) return tooMany(c)
    const t = await verifyToken(c.env.DB, m[1], c.executionCtx)
    // A token stops working when its owner is no longer allowed (ALLOWED_EMAILS, or Settings → People).
    if (!t || !(await isAllowed(t.user, access, c.env.DB))) return unauthorized(c, 'invalid_token', 'This token is unknown, revoked or expired.')
    c.set('user', t.user)
    c.set('scope', t.scope)
    c.set('via', 'token')
    c.set('access', access)
  } else if (mode === 'builtin') {
    // Built-in sign-in: NoteFlare's own session cookie only. An Access JWT and DEV_USER_EMAIL are ignored.
    const token = readSessionToken(c.req.raw)
    const session = token ? await verifySession(c.env.DB, token, c.executionCtx) : null
    if (!session) {
      const firstRun = await isFirstRun(c.env.DB)
      // The first-run and locked-out screens point at the setup code, so it must exist to be read.
      if (c.req.path === '/api/me') await setupCodeOnce(c.env.DB)
      const body = {
        error: 'unauthorized',
        login: 'builtin',
        ...(firstRun && { firstRun: true }),
        // Nobody can be let in without an administrator: the first-run screen says to set ALLOWED_EMAILS.
        ...(firstRun && !adminList(access).length && { noAdmins: true }),
      }
      // A cookie that no longer signs in is removed, so the browser stops sending it.
      return c.json(body, 401, hasSessionCookie(c.req.raw) ? { 'Set-Cookie': clearSessionCookie(c.req.raw) } : {})
    }
    if (!(await isAllowed(session.user, access, c.env.DB))) return c.json({ error: 'not_allowed', email: session.user }, 403)
    c.set('user', session.user)
    c.set('scope', 'write')
    c.set('via', 'session')
    c.set('access', access)
    c.set('sessionId', session.id)
  } else {
    const user = await getAccessUser(c.req.raw, access)
    if (!user) {
      // Tell a deployment that chose Access without setting it up apart from an expired session
      // (see isAccessMissing): the app then points to the Access guide.
      const reason = isAccessMissing(c.req.raw, access)
        ? { reason: 'access_not_set_up' }
        : {}
      return c.json({ error: 'unauthorized', ...reason }, 401)
    }
    // Who they are is settled (Access, or dev mode); whether they may use NoteFlare is checked here,
    // in dev mode too. The answer names only their own address, never the list.
    if (!(await isAllowed(user, access, c.env.DB))) return c.json({ error: 'not_allowed', email: user }, 403)
    c.set('user', user)
    c.set('scope', 'write')
    c.set('via', 'session')
    c.set('access', access)
  }

  // A JSON body forces a CORS preflight for cross-site requests, which blocks
  // form/text-plain CSRF against the cookie-authenticated web API.
  if (c.req.method === 'POST' && !c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return c.json({ error: 'unsupported_media_type', message: 'Send JSON with Content-Type: application/json.' }, 415)
  }

  await next()
  // Responses that set their own Cache-Control keep it; everything else is no-store.
  // (a WebSocket upgrade response has immutable headers)
  if (c.res.status !== 101 && !c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store')
})

function tooMany(c: Context, headers: Record<string, string> = {}) {
  return c.json(rateLimitedBody, 429, { 'Retry-After': String(RETRY_AFTER_S), ...headers })
}

// Once made, the setup code is only ever replaced: ensured once per isolate. Best effort.
const setupCodeMade = new WeakSet<object>()
async function setupCodeOnce(db: D1Database) {
  if (setupCodeMade.has(db)) return
  await ensureSetupCode(db).then(() => setupCodeMade.add(db), () => {})
}

// Once a vault exists it never stops existing, so that answer is kept for the isolate's life.
const hasVaults = new WeakSet<object>()
/** True while this deployment has no vault at all: the built-in sign-in shows its first-run screen. */
async function isFirstRun(db: D1Database): Promise<boolean> {
  if (hasVaults.has(db)) return false
  // Best effort: a failed lookup must not turn "sign in" into a server error; it reads as "not first run".
  try {
    const row = await db.prepare('SELECT 1 FROM vaults LIMIT 1').first()
    if (row) hasVaults.add(db)
    return !row
  } catch {
    return false
  }
}

function unauthorized(c: Ctx, error: string, message: string) {
  return c.json({ error, message }, 401, { 'WWW-Authenticate': 'Bearer realm="noteflare"' })
}

const needWrite = async (c: Ctx, next: Next) => {
  if (c.get('scope') !== 'write') {
    return c.json({ error: 'forbidden', message: 'This token is read-only. Create a token with write access.' }, 403)
  }
  await next()
}

/** Things only the signed-in owner may do in the browser: managing keys and tokens. */
const sessionOnly = async (c: Ctx, next: Next) => {
  if (c.get('via') !== 'session') {
    return c.json({ error: 'forbidden', message: 'Only available from the NoteFlare web app.' }, 403)
  }
  await next()
}

// ---------- User & vault ----------

// This deployment's version and, when UPDATE_CHECK_REPO is set, the newest release on GitHub.
api.get('/version', async (c) => c.json(await versionInfo(c.env, { force: c.req.query('refresh') === '1' })))

api.get('/me', async (c) => {
  const row = await c.env.DB.prepare('SELECT 1 FROM vaults WHERE user_id = ?')
    .bind(c.get('user'))
    .first()
  const me: MeResponse = {
    email: c.get('user'),
    hasVault: !!row,
    auth: c.get('via'),
    scope: c.get('scope'),
    attachments: !!c.env.ATTACHMENTS,
    maxUploadBytes: maxUploadBytes(c.env.MAX_UPLOAD_MB),
    ...(c.env.SHARE_HOST && { shareOrigin: `https://${c.env.SHARE_HOST}` }),
    ...(iosShortcutUrl(c.env.IOS_SHORTCUT_URL) && { iosShortcutUrl: iosShortcutUrl(c.env.IOS_SHORTCUT_URL) }),
  }
  if (c.get('via') !== 'session') return c.json(me)
  // The web app only: whether Settings → People is yours to manage, and whether anyone manages it.
  const access = c.get('access')
  const builtin = c.get('mode') === 'builtin' ? { login: 'builtin' as const } : {}
  return c.json({ ...me, admin: isAdmin(c.get('user'), access), peopleManaged: adminList(access).length > 0, ...builtin })
})

/** The vault record and its passkeys, as GET /api/vault serves it (also once someone signs in). */
async function vaultRecordFor(db: D1Database, user: string): Promise<VaultRecord | null> {
  const row = await db.prepare('SELECT kdf, wrapped_dek, recovery_dek, version FROM vaults WHERE user_id = ?').bind(user).first<VaultRow>()
  if (!row) return null
  return { ...toVault(row), passkeys: await listPasskeys(db, user) }
}

const isMissingColumn = (e: unknown) => /no such (column|table)|has no column named/.test(String(e))

interface VerifierRow {
  auth_verifier: string | null
  recovery_verifier: string | null
}

/** The account's verifiers; both null before migration 0020 is applied. Null when there is no vault. */
async function verifiersOf(db: D1Database, user: string): Promise<VerifierRow | null> {
  try {
    return await db.prepare('SELECT auth_verifier, recovery_verifier FROM vaults WHERE user_id = ?').bind(user).first<VerifierRow>()
  } catch (e) {
    if (!isMissingColumn(e)) throw e
    const exists = await db.prepare('SELECT 1 FROM vaults WHERE user_id = ?').bind(user).first()
    return exists ? { auth_verifier: null, recovery_verifier: null } : null
  }
}

/**
 * Which ways to sign in this account has, and whether this browser is trusted for it. No secrets.
 * Best effort: GET /api/vault serves it beside the record unlocking needs, so a failing lookup
 * reads as "not set up" (the app then offers to set it up, which the server checks) and never
 * stops the vault from being served.
 */
async function signInStatus(db: D1Database, req: Request, user: string, device?: boolean): Promise<SignInStatus> {
  const v = await verifiersOf(db, user).catch(() => null)
  return {
    passphrase: !!v?.auth_verifier,
    recovery: !!v?.recovery_verifier,
    totp: await hasTotp(db, user).catch(() => false),
    device: device ?? !!(await trustedDevice(db, req, user).catch(() => null)),
  }
}

api.get('/vault', async (c) => {
  const record = await vaultRecordFor(c.env.DB, c.get('user'))
  if (!record) return c.json({ error: 'not_found' }, 404)
  // The web app also learns which ways to sign in are set up (API clients get the record as before).
  if (c.get('via') !== 'session') return c.json<VaultRecord>(record)
  return c.json<VaultRecord>({ ...record, signIn: await signInStatus(c.env.DB, c.req.raw, c.get('user')) })
})

const KEY_NAMES = ['authKey', 'recoveryAuthKey', 'currentAuthKey', 'currentRecoveryAuthKey'] as const
type SignInKeys = Record<(typeof KEY_NAMES)[number], Uint8Array | null>

/** The sign-in keys a request sends: each absent (null) or 32 bytes. Null when one is malformed. */
function readKeys(body: Record<string, unknown>): SignInKeys | null {
  const out = {} as SignInKeys
  for (const name of KEY_NAMES) {
    if (body[name] === undefined || body[name] === null) {
      out[name] = null
      continue
    }
    const key = parseKey(body[name])
    if (!key) return null
    out[name] = key
  }
  return out
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])

/** Trust this browser for the signed-in person, adding its cookie to the response. */
async function trustThisDevice(c: Ctx, user: string): Promise<boolean> {
  const cookie = await trustDevice(c.env.DB, c.req.raw, user, browserFamily(c.req.header('User-Agent')))
  if (cookie) c.header('Set-Cookie', cookie, { append: true })
  return !!cookie
}

/**
 * Create the vault (version = 0) or change it (version = current version): the passphrase, the
 * recovery code, or both. With built-in sign-in the request also carries sign-in keys:
 * - creating needs both (`authKey`, `recoveryAuthKey`), whose hashes become the verifiers;
 * - changing a vault that has a verifier needs `currentAuthKey` or `currentRecoveryAuthKey` to match;
 *   one with no verifier at all (made before sign-in keys) is changed as before, from any session;
 * - a vault with no recovery verifier yet takes an update that brings `recoveryAuthKey` alone, and
 *   keeps it, so someone who has the code but no recovery verifier can still set a new passphrase;
 * - a new passphrase brings its new `authKey`, a new recovery code its `recoveryAuthKey`.
 * A new passphrase ends the person's other sessions and forgets their other trusted devices.
 */
/** A vault record as sent, checked against the safe bounds: its KDF settings as stored (JSON), or null. */
function vaultKdfOf(body: unknown): string | null {
  const b = body as (VaultRecord & Record<string, unknown>) | null
  if (
    !b ||
    typeof b !== 'object' ||
    !isB64(b.wrappedDek, 256) ||
    !isB64(b.recoveryDek, 256) ||
    b.kdf?.name !== 'argon2id' ||
    !isB64(b.kdf.salt, 64) ||
    b.kdf.salt.length < 24 || // ≥ 16 bytes
    !inRange(b.kdf.memoryKiB, KDF_LIMITS.memoryKiB) ||
    !inRange(b.kdf.iterations, KDF_LIMITS.iterations) ||
    !inRange(b.kdf.parallelism, KDF_LIMITS.parallelism) ||
    !Number.isInteger(b.version) ||
    b.version < 0
  ) {
    return null
  }
  return JSON.stringify({ name: 'argon2id', salt: b.kdf.salt, memoryKiB: b.kdf.memoryKiB, iterations: b.kdf.iterations, parallelism: b.kdf.parallelism })
}

/** Create a vault with both verifiers. False when the person already has one. */
async function insertVault(db: D1Database, user: string, kdf: string, rec: VaultRecord, authKey: Uint8Array, recoveryAuthKey: Uint8Array, now: number): Promise<boolean> {
  let res: D1Result
  try {
    res = await db
      .prepare(
        `INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at, auth_verifier, recovery_verifier)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING`,
      )
      .bind(user, kdf, rec.wrappedDek, rec.recoveryDek, now, now, await verifierOf(authKey), await verifierOf(recoveryAuthKey))
      .run()
  } catch (e) {
    if (!isMissingColumn(e)) throw e
    // Migration 0020 isn't applied yet (`bun run deploy` applies it after the Worker): saved as
    // before, without verifiers; the app saves them on a later unlock.
    res = await db
      .prepare(
        `INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT(user_id) DO NOTHING`,
      )
      .bind(user, kdf, rec.wrappedDek, rec.recoveryDek, now, now)
      .run()
  }
  return !!res.meta.changes
}

api.put('/vault', sessionOnly, async (c) => {
  const body = await c.req.json<VaultRecord & Record<string, unknown>>().catch(() => null)
  const kdf = vaultKdfOf(body)
  if (!body || !kdf) return c.json({ error: 'bad_request' }, 400)
  const keys = readKeys(body)
  if (!keys) return c.json({ error: 'bad_request' }, 400)
  const db = c.env.DB
  const user = c.get('user')
  const now = Date.now()

  if (body.version === 0) {
    if (!keys.authKey || !keys.recoveryAuthKey) {
      return c.json({ error: 'sign_in_keys_required', message: 'Send authKey and recoveryAuthKey with a new vault.' }, 400)
    }
    if (!(await insertVault(db, user, kdf, body, keys.authKey, keys.recoveryAuthKey, now))) return c.json({ error: 'conflict' }, 409)
    // Whoever just set the passphrase and the code has signed in fully on this browser.
    await trustThisDevice(c, user)
    return c.json({ version: 1 })
  }

  let row: (VerifierRow & { kdf: string; wrapped_dek: string; recovery_dek: string }) | null
  try {
    row = await db
      .prepare('SELECT kdf, wrapped_dek, recovery_dek, auth_verifier, recovery_verifier FROM vaults WHERE user_id = ?')
      .bind(user)
      .first()
  } catch (e) {
    if (!isMissingColumn(e)) throw e
    // Before migration 0020 there are no verifiers: the update as it always was.
    const res = await db
      .prepare(
        `UPDATE vaults SET kdf = ?, wrapped_dek = ?, recovery_dek = ?, version = version + 1, updated_at = ?
         WHERE user_id = ? AND version = ?`,
      )
      .bind(kdf, body.wrappedDek, body.recoveryDek, now, user, body.version)
      .run()
    if (!res.meta.changes) return c.json({ error: 'conflict' }, 409)
    return c.json({ version: body.version + 1 })
  }
  if (!row) return c.json({ error: 'conflict' }, 409)

  if (row.auth_verifier || row.recovery_verifier) {
    const byPassphrase = await keyMatches(keys.currentAuthKey, row.auth_verifier)
    const byCode = await keyMatches(keys.currentRecoveryAuthKey, row.recovery_verifier)
    // No recovery verifier yet: the code's key, sent with the update, is taken as the first one.
    const firstRecovery =
      !row.recovery_verifier && !!keys.recoveryAuthKey && (!keys.currentRecoveryAuthKey || sameBytes(keys.currentRecoveryAuthKey, keys.recoveryAuthKey))
    if (!byPassphrase && !byCode && !firstRecovery) {
      return c.json({ error: 'wrong_key', message: 'Prove it is you: send currentAuthKey or currentRecoveryAuthKey.' }, 403)
    }
  }

  const passphraseChanged = kdf !== row.kdf || body.wrappedDek !== row.wrapped_dek
  const codeChanged = body.recoveryDek !== row.recovery_dek
  // A verifier must follow the secret it checks: never left behind for a passphrase or code that no longer opens the vault.
  if (passphraseChanged && row.auth_verifier && !keys.authKey) return c.json({ error: 'auth_key_required' }, 400)
  if (codeChanged && row.recovery_verifier && !keys.recoveryAuthKey) return c.json({ error: 'recovery_auth_key_required' }, 400)
  const hash = async (k: Uint8Array | null) => (k ? verifierOf(k) : null)
  const authVerifier = passphraseChanged ? await hash(keys.authKey) : (row.auth_verifier ?? (await hash(keys.authKey)))
  const recoveryVerifier = codeChanged ? await hash(keys.recoveryAuthKey) : (row.recovery_verifier ?? (await hash(keys.recoveryAuthKey)))

  // The verifiers checked above must still be the ones saved over (no change in between).
  const res = await db
    .prepare(
      `UPDATE vaults SET kdf = ?, wrapped_dek = ?, recovery_dek = ?, auth_verifier = ?, recovery_verifier = ?, version = version + 1, updated_at = ?
       WHERE user_id = ? AND version = ? AND auth_verifier IS ? AND recovery_verifier IS ?`,
    )
    .bind(kdf, body.wrappedDek, body.recoveryDek, authVerifier, recoveryVerifier, now, user, body.version, row.auth_verifier, row.recovery_verifier)
    .run()
  if (!res.meta.changes) return c.json({ error: 'conflict' }, 409)
  if (passphraseChanged) {
    // A new passphrase: every other way in that rested on the old one ends. This browser stays.
    await endOtherSessions(db, user, c.get('sessionId') ?? null)
    await forgetOtherDevices(db, user, await trustedDevice(db, c.req.raw, user, now))
  }
  return c.json({ version: body.version + 1 })
})

/**
 * Save the sign-in keys of a vault made before they existed (the app sends them, unasked, on the
 * first unlock with the passphrase), and trust this browser. The rules of PUT /vault: the first
 * verifier from any session; after that only with `currentAuthKey` or `currentRecoveryAuthKey`.
 * Works in both modes: that's how accounts get ready while still behind Access.
 */
api.put('/auth/verifier', sessionOnly, async (c) => {
  const body = (await jsonBody(c)) as Record<string, unknown> | null
  const keys = body && typeof body === 'object' ? readKeys(body) : null
  if (!keys) return c.json({ error: 'bad_request' }, 400)
  const db = c.env.DB
  const user = c.get('user')
  const row = await verifiersOf(db, user)
  if (!row) return c.json({ error: 'not_found' }, 404)
  if (row.auth_verifier) {
    const proven = (await keyMatches(keys.currentAuthKey, row.auth_verifier)) || (await keyMatches(keys.currentRecoveryAuthKey, row.recovery_verifier))
    if (!proven) return c.json({ error: 'wrong_key' }, 403)
  } else if (!keys.authKey) {
    return c.json({ error: 'bad_request', message: 'Send authKey.' }, 400)
  }
  const authVerifier = row.auth_verifier ?? (await verifierOf(keys.authKey!))
  const recoveryVerifier = row.recovery_verifier ?? (keys.recoveryAuthKey ? await verifierOf(keys.recoveryAuthKey) : null)
  if (authVerifier !== row.auth_verifier || recoveryVerifier !== row.recovery_verifier) {
    let res: D1Result
    try {
      res = await db
        .prepare('UPDATE vaults SET auth_verifier = ?, recovery_verifier = ? WHERE user_id = ? AND auth_verifier IS ? AND recovery_verifier IS ?')
        .bind(authVerifier, recoveryVerifier, user, row.auth_verifier, row.recovery_verifier)
        .run()
    } catch (e) {
      if (!isMissingColumn(e)) throw e
      return c.json({ error: 'not_ready', message: 'Apply the database migrations first.' }, 503)
    }
    if (!res.meta.changes) return c.json({ error: 'conflict' }, 409)
  }
  const device = await trustThisDevice(c, user)
  return c.json<SignInStatus>(await signInStatus(db, c.req.raw, user, device || undefined))
})

// ---------- Built-in sign-in: passphrase and recovery code (public; see PUBLIC_AUTH_PATH) ----------
// None of these handlers has an identity (c.get('user') is unset), and none logs what it receives.

/** Default KDF settings, as the clients' DEFAULT_KDF: what an address with no vault is told. */
const DEFAULT_KDF_PARAMS = { memoryKiB: 64 * 1024, iterations: 3, parallelism: 1 } as const

function tooManyAttempts(c: Ctx, waitMs: number) {
  const s = Math.max(1, Math.ceil(waitMs / 1000))
  return c.json({ error: 'too_many_attempts', retryAfter: s }, 429, { 'Retry-After': String(s) })
}

const invalidCredentials = (c: Ctx) => c.json({ error: 'invalid_credentials' }, 401)

/** A full or passphrase sign-in worked: a session (and, when `trust`, this browser trusted), and the vault record. */
async function signedIn(c: Ctx, user: string, trust: boolean) {
  const db = c.env.DB
  const record = await vaultRecordFor(db, user)
  if (!record) return invalidCredentials(c)
  const browser = browserFamily(c.req.header('User-Agent'))
  const session = await createSession(db, user, browser)
  c.header('Set-Cookie', sessionCookie(c.req.raw, session.token), { append: true })
  const device = trust ? await trustThisDevice(c, user) : true
  return c.json<VaultRecord>({ ...record, signIn: await signInStatus(db, c.req.raw, user, device) })
}

/** The throttle key for an attempt: this browser's, when it is trusted for the account; the address's otherwise. */
async function attemptKey(c: Ctx, email: string, now: number) {
  const deviceId = await trustedDevice(c.env.DB, c.req.raw, email, now)
  return { deviceId, key: await throttleKey(deviceId ? 'device' : 'account', deviceId ?? email) }
}

// The KDF settings to derive with. An address with no vault, or not allowed, gets the defaults and a
// salt that is fake but stable for it, so known and unknown addresses look the same.
api.post('/auth/prelogin', async (c) => {
  const body = (await jsonBody(c)) as { email?: unknown } | null
  const email = normalizeEmail(body?.email)
  if (!email) return c.json({ error: 'bad_request' }, 400)
  const db = c.env.DB
  const row = await db.prepare('SELECT kdf FROM vaults WHERE user_id = ?').bind(email).first<{ kdf: string }>()
  const allowed = await isAllowed(email, await accessFor(c), db)
  let kdf: KdfParams = { name: 'argon2id', salt: await fakeSalt(db, email), ...DEFAULT_KDF_PARAMS }
  if (row && allowed) {
    const k = JSON.parse(row.kdf) as KdfParams
    kdf = { name: 'argon2id', salt: k.salt, memoryKiB: k.memoryKiB, iterations: k.iterations, parallelism: k.parallelism }
  }
  return c.json({ kdf })
})

// Passphrase sign-in. A browser not trusted for the account also needs an authenticator code; only a
// right key ever hears that. Wrong keys, wrong codes and unknown addresses count toward the back-off.
api.post('/auth/login', async (c) => {
  const body = (await jsonBody(c)) as { email?: unknown; authKey?: unknown; totp?: unknown } | null
  const email = normalizeEmail(body?.email)
  const key = parseKey(body?.authKey)
  const code = typeof body?.totp === 'string' ? body.totp.replace(/\s/g, '') : body?.totp == null ? null : false
  if (!email || !key || code === false) return c.json({ error: 'bad_request' }, 400)
  const db = c.env.DB
  const now = Date.now()
  const attempt = await attemptKey(c, email, now)
  const wait = await retryAfterMs(db, attempt.key, now)
  if (wait) return tooManyAttempts(c, wait)

  const verifiers = await verifiersOf(db, email).catch(() => null)
  if (!(await keyMatches(key, verifiers?.auth_verifier))) {
    await recordFailure(db, attempt.key, now)
    return invalidCredentials(c)
  }
  if (!(await isAllowed(email, await accessFor(c), db))) return c.json({ error: 'not_allowed', email }, 403)
  if (!attempt.deviceId) {
    const methods = (await hasTotp(db, email)) ? ['totp'] : []
    if (code === null) return c.json({ error: 'second_factor_required', methods }, 401)
    if (!methods.length || !(await useTotp(db, email, code, now))) {
      await recordFailure(db, attempt.key, now)
      return c.json({ error: 'invalid_code', methods }, 401)
    }
  }
  await clearFailures(db, attempt.key)
  return signedIn(c, email, !attempt.deviceId)
})

// Recovery-code sign-in: the code is 125 random bits, so it signs in on its own and trusts the browser.
api.post('/auth/recover', async (c) => {
  const body = (await jsonBody(c)) as { email?: unknown; recoveryAuthKey?: unknown } | null
  const email = normalizeEmail(body?.email)
  const key = parseKey(body?.recoveryAuthKey)
  if (!email || !key) return c.json({ error: 'bad_request' }, 400)
  const db = c.env.DB
  const now = Date.now()
  const attempt = await attemptKey(c, email, now)
  const wait = await retryAfterMs(db, attempt.key, now)
  if (wait) return tooManyAttempts(c, wait)

  const verifiers = await verifiersOf(db, email).catch(() => null)
  if (!(await keyMatches(key, verifiers?.recovery_verifier))) {
    await recordFailure(db, attempt.key, now)
    return invalidCredentials(c)
  }
  if (!(await isAllowed(email, await accessFor(c), db))) return c.json({ error: 'not_allowed', email }, 403)
  await clearFailures(db, attempt.key)
  return signedIn(c, email, true)
})

// ---------- Built-in sign-in: invites, sign-in links and the setup code (public; see PUBLIC_AUTH_PATH) ----------

/** The new vault a joining person or the first administrator sends: the record and both sign-in keys. Null when anything is off. */
function newVaultOf(body: { vault?: unknown; authKey?: unknown; recoveryAuthKey?: unknown } | null) {
  const kdf = vaultKdfOf(body?.vault)
  const authKey = parseKey(body?.authKey)
  const recoveryAuthKey = parseKey(body?.recoveryAuthKey)
  if (!kdf || !authKey || !recoveryAuthKey || (body!.vault as VaultRecord).version !== 0) return null
  return { kdf, record: body!.vault as VaultRecord, authKey, recoveryAuthKey }
}

const hasVault = async (db: D1Database, email: string) => !!(await db.prepare('SELECT 1 FROM vaults WHERE user_id = ?').bind(email).first())

// Who a link is for, and whether they already have a vault (then it is a sign-in link). Used, expired
// and unknown links all get the same 404.
api.post('/auth/invite/check', async (c) => {
  const body = (await jsonBody(c)) as { token?: unknown } | null
  const email = await inviteFor(c.env.DB, body?.token)
  if (!email) return c.json({ error: 'invalid_link' }, 404)
  return c.json({ email, hasVault: await hasVault(c.env.DB, email) })
})

// Use a link: someone new sends their new vault (made in their browser) and both sign-in keys;
// someone with a vault is signed in once. Either way the browser is trusted. Single use.
api.post('/auth/invite/redeem', async (c) => {
  const body = (await jsonBody(c)) as { token?: string; vault?: unknown; authKey?: unknown; recoveryAuthKey?: unknown } | null
  const db = c.env.DB
  const email = await inviteFor(db, body?.token)
  if (!email) return c.json({ error: 'invalid_link' }, 404)
  if (!(await isAllowed(email, await accessFor(c), db))) return c.json({ error: 'not_allowed', email }, 403)
  const existing = await hasVault(db, email)
  const fresh = existing ? null : newVaultOf(body)
  // Checked before the link is spent, so a bad request doesn't use it up.
  if (!existing && !fresh) return c.json({ error: 'vault_required' }, 400)
  if (!(await spendInvite(db, body!.token!))) return c.json({ error: 'invalid_link' }, 404)
  if (fresh) await insertVault(db, email, fresh.kdf, fresh.record, fresh.authKey, fresh.recoveryAuthKey, Date.now())
  return signedIn(c, email, true)
})

// The first administrator, or one locked out: an address named in ALLOWED_EMAILS (not by "@domain")
// and the setup code from D1. While no administrator is named anywhere (a new deployment), the code
// alone decides: the address given becomes the first administrator, saved in D1. That is no weaker:
// reading the code takes control of the Cloudflare account, which could name anyone in ALLOWED_EMAILS.
// Without a vault yet, the first call says so (the code isn't used up); the second brings the new
// vault. The code is replaced after each use, so only one first administrator can ever be named.
api.post('/auth/bootstrap', async (c) => {
  const body = (await jsonBody(c)) as { email?: unknown; setupCode?: unknown; vault?: unknown; authKey?: unknown; recoveryAuthKey?: unknown } | null
  const db = c.env.DB
  const email = normalizeEmail(body?.email)
  const admins = adminList(await accessFor(c))
  const first = admins.length === 0
  const listed = !!email && (first || admins.includes(email))
  const code = await setupCodeMatches(db, body?.setupCode)
  if (!listed || !code) return invalidCredentials(c)
  const existing = await hasVault(db, email!)
  const fresh = existing ? null : newVaultOf(body)
  if (!existing && !fresh) return c.json({ error: 'vault_required' }, body?.vault === undefined ? 409 : 400)
  if (!(await replaceSetupCode(db, code))) return invalidCredentials(c)
  if (first) {
    // The code is spent (one winner); name them unless an administrator was named meanwhile.
    const named = await nameFirstAdmin(db, email!)
    clearSettingsCache()
    if (!named && !adminList(await accessFor(c)).includes(email!)) return invalidCredentials(c)
  }
  if (fresh) await insertVault(db, email!, fresh.kdf, fresh.record, fresh.authKey, fresh.recoveryAuthKey, Date.now())
  return signedIn(c, email!, true)
})

// ---------- Signed-in browsers and trusted browsers (Settings → Security) ----------

api.get('/auth/sessions', sessionOnly, async (c) => {
  const current = c.get('sessionId')
  const { results } = await c.env.DB.prepare('SELECT id, browser, created_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC')
    .bind(c.get('user'))
    .all<{ id: string; browser: string | null; created_at: number; last_seen_at: number }>()
    .catch(() => ({ results: [] as never[] }))
  return c.json(results.map((r) => ({ id: r.id, browser: r.browser, createdAt: r.created_at, lastSeenAt: r.last_seen_at, current: r.id === current })))
})

// End one of your sessions, or (no id) every one but this.
api.delete('/auth/sessions/:id', sessionOnly, async (c) => {
  const res = await c.env.DB.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').bind(c.req.param('id') ?? '', c.get('user')).run()
  clearSessionCache(c.env.DB)
  return res.meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404)
})
api.delete('/auth/sessions', sessionOnly, async (c) => {
  await endOtherSessions(c.env.DB, c.get('user'), c.get('sessionId') ?? null)
  return c.body(null, 204)
})

api.get('/auth/devices', sessionOnly, async (c) => {
  const db = c.env.DB
  const user = c.get('user')
  const current = await trustedDevice(db, c.req.raw, user).catch(() => null)
  const { results } = await db
    .prepare('SELECT id, browser, created_at, last_used_at, expires_at FROM trusted_devices WHERE user_id = ? AND expires_at > ? ORDER BY last_used_at DESC')
    .bind(user, Date.now())
    .all<{ id: string; browser: string | null; created_at: number; last_used_at: number | null; expires_at: number }>()
    .catch(() => ({ results: [] as never[] }))
  return c.json(
    results.map((r) => ({ id: r.id, browser: r.browser, createdAt: r.created_at, lastUsedAt: r.last_used_at, expiresAt: r.expires_at, current: r.id === current })),
  )
})

// Forget a trusted browser: the passphrase alone no longer signs in there.
api.delete('/auth/devices/:id', sessionOnly, async (c) => {
  const res = await c.env.DB.prepare('DELETE FROM trusted_devices WHERE id = ? AND user_id = ?').bind(c.req.param('id') ?? '', c.get('user')).run()
  return res.meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404)
})

// ---------- Authenticator app (signed in, either mode) ----------

// Start setting one up: the secret, as text and as the otpauth:// address for a QR code. It counts once confirmed.
api.post('/auth/totp', sessionOnly, async (c) => {
  const user = c.get('user')
  const secret = await startTotp(c.env.DB, user)
  return c.json({ secret, uri: otpauthUri(secret, user) })
})

// Confirm with a code from the app. Replacing one already set up also needs the passphrase's key.
api.post('/auth/totp/confirm', sessionOnly, async (c) => {
  const body = (await jsonBody(c)) as { code?: unknown; currentAuthKey?: unknown } | null
  const code = typeof body?.code === 'string' ? body.code.replace(/\s/g, '') : ''
  const db = c.env.DB
  const user = c.get('user')
  if (await hasTotp(db, user)) {
    const v = await verifiersOf(db, user)
    if (!(await keyMatches(parseKey(body?.currentAuthKey), v?.auth_verifier))) return c.json({ error: 'wrong_key' }, 403)
  }
  if (!(await confirmTotp(db, user, code))) return c.json({ error: 'invalid_code' }, 400)
  return c.json({ totp: true })
})

// Remove it: needs the passphrase's key.
api.delete('/auth/totp', sessionOnly, async (c) => {
  const body = (await jsonBody(c)) as { currentAuthKey?: unknown } | null
  const db = c.env.DB
  const user = c.get('user')
  const v = await verifiersOf(db, user)
  if (!(await keyMatches(parseKey(body?.currentAuthKey), v?.auth_verifier))) return c.json({ error: 'wrong_key' }, 403)
  await removeTotp(db, user)
  return c.body(null, 204)
})

// ---------- Passkeys ----------
// Extra wrapped copies of the data key, one per passkey (WebAuthn PRF). The wrapping key
// is derived in the browser from the passkey's PRF output; the server never sees it.
// A passkey added through the server's challenge (phase 3 of docs/LOGIN-PLAN.md) also signs in:
// the server verified its registration and keeps its public key. Older ones only unlock.

interface PasskeyRow {
  id: string
  name: string
  salt: string
  wrapped_dek: string
  created_at: number
  sign_in?: number
}

const CREDENTIAL_ID_RE = /^[A-Za-z0-9_-]{16,1400}$/

async function listPasskeys(db: D1Database, user: string): Promise<PasskeyRecord[]> {
  let rows: PasskeyRow[]
  try {
    try {
      rows = (
        await db
          .prepare('SELECT id, name, salt, wrapped_dek, created_at, public_key IS NOT NULL AS sign_in FROM passkeys WHERE user_id = ? ORDER BY created_at')
          .bind(user)
          .all<PasskeyRow>()
      ).results
    } catch (e) {
      if (!isMissingColumn(e) || String(e).includes('no such table')) throw e
      // Migration 0020 not applied yet: every passkey only unlocks.
      rows = (await db.prepare('SELECT id, name, salt, wrapped_dek, created_at FROM passkeys WHERE user_id = ? ORDER BY created_at').bind(user).all<PasskeyRow>()).results
    }
  } catch {
    return [] // migration not applied yet: no passkeys
  }
  return (rows ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    salt: r.salt,
    wrappedDek: r.wrapped_dek,
    createdAt: r.created_at,
    ...(r.sign_in ? { signIn: true } : {}),
  }))
}

/**
 * Add a passkey's wrapped copy of the data key. With `registration` (what navigator.credentials.create
 * returned, as JSON, for a challenge from POST /api/auth/passkeys/options), the server verifies it
 * (challenge, origin, RP ID, user verified) and keeps the public key, so the passkey also signs in;
 * its PRF salt must then be SIGNIN_PRF_SALT. Without, it only unlocks, as before.
 */
api.post('/passkeys', sessionOnly, async (c) => {
  const body = await c.req.json<Partial<PasskeyRecord> & { registration?: unknown }>().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 64) : ''
  if (
    !body ||
    typeof body.id !== 'string' ||
    !CREDENTIAL_ID_RE.test(body.id) ||
    !name ||
    !isB64(body.salt, 64) ||
    body.salt.length < 43 || // ≥ 32 bytes
    !isB64(body.wrappedDek, 256)
  ) {
    return c.json({ error: 'bad_request' }, 400)
  }
  const db = c.env.DB
  const user = c.get('user')
  const count = await db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?').bind(user).first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_PASSKEYS) {
    return c.json({ error: 'too_many_passkeys', message: `Remove a passkey first (limit ${MAX_PASSKEYS}).` }, 409)
  }
  const rec: PasskeyRecord = { id: body.id, name, salt: body.salt, wrappedDek: body.wrappedDek, createdAt: Date.now() }

  if (body.registration === undefined) {
    const res = await db
      .prepare(
        `INSERT INTO passkeys (user_id, id, name, salt, wrapped_dek, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, id) DO NOTHING`,
      )
      .bind(user, rec.id, rec.name, rec.salt, rec.wrappedDek, rec.createdAt)
      .run()
    if (!res.meta.changes) return c.json({ error: 'conflict' }, 409)
    return c.json(rec, 201)
  }

  const rp = relyingParty(c.req.raw, c.env.SHARE_HOST)
  if (!rp) return c.json({ error: 'not_found' }, 404)
  if (body.salt !== SIGNIN_PRF_SALT || !body.registration || typeof body.registration !== 'object') return c.json({ error: 'bad_request' }, 400)
  // A passkey that signs in is a way in without the passphrase, so adding one needs the passphrase's
  // sign-in key, as changing the vault does: a session alone (stolen, or from a sign-in link) can't
  // give itself a lasting way back in.
  const v = await verifiersOf(db, user)
  if (v?.auth_verifier && !(await keyMatches(parseKey((body as { currentAuthKey?: unknown }).currentAuthKey), v.auth_verifier))) {
    return c.json({ error: 'wrong_key' }, 403)
  }
  let info: NonNullable<Awaited<ReturnType<typeof verifyRegistrationResponse>>['registrationInfo']>
  try {
    const v = await verifyRegistrationResponse({
      response: body.registration as RegistrationResponseJSON,
      expectedChallenge: spendChallenge(db, 'register', user),
      expectedOrigin: rp.origins,
      expectedRPID: rp.rpID,
      requireUserVerification: true,
    })
    if (!v.verified || !v.registrationInfo?.userVerified) throw new Error('not verified')
    info = v.registrationInfo
  } catch {
    // The library's reason is not passed on or logged: it can quote what was sent.
    return c.json({ error: 'invalid_registration' }, 400)
  }
  if (info.credential.id !== rec.id) return c.json({ error: 'bad_request' }, 400)
  try {
    const res = await db
      .prepare(
        `INSERT INTO passkeys (user_id, id, name, salt, wrapped_dek, created_at, public_key, counter, transports, backed_up)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO NOTHING`,
      )
      .bind(
        user,
        rec.id,
        rec.name,
        rec.salt,
        rec.wrappedDek,
        rec.createdAt,
        b64url(info.credential.publicKey),
        info.credential.counter,
        JSON.stringify(info.credential.transports ?? []),
        info.credentialBackedUp ? 1 : 0,
      )
      .run()
    if (!res.meta.changes) return c.json({ error: 'conflict' }, 409)
  } catch (e) {
    // The same credential id on another account (the sign-in index is unique).
    if (/UNIQUE/i.test(String(e))) return c.json({ error: 'conflict' }, 409)
    throw e
  }
  return c.json<PasskeyRecord>({ ...rec, signIn: true }, 201)
})

api.delete('/passkeys/:id', sessionOnly, async (c) => {
  const res = await c.env.DB.prepare('DELETE FROM passkeys WHERE user_id = ? AND id = ?')
    .bind(c.get('user'), c.req.param('id') ?? '')
    .run()
  return res.meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404)
})

// A challenge for adding a passkey that signs in (signed in, either mode: accounts get ready behind Access).
// Discoverable, user verification required, no attestation; the account's sign-in passkeys are excluded
// (never the older unlock-only ones, or the authenticator would refuse to make their replacement).
api.post('/auth/passkeys/options', sessionOnly, async (c) => {
  const rp = relyingParty(c.req.raw, c.env.SHARE_HOST)
  if (!rp) return c.json({ error: 'not_found' }, 404)
  const db = c.env.DB
  const user = c.get('user')
  let handle: string | null
  try {
    handle = await webauthnUserId(db, user)
  } catch (e) {
    if (!isMissingColumn(e)) throw e
    // Migration 0020 not applied yet: the app adds a passkey that only unlocks, as before.
    return c.json({ error: 'not_ready' }, 503)
  }
  if (!handle) return c.json({ error: 'not_found' }, 404)
  const { results } = await db
    .prepare('SELECT id, transports FROM passkeys WHERE user_id = ? AND public_key IS NOT NULL')
    .bind(user)
    .all<{ id: string; transports: string | null }>()
  const options = await generateRegistrationOptions({
    rpName: 'NoteFlare',
    rpID: rp.rpID,
    userName: user,
    userDisplayName: user,
    userID: fromB64url(handle),
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: results.map((r) => ({ id: r.id, transports: transportsOf(r.transports) })),
    supportedAlgorithmIDs: [-7, -257],
  })
  await saveChallenge(db, options.challenge, 'register', user)
  return c.json(options)
})

// ---------- Built-in sign-in: passkeys (public; see PUBLIC_AUTH_PATH) ----------

// A challenge for signing in with any of this site's passkeys: no address asked, no list of credentials.
api.post('/auth/passkey/options', async (c) => {
  const rp = relyingParty(c.req.raw, c.env.SHARE_HOST)
  if (!rp) return c.json({ error: 'not_found' }, 404)
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: 'required', allowCredentials: [] })
  await saveChallenge(c.env.DB, options.challenge, 'signin', null)
  return c.json(options)
})

// The passkey's answer: found by credential id among passkeys that sign in, its signature checked
// against the stored public key and a challenge from this server. The PRF output never comes here.
// Failures are one answer, and not counted per account: there is nothing to guess.
api.post('/auth/passkey/verify', async (c) => {
  const body = (await jsonBody(c)) as { id?: unknown; response?: { userHandle?: unknown } } | null
  const rp = relyingParty(c.req.raw, c.env.SHARE_HOST)
  if (!rp) return c.json({ error: 'not_found' }, 404)
  if (!body || typeof body !== 'object' || typeof body.id !== 'string' || !CREDENTIAL_ID_RE.test(body.id)) return c.json({ error: 'bad_request' }, 400)
  const db = c.env.DB
  const row = await db
    .prepare(
      `SELECT p.user_id, p.public_key, p.counter, p.transports, v.webauthn_user_id FROM passkeys p
       JOIN vaults v ON v.user_id = p.user_id WHERE p.id = ? AND p.public_key IS NOT NULL`,
    )
    .bind(body.id)
    .first<{ user_id: string; public_key: string; counter: number | null; transports: string | null; webauthn_user_id: string | null }>()
    .catch(() => null)
  // The handle the authenticator returns must be this account's.
  const handle = body.response?.userHandle
  if (!row || (handle !== undefined && handle !== null && handle !== row.webauthn_user_id)) return invalidCredentials(c)
  let counter: number
  try {
    const v = await verifyAuthenticationResponse({
      response: body as AuthenticationResponseJSON,
      expectedChallenge: spendChallenge(db, 'signin', null),
      expectedOrigin: rp.origins,
      expectedRPID: rp.rpID,
      credential: { id: body.id, publicKey: fromB64url(row.public_key), counter: row.counter ?? 0, transports: transportsOf(row.transports) },
      requireUserVerification: true,
    })
    if (!v.verified || !v.authenticationInfo.userVerified) throw new Error('not verified')
    counter = v.authenticationInfo.newCounter
  } catch {
    return invalidCredentials(c)
  }
  await db.prepare('UPDATE passkeys SET counter = ? WHERE id = ? AND user_id = ?').bind(counter, body.id, row.user_id).run()
  if (!(await isAllowed(row.user_id, await accessFor(c), db))) return c.json({ error: 'not_allowed', email: row.user_id }, 403)
  return signedIn(c, row.user_id, true)
})

// ---------- Live sync ----------

/**
 * Is this request from one of our own pages? The Origin must be this request's own, scheme and port
 * included, so an http page can't pass for the https app. Used for every write with built-in sign-in,
 * and for live sync's socket upgrades in both modes (browsers send the cookie with cross-site upgrades).
 * In development a page on another localhost port passes too: Vite serves the app on :5173 and
 * proxies /api to the Worker on :8787. Only when the request itself is to localhost.
 */
function sameOriginOrLocal(c: Ctx) {
  try {
    const own = new URL(c.req.url)
    const origin = new URL(c.req.header('Origin') ?? '')
    return origin.origin === own.origin || (LOCAL_HOSTS.has(own.hostname) && LOCAL_HOSTS.has(origin.hostname))
  } catch {
    return false // no or malformed Origin ("null" included)
  }
}

/** Your own notes' live documents are under your data key, which has one version. */
const OWN_KEY_VERSION = 1

// WebSocket for the web app: the user's other open devices hear about changes (ids and versions only).
api.get('/live', sessionOnly, async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') return c.json({ error: 'upgrade_required' }, 426)
  if (!sameOriginOrLocal(c)) return c.json({ error: 'forbidden' }, 403)
  if (!c.env.LIVE) return c.json({ error: 'live_disabled' }, 501)
  const stub = c.env.LIVE.get(c.env.LIVE.idFromName(c.get('user')))
  return stub.fetch(new Request('https://live/connect', c.req.raw))
})

// Live editing of your own notes between your devices: your room (the same kind as a shared
// notebook's, worker/roomObject.ts), and a note's live document (its encrypted entries, under
// your data key) for an app joining a session.
api.get('/live/notes', sessionOnly, async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') return c.json({ error: 'upgrade_required' }, 426)
  if (!sameOriginOrLocal(c)) return c.json({ error: 'forbidden' }, 403)
  if (!c.env.ROOMS) return c.json({ error: 'live_disabled' }, 501)
  const headers = new Headers(c.req.raw.headers)
  headers.set('X-Member', c.get('user'))
  headers.set('X-Role', 'owner')
  headers.set('X-Key-Version', String(OWN_KEY_VERSION))
  headers.set('X-Own-Notes', '1')
  return c.env.ROOMS.get(c.env.ROOMS.idFromName(`user:${c.get('user')}`)).fetch(new Request('https://room/connect', { headers }))
})

api.get('/notes/:id/live', sessionOnly, async (c) => {
  const item = (c.req.param('id') ?? '').toLowerCase()
  if (!ID_RE.test(item)) return c.json({ error: 'not_found' }, 404)
  const after = Number(c.req.query('after') ?? 0)
  return c.json({ entries: await live.listEntries(c.env.DB, { user: c.get('user') }, item, Number.isSafeInteger(after) && after > 0 ? after : 0) })
})

// ---------- Notes, and protected notes ----------

/**
 * Two tables with the same rows: your notes (`/notes`, also for API tokens) and your protected
 * notes (`/protected`, the web app only). A protected note is encrypted with the same data key
 * under its own additional data (`protected:<id>`), and the app fetches and decrypts it only
 * after you prove it's you again. Keeping it in a table of its own means no list, search, export
 * or token ever reaches it by accident.
 */
type NoteTable = 'notes' | 'protected_notes'
const otherTable = (t: NoteTable): NoteTable => (t === 'notes' ? 'protected_notes' : 'notes')

function noteRoutes(prefix: string, table: NoteTable) {
  // Protected notes are for the signed-in owner in the browser only: never an API token.
  if (table === 'protected_notes') {
    api.use(prefix, sessionOnly)
    api.use(`${prefix}/*`, sessionOnly)
  }
  const live = (c: Ctx, changes: { id: string; version: number }[]) =>
    notifyLive(c.env, c.executionCtx, c.get('user'), changes, table === 'protected_notes' ? 'protected' : undefined)

  /**
   * Notes changed after `since` (server ms timestamp), oldest first. `since=0` returns everything.
   * With `limit`, one page: for the next, pass the last row's `updatedAt` as `since` and its id as
   * `after`. Rows are ordered by (updated_at, id), so rows sharing a time are never skipped or repeated.
   */
  api.get(prefix, async (c) => {
    const since = Number(c.req.query('since') ?? 0) || 0
    const limitParam = c.req.query('limit')
    const after = c.req.query('after')
    const limit = limitParam === undefined ? null : Number(limitParam)
    if ((limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > MAX_NOTES_PAGE)) || (after !== undefined && !ID_RE.test(after))) {
      return c.json({ error: 'bad_request' }, 400)
    }
    const user = c.get('user')
    const where = after ? '(updated_at > ? OR (updated_at = ? AND id > ?))' : 'updated_at > ?'
    const binds: (string | number)[] = after ? [user, since, since, after] : [user, since]
    if (limit) binds.push(limit)
    const { results } = await c.env.DB.prepare(
      `SELECT id, ciphertext, iv, pinned, archived, trashed_at, position, version, created_at, updated_at
       FROM ${table} WHERE user_id = ? AND ${where} ORDER BY updated_at, id${limit ? ' LIMIT ?' : ''}`,
    )
      .bind(...binds)
      .all<NoteRow>()
    return c.json<EncryptedNote[]>(results.map(toNote))
  })

  /** Ids and versions of every note, so clients can drop notes deleted on another device. */
  api.get(`${prefix}/index`, async (c) => {
    const { results } = await c.env.DB.prepare(`SELECT id, version FROM ${table} WHERE user_id = ?`)
      .bind(c.get('user'))
      .all<{ id: string; version: number }>()
    return c.json(results)
  })

  api.get(`${prefix}/:id`, async (c) => {
    const id = c.req.param('id') ?? ''
    if (!ID_RE.test(id)) return c.json({ error: 'bad_request' }, 400)
    const row = await getNote(c.env.DB, c.get('user'), id, table)
    return row ? c.json<EncryptedNote>(toNote(row)) : c.json({ error: 'not_found' }, 404)
  })

  api.put(`${prefix}/:id`, needWrite, async (c) => {
    const id = c.req.param('id') ?? ''
    const body = await c.req.json<PutNoteBody>().catch(() => null)
    if (!ID_RE.test(id) || !isValidNoteBody(body) || !Number.isInteger(body.baseVersion)) {
      return c.json({ error: 'bad_request' }, 400)
    }
    const user = c.get('user')
    const now = Date.now()
    const trashed = body.trashedAt !== null ? 1 : 0

    // The trash time is the server's: the client only says whether the note is in the trash.
    // A device with a wrong clock must not get a note purged early (the cron deletes 30 days
    // after this time), and a note that stays in the trash keeps the time it went there.
    // A save that changed the title or text keeps the copy it replaces (see worker/revisions.ts).
    const scope = revisions.scopeOf(table)
    const keep = body.keep === true && body.baseVersion > 0 ? revisions.keepNoteStatement(c.env.DB, scope, user, id, body.baseVersion, now) : null
    const res =
      body.baseVersion === 0
        ? await c.env.DB.prepare(
            `INSERT INTO ${table} (id, user_id, ciphertext, iv, pinned, archived, trashed_at, position, version, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? THEN ? END, ?, 1, ?, ?) ON CONFLICT(user_id, id) DO NOTHING`,
          )
            .bind(id, user, body.ciphertext, body.iv, body.pinned ? 1 : 0, body.archived ? 1 : 0, trashed, now, body.position, now, now)
            .run()
        : await revisions
            .saveKeeping(
              c.env.DB,
              c.env.DB.prepare(
                `UPDATE ${table} SET ciphertext = ?, iv = ?, pinned = ?, archived = ?,
                   trashed_at = CASE WHEN ? THEN COALESCE(trashed_at, ?) END, position = ?,
                   version = version + 1, updated_at = ?
                 WHERE user_id = ? AND id = ? AND version = ?`,
              ).bind(body.ciphertext, body.iv, body.pinned ? 1 : 0, body.archived ? 1 : 0, trashed, now, body.position, now, user, id, body.baseVersion),
              keep,
            )
            .then(async ({ res, kept }) => {
              if (kept) await revisions.countKeptNote(c.env.DB, user, scope, id, body.baseVersion)
              return res
            })

    // A note moved to the trash stops being shared; restoring it doesn't bring its links back.
    if (res.meta.changes && body.trashedAt !== null && table === 'notes') await revokeNoteShares(c.env.DB, user, id)
    const row = await getNote(c.env.DB, user, id, table)
    if (!res.meta.changes) {
      // Conflict: return the current server copy so the client can resolve it.
      return row ? c.json({ error: 'conflict', current: toNote(row) }, 409) : c.json({ error: 'not_found' }, 404)
    }
    live(c, [{ id, version: row!.version }])
    return c.json<EncryptedNote>(toNote(row!))
  })

  /**
   * Create many notes in one call (used by Markdown import).
   * Runs as one D1 batch (a single transaction); ids that already exist are skipped.
   */
  api.post(`${prefix}/batch`, needWrite, async (c) => {
    const len = Number(c.req.header('Content-Length') ?? 0)
    if (len > BATCH_MAX_BYTES) return c.json({ error: 'too_large' }, 413)

    const body = await c.req.json<{ notes: BatchNoteItem[] }>().catch(() => null)
    const notes = body?.notes
    if (!Array.isArray(notes) || notes.length === 0 || notes.length > BATCH_MAX_NOTES) {
      return c.json({ error: 'bad_request' }, 400)
    }
    for (const n of notes) {
      if (!isValidNoteBody(n) || !ID_RE.test(n.id)) return c.json({ error: 'bad_request' }, 400)
    }
    if (new Set(notes.map((n) => n.id)).size !== notes.length) return c.json({ error: 'bad_request' }, 400)

    const user = c.get('user')
    const now = Date.now()
    // As for a single note, the server stamps the trash time.
    const stmt = c.env.DB.prepare(
      `INSERT INTO ${table} (id, user_id, ciphertext, iv, pinned, archived, trashed_at, position, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? THEN ? END, ?, 1, ?, ?) ON CONFLICT(user_id, id) DO NOTHING`,
    )
    const results = await c.env.DB.batch(
      notes.map((n) =>
        stmt.bind(n.id, user, n.ciphertext, n.iv, n.pinned ? 1 : 0, n.archived ? 1 : 0, n.trashedAt !== null ? 1 : 0, now, n.position, now, now),
      ),
    )

    const out: BatchResult = { created: [], skipped: [] }
    results.forEach((r, i) => {
      if (r.meta.changes) out.created.push({ id: notes[i].id, version: 1, createdAt: now, updatedAt: now })
      else out.skipped.push(notes[i].id)
    })
    live(c, out.created.map(({ id, version }) => ({ id, version })))
    return c.json(out)
  })

  // Earlier versions (web app only; see worker/revisions.ts). Protected is session-only already.
  const scope = revisions.scopeOf(table)
  const noteId = (c: Ctx) => {
    const id = c.req.param('id') ?? ''
    return ID_RE.test(id) ? id : null
  }
  api.get(`${prefix}/:id/revisions`, sessionOnly, async (c) => {
    const id = noteId(c)
    return id ? send(c, await revisions.listNoteRevisions(c.env.DB, c.get('user'), scope, id)) : c.json({ error: 'bad_request' }, 400)
  })
  api.post(`${prefix}/:id/revisions`, sessionOnly, async (c) => {
    const id = noteId(c)
    return id ? send(c, await revisions.keepNoteNow(c.env.DB, c.get('user'), scope, id, await jsonBody(c))) : c.json({ error: 'bad_request' }, 400)
  })
  api.delete(`${prefix}/:id/revisions`, sessionOnly, async (c) => {
    const id = noteId(c)
    return id ? send(c, await revisions.deleteNoteRevisions(c.env.DB, c.get('user'), scope, id)) : c.json({ error: 'bad_request' }, 400)
  })
  api.get(`${prefix}/:id/revisions/:version`, sessionOnly, async (c) => {
    const id = noteId(c)
    const v = revisions.parseVersion(c.req.param('version'))
    return id && v ? send(c, await revisions.getNoteRevision(c.env.DB, c.get('user'), scope, id, v)) : c.json({ error: 'bad_request' }, 400)
  })
  api.delete(`${prefix}/:id/revisions/:version`, sessionOnly, async (c) => {
    const id = noteId(c)
    const v = revisions.parseVersion(c.req.param('version'))
    return id && v ? send(c, await revisions.deleteNoteRevisions(c.env.DB, c.get('user'), scope, id, v)) : c.json({ error: 'bad_request' }, 400)
  })

  /** Delete forever (only notes already in the trash). */
  api.delete(`${prefix}/:id`, needWrite, async (c) => {
    const id = c.req.param('id') ?? ''
    const user = c.get('user')
    // Its earlier versions go with it, in the same batch, only once it's gone.
    const [res] = await revisions.batchWith(
      c.env.DB,
      [c.env.DB.prepare(`DELETE FROM ${table} WHERE user_id = ? AND id = ? AND trashed_at IS NOT NULL`).bind(user, id)],
      revisions.forgetNoteStatements(c.env.DB, user, revisions.scopeOf(table), id, { unlessIn: table }),
    )
    if (!res.meta.changes) return c.json({ error: 'not_found' }, 404)
    if (table === 'notes') {
      await revokeNoteShares(c.env.DB, c.get('user'), id)
      await liveStore.forgetEntries(c.env.DB, { user: c.get('user') }, id)
    }
    live(c, [{ id, version: 0 }])
    return c.body(null, 204)
  })
}

/**
 * Move a note between your notes and your protected notes, in one transaction: the row arrives
 * on the other side (its new ciphertext, under the other additional data; the same id, flags,
 * position and creation time) and leaves this side, or nothing happens. `baseVersion` is the
 * version the app last had, as for a save. Moving into Protected ends the note's shared links.
 */
api.post('/protected/move', sessionOnly, async (c) => {
  const body = await c.req.json<MoveNoteBody>().catch(() => null)
  if (!body || !ID_RE.test(body.id) || (body.to !== 'protected' && body.to !== 'notes') || !Number.isInteger(body.baseVersion) || body.baseVersion < 1) {
    return c.json({ error: 'bad_request' }, 400)
  }
  if (!isB64(body.ciphertext, MAX_CIPHERTEXT) || !isB64(body.iv, 24)) return c.json({ error: 'bad_request' }, 400)
  const user = c.get('user')
  const to: NoteTable = body.to === 'protected' ? 'protected_notes' : 'notes'
  const from = otherTable(to)
  const now = Date.now()
  // The note's earlier versions on the side it leaves go too, once it has left: the other side
  // uses other additional data, and history left behind would defeat the move.
  const [inserted, deleted] = await revisions.batchWith(c.env.DB, [
    c.env.DB.prepare(
      `INSERT INTO ${to} (id, user_id, ciphertext, iv, pinned, archived, trashed_at, position, version, created_at, updated_at)
       SELECT id, user_id, ?, ?, pinned, archived, trashed_at, position, 1, created_at, ?
       FROM ${from} WHERE user_id = ? AND id = ? AND version = ?
       ON CONFLICT(user_id, id) DO NOTHING`,
    ).bind(body.ciphertext, body.iv, now, user, body.id, body.baseVersion),
    // Only once that row is there: the same transaction, so the two can't come apart.
    c.env.DB.prepare(
      `DELETE FROM ${from} WHERE user_id = ? AND id = ? AND version = ?
       AND EXISTS (SELECT 1 FROM ${to} WHERE user_id = ? AND id = ? AND updated_at = ? AND ciphertext = ?)`,
    ).bind(user, body.id, body.baseVersion, user, body.id, now, body.ciphertext),
  ], revisions.forgetNoteStatements(c.env.DB, user, revisions.scopeOf(from), body.id, { unlessIn: from }))
  if (!inserted.meta.changes || !deleted.meta.changes) {
    const current = await getNote(c.env.DB, user, body.id, from)
    if (!current) return c.json({ error: 'not_found' }, 404)
    if (current.version !== body.baseVersion) return c.json({ error: 'conflict', current: toNote(current) }, 409)
    return c.json({ error: 'exists' }, 409)
  }
  // Protected notes aren't edited live: its live document goes too.
  if (to === 'protected_notes') {
    await revokeNoteShares(c.env.DB, user, body.id)
    await live.forgetEntries(c.env.DB, { user }, body.id)
  }
  const row = (await getNote(c.env.DB, user, body.id, to))!
  notifyLive(c.env, c.executionCtx, user, [{ id: body.id, version: 0 }], from === 'protected_notes' ? 'protected' : undefined)
  notifyLive(c.env, c.executionCtx, user, [{ id: body.id, version: row.version }], to === 'protected_notes' ? 'protected' : undefined)
  return c.json<EncryptedNote>(toNote(row))
})

noteRoutes('/notes', 'notes')
noteRoutes('/protected', 'protected_notes')

// ---------- Shared links (web app only; the public side is /api/share/:id and /s/:id) ----------

api.get('/shares', sessionOnly, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT ${SHARE_COLUMNS} FROM shares
     WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC`,
  )
    .bind(c.get('user'), Date.now())
    .all<ShareRow>()
  return c.json<ShareInfo[]>((results ?? []).map(toShareInfo))
})

api.post('/shares', sessionOnly, async (c) => {
  const body = await c.req.json<CreateShareBody>().catch(() => null)
  if (
    !body ||
    typeof body.id !== 'string' ||
    !SHARE_ID_RE.test(body.id) ||
    typeof body.noteId !== 'string' ||
    !ID_RE.test(body.noteId) ||
    !isB64(body.ciphertext, MAX_CIPHERTEXT) ||
    !isB64(body.iv, 24) ||
    !(SHARE_DAYS as readonly unknown[]).includes(body.days) ||
    (body.ownerKey !== undefined && !isB64(body.ownerKey, 200)) ||
    (body.kdf !== undefined && !validKdf(body.kdf)) ||
    (body.ownerPassword !== undefined && !isB64(body.ownerPassword, 1200)) ||
    // A password link carries no key: there's nothing for the owner to keep of it.
    (body.kdf !== undefined && body.ownerKey !== undefined)
  ) {
    return c.json({ error: 'bad_request' }, 400)
  }
  const user = c.get('user')
  const files = await checkShareFiles(c.env.ATTACHMENTS, user, body.files).catch(() => null)
  if (!files) return c.json({ error: 'bad_request', message: 'Pictures must be files of yours in the chunked format, at most 30, each at most 25 MB.' }, 400)
  const note = await getNote(c.env.DB, user, body.noteId)
  if (!note || note.trashed_at !== null) return c.json({ error: 'not_found' }, 404)
  // Expired links kept for their page don't count against the limit.
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM shares WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)')
    .bind(user, Date.now())
    .first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_SHARES_PER_USER) {
    return c.json({ error: 'too_many_shares', message: `Revoke a link first (limit ${MAX_SHARES_PER_USER}).` }, 409)
  }
  const now = Date.now()
  const row: ShareRow = {
    id: body.id,
    note_id: body.noteId,
    ciphertext: body.ciphertext,
    iv: body.iv,
    expires_at: body.days ? now + body.days * DAY_MS : null,
    created_at: now,
    views: 0,
    last_view_at: null,
    owner_key: body.ownerKey ?? null,
    kdf: body.kdf ? JSON.stringify({ name: body.kdf.name, salt: body.kdf.salt, iterations: body.kdf.iterations }) : null,
    owner_password: body.ownerPassword ?? null,
    files: files.length,
  }
  const res = await c.env.DB.prepare(
    `INSERT INTO shares (id, user_id, note_id, ciphertext, iv, expires_at, created_at, owner_key, kdf, owner_password)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
  )
    .bind(row.id, user, row.note_id, row.ciphertext, row.iv, row.expires_at, row.created_at, row.owner_key, row.kdf, row.owner_password)
    .run()
  if (!res.meta.changes) return c.json({ error: 'conflict' }, 409)
  if (files.length) await setShareFiles(c.env.DB, row.id, files)
  return c.json<ShareInfo>(toShareInfo(row), 201)
})

/**
 * "Update link" (docs/PLAN.md section 19f): a new snapshot of the note under the same address and
 * key, sealed in the browser. Only for a link that still works and a note that isn't in the trash.
 */
api.put('/shares/:id', sessionOnly, async (c) => {
  const body = await c.req.json<ReplaceShareBody>().catch(() => null)
  if (!body || !isB64(body.ciphertext, MAX_CIPHERTEXT) || !isB64(body.iv, 24)) return c.json({ error: 'bad_request' }, 400)
  const user = c.get('user')
  const id = c.req.param('id') ?? ''
  const now = Date.now()
  const live = await c.env.DB.prepare(
    `SELECT s.note_id FROM shares s JOIN notes n ON n.user_id = s.user_id AND n.id = s.note_id
     WHERE s.user_id = ? AND s.id = ? AND n.trashed_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > ?)`,
  )
    .bind(user, id, now)
    .first<{ note_id: string }>()
  if (!live) return c.json({ error: 'not_found' }, 404)
  const files = await checkShareFiles(c.env.ATTACHMENTS, user, body.files).catch(() => null)
  if (!files) return c.json({ error: 'bad_request', message: 'Pictures must be files of yours in the chunked format, at most 30, each at most 25 MB.' }, 400)
  await c.env.DB.prepare('UPDATE shares SET ciphertext = ?, iv = ?, updated_at = ? WHERE user_id = ? AND id = ?').bind(body.ciphertext, body.iv, now, user, id).run()
  await setShareFiles(c.env.DB, id, files)
  const row = await c.env.DB.prepare(`SELECT ${SHARE_COLUMNS} FROM shares WHERE id = ?`).bind(id).first<ShareRow>()
  return c.json<ShareInfo>(toShareInfo(row!))
})

api.delete('/shares/:id', sessionOnly, async (c) => {
  const id = c.req.param('id') ?? ''
  const res = await c.env.DB.prepare('DELETE FROM shares WHERE user_id = ? AND id = ?').bind(c.get('user'), id).run()
  // Its visit log goes too (and the daily cron catches any left).
  if (res.meta.changes) await c.env.DB.prepare('DELETE FROM share_events WHERE share_id = ?').bind(id).run().catch(() => {})
  if (res.meta.changes) await c.env.DB.prepare('DELETE FROM share_files WHERE share_id = ?').bind(id).run().catch(() => {})
  return res.meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404)
})

/** Extend a note link (or end it sooner): a new expiry, null for never. */
api.patch('/shares/:id', sessionOnly, async (c) => {
  const body = await c.req.json<UpdateShareBody>().catch(() => null)
  const now = Date.now()
  const at = body?.expiresAt
  if (at === undefined || (at !== null && (!Number.isSafeInteger(at) || at <= now || at > now + 366 * DAY_MS))) return c.json({ error: 'bad_request' }, 400)
  const user = c.get('user')
  const id = c.req.param('id') ?? ''
  const res = await c.env.DB.prepare('UPDATE shares SET expires_at = ? WHERE user_id = ? AND id = ?').bind(at, user, id).run()
  if (!res.meta.changes) return c.json({ error: 'not_found' }, 404)
  const row = await c.env.DB.prepare(`SELECT ${SHARE_COLUMNS} FROM shares WHERE id = ?`).bind(id).first<ShareRow>()
  return c.json<ShareInfo>(toShareInfo(row!))
})

// File links (web app only; the public side is /f/:id on the share host, see worker/fileShares.ts).

api.get('/file-shares', sessionOnly, async (c) => c.json(await listFileShares(c.env.DB, c.get('user'))))

api.post('/file-shares', sessionOnly, async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const r = await createFileShare(c.env.DB, bucket, c.get('user'), await c.req.json().catch(() => null))
  return c.json(r.body, r.status as 201)
})

api.patch('/file-shares/:id', sessionOnly, async (c) => {
  const r = await updateFileShare(c.env.DB, c.get('user'), c.req.param('id') ?? '', await c.req.json().catch(() => null))
  return c.json(r.body, r.status as 200)
})

api.delete('/file-shares/:id', sessionOnly, async (c) =>
  (await revokeFileShare(c.env.DB, c.get('user'), c.req.param('id') ?? '')) ? c.body(null, 204) : c.json({ error: 'not_found' }, 404),
)

/** Recent visits to one of your links, note or file. */
api.get('/share-events/:id', sessionOnly, async (c) => {
  const events = await listShareEvents(c.env.DB, c.get('user'), c.req.param('id') ?? '')
  return events ? c.json(events) : c.json({ error: 'not_found' }, 404)
})

// ---------- Shared notebooks (web app only; see worker/spaces.ts) ----------

const send = (c: Ctx, r: { status: number; body: unknown }) => (r.status === 204 ? c.body(null, 204) : c.json(r.body, r.status as 200))
const jsonBody = (c: Ctx) => c.req.json().catch(() => null)

/** Run a change to a space; when it works, tell everyone who was or is in it to fetch their spaces again. */
async function spaceChange(c: Ctx, run: () => Promise<{ status: number; body: unknown }>, opts: { access?: boolean } = {}) {
  const id = c.req.param('id') ?? ''
  const before = await spaces.spaceMemberIds(c.env.DB, id)
  const r = await run()
  if (r.status < 300) {
    notifySpace(c.env, c.executionCtx, [...before, ...(await spaces.spaceMemberIds(c.env.DB, id))], id.toLowerCase())
    // Someone's access or the key changed: the live editing room drops everyone, and those still
    // allowed reconnect with their role and key as they are now.
    if (opts.access) kickRoom(c, id)
  }
  return send(c, r)
}

function kickRoom(c: Ctx, spaceId: string) {
  const rooms = c.env.ROOMS
  if (!rooms || !/^[0-9a-f-]{36}$/i.test(spaceId)) return
  const stub = rooms.get(rooms.idFromName(spaceId.toLowerCase()))
  c.executionCtx.waitUntil(stub.fetch('https://room/kick', { method: 'POST', body: '{}' }).then(() => undefined, () => undefined))
}

/** A shared note changed: its members' open apps pull that space. */
async function itemChange(c: Ctx, r: { status: number; body: unknown }, version: (body: unknown) => number) {
  if (r.status < 300) {
    const id = (c.req.param('id') ?? '').toLowerCase()
    notifySpace(c.env, c.executionCtx, await spaces.spaceMemberIds(c.env.DB, id), id, [{ id: (c.req.param('item') ?? '').toLowerCase(), version: version(r.body) }])
  }
  return send(c, r)
}

api.get('/keys/me', sessionOnly, async (c) => send(c, await spaces.getMyKey(c.env.DB, c.get('user'))))
api.put('/keys/me', sessionOnly, async (c) => send(c, await spaces.putMyKey(c.env.DB, c.get('user'), await jsonBody(c))))
api.get('/keys/:email', sessionOnly, async (c) => {
  const who = decodeURIComponent(c.req.param('email') ?? '').trim().toLowerCase()
  const found = await spaces.getUserKey(c.env.DB, who)
  // No key yet: say whether that's because they may not use NoteFlare at all (only for that one
  // address, never the list), so adding them to a notebook can say what to do.
  if (found.status === 404 && who.includes('@') && !(await isAllowed(who, c.get('access'), c.env.DB))) return c.json({ error: 'not_allowed' }, 403)
  return send(c, found)
})

// ---------- Settings → People (administrators only; the web app only) ----------

const builtinMode = (c: Ctx) => c.get('mode') === 'builtin'

api.get('/people', sessionOnly, async (c) => {
  const r = await listPeople(c.env.DB, c.get('access'), c.get('user'))
  // Built-in sign-in: each address's latest link (when made, until when, whether used). Never a token.
  if (r.status !== 200 || !builtinMode(c)) return send(c, r)
  return c.json({ ...(r.body as object), invites: await latestInvites(c.env.DB) })
})

/** A link for this address: an invite (no vault yet) or a sign-in link. Shown to the administrator once. */
async function linkFor(c: Ctx, email: string) {
  const db = c.env.DB
  const hasVault = !!(await db.prepare('SELECT 1 FROM vaults WHERE user_id = ?').bind(email).first())
  return createInvite(db, email, c.get('user'), hasVault)
}

api.post('/people', sessionOnly, async (c) => {
  const r = await addPerson(c.env.DB, c.get('access'), c.get('user'), await jsonBody(c))
  // Built-in sign-in: someone added by address gets a link to join (a "@domain" entry lets nobody in by itself).
  const added = r.body as { email?: string } | null
  if (r.status !== 201 || !builtinMode(c) || !added?.email || added.email.startsWith('@')) return send(c, r)
  return c.json({ ...added, invite: await linkFor(c, added.email) }, 201)
})

// Built-in sign-in: a new link for someone allowed in (replacing an unused one), or a sign-in link for
// someone who has a vault but has lost every way in. Administrators only.
api.post('/people/:email/link', sessionOnly, async (c) => {
  if (!builtinMode(c)) return c.json({ error: 'not_found' }, 404)
  const access = c.get('access')
  if (!isAdmin(c.get('user'), access)) return c.json({ error: 'admin_only' }, 403)
  const email = normalizeEmail(decodeURIComponent(c.req.param('email') ?? ''))
  if (!email) return c.json({ error: 'invalid_email' }, 400)
  if (!(await isAllowed(email, access, c.env.DB))) return c.json({ error: 'not_allowed' }, 403)
  return c.json(await linkFor(c, email), 201)
})
api.delete('/people/:email', sessionOnly, async (c) => {
  const entry = decodeURIComponent(c.req.param('email') ?? '').trim().toLowerCase()
  const r = await removePerson(c.env.DB, c.get('access'), c.get('user'), entry)
  // Built-in sign-in: their sessions end now (Access mode has none). Being off the list already
  // stops them on the next request; this also removes the rows.
  if (r.status === 204) await endSessionsOfRemoved(c.env.DB, entry, (u) => isAllowed(u, c.get('access'), c.env.DB))
  return send(c, r)
})

// ---------- Built-in sign-in (docs/LOGIN-PLAN.md) ----------

// End this session: the row goes and the cookie with it. The browser's HTTP cache is emptied too, as
// /api/signout does. Access mode has no sessions: signing out there is Access's own logout.
api.post('/auth/signout', sessionOnly, async (c) => {
  const id = c.get('sessionId')
  if (!builtinMode(c) || !id) return c.json({ error: 'not_found' }, 404)
  await endSession(c.env.DB, id)
  return c.body(null, 204, { 'Set-Cookie': clearSessionCookie(c.req.raw), 'Clear-Site-Data': '"cache"', 'Cache-Control': 'no-store' })
})

api.get('/spaces', sessionOnly, async (c) => c.json(await spaces.listSpaces(c.env.DB, c.get('user'))))
// Your shared notebooks for a downloaded backup, still encrypted (null when there are none).
api.get('/backup/spaces', sessionOnly, async (c) => c.json(await spaces.backupSpaces(c.env.DB, c.get('user'))))
api.post('/spaces', sessionOnly, async (c) => send(c, await spaces.createSpace(c.env.DB, c.get('user'), await jsonBody(c))))
api.patch('/spaces/:id', sessionOnly, async (c) => spaceChange(c, async () => spaces.updateSpaceMeta(c.env.DB, c.get('user'), c.req.param('id') ?? '', await jsonBody(c))))
api.delete('/spaces/:id', sessionOnly, async (c) =>
  spaceChange(
    c,
    async () => {
    const id = c.req.param('id') ?? ''
    const stored = await spaces.spaceObjects(c.env.DB, id)
    const r = await spaces.deleteSpace(c.env.DB, c.get('user'), id)
    // Its images and files go with it.
    const bucket = c.env.ATTACHMENTS
    if (r.status < 300 && bucket) {
      // At once: the whole notebook is gone, so nothing can still use them.
      for (const obj of stored) await deleteStored(c.env.DB, bucket, spaces.spaceOwner(id), obj).catch(() => {})
      await spaces.forgetSpaceObjects(c.env.DB, stored)
      await c.env.DB.prepare('DELETE FROM retired_objects WHERE owner = ?').bind(spaces.spaceOwner(id)).run().catch(() => {})
    }
    return r
    },
    { access: true },
  ),
)
api.post('/spaces/:id/members', sessionOnly, async (c) => spaceChange(c, async () => spaces.addMember(c.env.DB, c.get('user'), c.req.param('id') ?? '', await jsonBody(c))))
// Pending invites: people the owner wants to add who haven't set up NoteFlare yet (owner only).
api.get('/space-invites', sessionOnly, async (c) => c.json(await spaces.listMyInvites(c.env.DB, c.get('user'))))
api.get('/spaces/:id/invites', sessionOnly, async (c) => send(c, await spaces.listInvites(c.env.DB, c.get('user'), c.req.param('id') ?? '')))
api.post('/spaces/:id/invites', sessionOnly, async (c) => {
  const input = await jsonBody(c)
  const who = (input as { email?: unknown } | null)?.email
  // Someone who may not sign in could never accept: say so, as looking up their key does.
  if (typeof who === 'string' && who.includes('@') && !(await isAllowed(who.trim().toLowerCase(), c.get('access'), c.env.DB))) {
    // Only for the space's owner, so this can't be used to probe the list.
    const m = await spaces.memberOf(c.env.DB, c.req.param('id') ?? '', c.get('user'))
    if (m?.role === 'owner') return c.json({ error: 'not_allowed' }, 403)
  }
  return send(c, await spaces.createInvite(c.env.DB, c.get('user'), c.req.param('id') ?? '', input))
})
api.delete('/spaces/:id/invites/:email', sessionOnly, async (c) =>
  send(c, await spaces.deleteInvite(c.env.DB, c.get('user'), c.req.param('id') ?? '', decodeURIComponent(c.req.param('email') ?? ''))),
)
// Leaving is DELETE …/members/me; removing someone else is part of a key rotation.
api.delete('/spaces/:id/members/me', sessionOnly, async (c) => spaceChange(c, () => spaces.leaveSpace(c.env.DB, c.get('user'), c.req.param('id') ?? ''), { access: true }))
api.patch('/spaces/:id/members/:email', sessionOnly, async (c) =>
  spaceChange(c, async () => spaces.setMemberRole(c.env.DB, c.get('user'), c.req.param('id') ?? '', decodeURIComponent(c.req.param('email') ?? ''), await jsonBody(c)), { access: true }),
)
api.post('/spaces/:id/rotate', sessionOnly, async (c) => spaceChange(c, async () => spaces.rotateSpace(c.env.DB, c.get('user'), c.req.param('id') ?? '', await jsonBody(c)), { access: true }))

// ---------- Live editing in shared notebooks (see worker/spaceLive.ts and worker/roomObject.ts) ----------

// The notebook's room: a WebSocket that relays the encrypted edits of the notes you have open.
api.get('/spaces/:id/live', sessionOnly, async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') return c.json({ error: 'upgrade_required' }, 426)
  if (!sameOriginOrLocal(c)) return c.json({ error: 'forbidden' }, 403)
  const id = (c.req.param('id') ?? '').toLowerCase()
  const m = await spaces.memberOf(c.env.DB, id, c.get('user'))
  if (!m) return c.json({ error: 'not_found' }, 404)
  if (!c.env.ROOMS) return c.json({ error: 'live_disabled' }, 501)
  const headers = new Headers(c.req.raw.headers)
  headers.set('X-Member', c.get('user'))
  headers.set('X-Role', m.role)
  headers.set('X-Key-Version', String(m.keyVersion))
  headers.set('X-Space', id)
  return c.env.ROOMS.get(c.env.ROOMS.idFromName(id)).fetch(new Request('https://room/connect', { headers }))
})

// A note's live document: its encrypted entries in order (any member), for an app joining a session.
api.get('/spaces/:id/items/:item/live', sessionOnly, async (c) => {
  const id = (c.req.param('id') ?? '').toLowerCase()
  const item = (c.req.param('item') ?? '').toLowerCase()
  if (!ID_RE.test(item) || !(await spaces.memberOf(c.env.DB, id, c.get('user')))) return c.json({ error: 'not_found' }, 404)
  const after = Number(c.req.query('after') ?? 0)
  return c.json({ entries: await live.listEntries(c.env.DB, { space: id }, item, Number.isSafeInteger(after) && after > 0 ? after : 0) })
})

api.get('/spaces/:id/keys', sessionOnly, async (c) => send(c, await spaces.keyChain(c.env.DB, c.get('user'), c.req.param('id') ?? '')))

api.get('/spaces/:id/items', sessionOnly, async (c) => {
  const since = Number(c.req.query('since') ?? 0) || 0
  const limitParam = c.req.query('limit')
  const after = c.req.query('after')
  const limit = limitParam === undefined ? null : Number(limitParam)
  if ((limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > MAX_NOTES_PAGE)) || (after !== undefined && !ID_RE.test(after))) {
    return c.json({ error: 'bad_request' }, 400)
  }
  return send(c, await spaces.listItems(c.env.DB, c.get('user'), c.req.param('id') ?? '', since, limit ? { limit, after } : undefined))
})
api.get('/spaces/:id/items/index', sessionOnly, async (c) => send(c, await spaces.itemIndex(c.env.DB, c.get('user'), c.req.param('id') ?? '')))
api.get('/spaces/:id/items/:item', sessionOnly, async (c) => send(c, await spaces.getItem(c.env.DB, c.get('user'), c.req.param('id') ?? '', c.req.param('item') ?? '')))
api.put('/spaces/:id/items/:item', sessionOnly, async (c) =>
  itemChange(c, await spaces.putItem(c.env.DB, c.get('user'), c.req.param('id') ?? '', c.req.param('item') ?? '', await jsonBody(c)), (b) => (b as { version: number }).version),
)
api.delete('/spaces/:id/items/:item', sessionOnly, async (c) => itemChange(c, await spaces.deleteItem(c.env.DB, c.get('user'), c.req.param('id') ?? '', c.req.param('item') ?? ''), () => 0))
// Earlier versions of a shared note: any member reads them; owners and editors keep and delete.
const itemRevisions = async (c: Ctx, run: (m: { role: SpaceRole } | null, space: string, item: string) => Promise<{ status: number; body: unknown }>) => {
  const space = (c.req.param('id') ?? '').toLowerCase()
  const item = (c.req.param('item') ?? '').toLowerCase()
  if (!ID_RE.test(item)) return c.json({ error: 'not_found' }, 404)
  return send(c, await run(await spaces.memberOf(c.env.DB, space, c.get('user')), space, item))
}
const badVersion = { status: 400, body: { error: 'bad_request' } }
api.get('/spaces/:id/items/:item/revisions', sessionOnly, (c) => itemRevisions(c, (m, s, i) => revisions.listItemRevisions(c.env.DB, m, s, i)))
api.post('/spaces/:id/items/:item/revisions', sessionOnly, async (c) => {
  const input = await jsonBody(c)
  return itemRevisions(c, (m, s, i) => revisions.keepItemNow(c.env.DB, m, c.get('user'), s, i, input))
})
api.delete('/spaces/:id/items/:item/revisions', sessionOnly, (c) => itemRevisions(c, (m, s, i) => revisions.deleteItemRevisions(c.env.DB, m, s, i)))
api.get('/spaces/:id/items/:item/revisions/:version', sessionOnly, (c) =>
  itemRevisions(c, async (m, s, i) => {
    const v = revisions.parseVersion(c.req.param('version'))
    return v ? revisions.getItemRevision(c.env.DB, m, s, i, v) : badVersion
  }),
)
api.delete('/spaces/:id/items/:item/revisions/:version', sessionOnly, (c) =>
  itemRevisions(c, async (m, s, i) => {
    const v = revisions.parseVersion(c.req.param('version'))
    return v ? revisions.deleteItemRevisions(c.env.DB, m, s, i, v) : badVersion
  }),
)
api.put('/spaces/:id/items/:item/flags', sessionOnly, async (c) =>
  send(c, await spaces.putFlags(c.env.DB, c.get('user'), c.req.param('id') ?? '', c.req.param('item') ?? '', await jsonBody(c))),
)

// ---------- Bookmarks: what a page is (web app only) ----------
// The Worker fetches the page for its title, description and icon; it sees the link then and
// stores nothing. See worker/unfurl.ts for the guard rails.

// The pictures of a page whose copy is being saved (see fetchPictures); one request for all of them.
api.post('/unfurl/images', sessionOnly, async (c) => {
  if (await isRateLimited(c.env.UNFURL_LIMITER, c.req.raw)) return tooMany(c)
  const body = await c.req.json<{ urls?: unknown }>().catch(() => null)
  if (!Array.isArray(body?.urls)) return c.json({ error: 'bad_request' }, 400)
  return c.json({ images: await fetchPictures(body.urls, { ownHosts: [new URL(c.req.url).hostname] }) })
})

api.post('/unfurl', sessionOnly, async (c) => {
  if (await isRateLimited(c.env.UNFURL_LIMITER, c.req.raw)) return tooMany(c)
  const body = await c.req.json<{ url?: unknown; image?: unknown; page?: unknown }>().catch(() => null)
  if (typeof body?.url !== 'string') return c.json({ error: 'bad_request' }, 400)
  try {
    return c.json(await unfurl(body.url, { ownHosts: [new URL(c.req.url).hostname], image: body.image === true, page: body.page === true }))
  } catch (e) {
    if (e instanceof UnfurlError) return c.json({ error: e.code }, 422)
    throw e
  }
})

// ---------- Reminder notifications (web app only; see worker/push.ts) ----------
// Content-free: a browser's push subscription, and an opaque token and a time per reminder.

const pushLimit = async (c: Ctx, next: Next) => {
  if (await isRateLimited(c.env.PUSH_LIMITER, c.req.raw)) return tooMany(c)
  await next()
}
api.get('/push/key', sessionOnly, async (c) => c.json({ publicKey: await push.publicKey(c.env) }))
api.post('/push/subscribe', sessionOnly, pushLimit, async (c) => send(c, await push.subscribe(c.env.DB, c.get('user'), await jsonBody(c))))
api.delete('/push/subscribe', sessionOnly, pushLimit, async (c) => send(c, await push.unsubscribe(c.env.DB, c.get('user'), await jsonBody(c))))
api.get('/reminders', sessionOnly, pushLimit, async (c) => send(c, await push.listReminders(c.env.DB, c.get('user'))))
api.put('/reminders/:token', sessionOnly, pushLimit, async (c) =>
  send(c, await push.putReminder(c.env.DB, c.get('user'), c.req.param('token') ?? '', await jsonBody(c))),
)
api.delete('/reminders/:token', sessionOnly, pushLimit, async (c) => send(c, await push.deleteReminder(c.env.DB, c.get('user'), c.req.param('token') ?? '')))

// ---------- API tokens (web app only) ----------

// ---------- Attachments ----------
// Encrypted files in R2, one object per attachment under the owner's own prefix.
// The server never sees what they are: the bytes and the file type are inside the ciphertext.

const blobKey = (c: Ctx, id: string) => `${c.get('user')}/${id}`

/**
 * Whose storage an upload goes to: yours, or a shared notebook's when it says `?space=<id>`. That
 * needs you to be one of the notebook's owners or editors, in the web app. Null when refused.
 */
async function uploadOwner(c: Ctx): Promise<{ owner: string; space: string | null } | null> {
  const space = c.req.query('space')
  if (!space) return { owner: c.get('user'), space: null }
  if (c.get('via') !== 'session' || !(await spaces.canWriteSpace(c.env.DB, space, c.get('user')))) return null
  return { owner: spaces.spaceOwner(space), space: space.toLowerCase() }
}
const notYours = (c: Ctx) => c.json({ error: 'forbidden', message: 'Only owners and editors of this shared notebook can add files to it.' }, 403)

/** Remove an attachment: yours, or a shared notebook's you can edit. */
async function removeAttachment(c: Ctx, bucket: R2Bucket, id: string) {
  // Kept for a while, in case a note on another device still uses it (see retireStored).
  await retireStored(c.env.DB, bucket, c.get('user'), id)
  await recountUsage(c.env.DB, c.get('user'))
  await revokeFileSharesOf(c.env.DB, c.get('user'), id.toLowerCase()).catch(() => {})
  const space = c.get('via') === 'session' ? await spaces.spaceOfObject(c.env.DB, id, c.get('user'), true) : null
  if (space) {
    await retireStored(c.env.DB, bucket, spaces.spaceOwner(space), id)
  }
}
const noAttachments = (c: Ctx) =>
  c.json({ error: 'attachments_disabled', message: 'This deployment has no storage for attachments. Add the ATTACHMENTS R2 binding.' }, 501)

api.put('/blobs/:id', needWrite, async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  // The body streams straight to R2, never held in the Worker's memory. R2 needs its length up
  // front, so an upload must say how big it is; browsers and the SDK always do.
  const length = c.req.header('Content-Length')
  const size = length && /^\d+$/.test(length) ? Number(length) : NaN
  if (!Number.isSafeInteger(size)) return c.json({ error: 'length_required', message: 'Send the upload with a Content-Length header.' }, 411)
  if (size > MAX_BLOB_BYTES) return c.json({ error: 'too_large', message: `An attachment can be at most ${MAX_ATTACHMENT_BYTES} bytes.` }, 413)
  const body = c.req.raw.body
  if (!size || !body) return c.json({ error: 'invalid_body', message: 'Send the encrypted attachment as the request body.' }, 400)
  const to = await uploadOwner(c)
  if (!to) return notYours(c)
  const limit = storageLimitBytes(c.env.MAX_STORAGE_MB_PER_USER)
  const full = await checkQuota(c.env.DB, bucket, c.get('user'), limit, size)
  if (full) return c.json(full.body, full.status)
  await bucket.put(`${to.owner}/${id}`, body)
  if (to.space) await spaces.recordSpaceObject(c.env.DB, id, to.space, c.get('user'))
  if (limit !== null) await addUsage(c.env.DB, c.get('user'), size)
  return c.json({ id, size }, 201)
})

api.get('/blobs/:id', async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  let object = await bucket.get(blobKey(c, id))
  // Not yours: maybe a shared notebook's you're in.
  if (!object && c.get('via') === 'session') {
    const space = await spaces.spaceOfObject(c.env.DB, id, c.get('user'))
    if (space) object = await bucket.get(`${spaces.spaceOwner(space)}/${id}`)
  }
  if (!object) return c.json({ error: 'not_found' }, 404)
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(object.size),
      // Not kept in the browser's HTTP cache: the app keeps its own encrypted copy (blobCache),
      // which signing out deletes. An HTTP cache entry would outlive the session.
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
})

// Deletes an attachment of either format (one-piece blob or chunked file), so clients don't need to know which.
api.delete('/blobs/:id', needWrite, async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  await removeAttachment(c, bucket, id)
  return c.body(null, 204)
})

// ---------- Files (attachment format v2: chunked, uploaded in parts; see worker/files.ts) ----------

api.post('/files', needWrite, async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const body = await c.req.json().catch(() => null)
  const to = await uploadOwner(c)
  if (!to) return notYours(c)
  // The whole file counts from the start, so a large upload can't slip past the limit part by part.
  const limit = storageLimitBytes(c.env.MAX_STORAGE_MB_PER_USER)
  const declared = Number.isSafeInteger((body as { size?: unknown } | null)?.size) ? (body as { size: number }).size : 0
  const full = await checkQuota(c.env.DB, bucket, c.get('user'), limit, declared)
  if (full) return c.json(full.body, full.status)
  const r = await createFile(c.env.DB, bucket, to.owner, maxUploadBytes(c.env.MAX_UPLOAD_MB), body)
  if (r.status === 201 && to.space) await spaces.recordSpaceObject(c.env.DB, (r.body as { id: string }).id, to.space, c.get('user'))
  if (r.status === 201 && limit !== null) await addUsage(c.env.DB, c.get('user'), declared)
  return c.json(r.body, r.status)
})

api.put('/files/:id/parts/:n', needWrite, async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  const n = /^\d{1,5}$/.test(c.req.param('n') ?? '') ? Number(c.req.param('n')) : NaN
  // Streamed straight to R2, which needs the length up front.
  const length = c.req.header('Content-Length')
  const size = length && /^\d+$/.test(length) ? Number(length) : NaN
  if (!Number.isSafeInteger(size)) return c.json({ error: 'length_required', message: 'Send each part with a Content-Length header.' }, 411)
  const to = await uploadOwner(c)
  if (!to) return notYours(c)
  const r = await putPart(c.env.DB, bucket, to.owner, id, n, size, c.req.raw.body)
  return c.json(r.body, r.status)
})

api.post('/files/:id/complete', needWrite, async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  const to = await uploadOwner(c)
  if (!to) return notYours(c)
  const r = await completeFile(c.env.DB, bucket, to.owner, id, await c.req.json().catch(() => null))
  return c.json(r.body, r.status)
})

api.get('/files/:id', async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  let r = await getFile(bucket, c.get('user'), id, c.req.header('Range'))
  // Not yours: maybe a shared notebook's you're in.
  if (!(r instanceof Response) && r.status === 404 && c.get('via') === 'session') {
    const space = await spaces.spaceOfObject(c.env.DB, id, c.get('user'))
    if (space) r = await getFile(bucket, spaces.spaceOwner(space), id, c.req.header('Range'))
  }
  return r instanceof Response ? r : c.json(r.body, r.status)
})

api.delete('/files/:id', needWrite, async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  await removeAttachment(c, bucket, id)
  return c.body(null, 204)
})

// Deleted attachments still kept (see retireStored): yours, and your shared notebooks'. The app
// checks them against its notes and keeps the ones a note still uses, without saying which.
const attachmentOwners = async (c: Ctx) => [c.get('user'), ...(await spaces.listSpaces(c.env.DB, c.get('user'))).map((s) => spaces.spaceOwner(s.id))]
api.get('/attachments/retired', sessionOnly, async (c) => c.json({ ids: await retiredIds(c.env.DB, await attachmentOwners(c)).catch(() => []) }))
api.post('/attachments/keep', sessionOnly, async (c) => {
  const body = await c.req.json<{ ids?: unknown }>().catch(() => null)
  const ids = Array.isArray(body?.ids) ? body.ids.filter((i): i is string => typeof i === 'string' && ID_RE.test(i)).slice(0, 500) : null
  if (!ids) return c.json({ error: 'bad_request' }, 400)
  const kept = await keepRetired(c.env.DB, await attachmentOwners(c), ids)
  if (kept) await recountUsage(c.env.DB, c.get('user'))
  return c.json({ kept })
})

/** What the attachments take in R2, for the storage meter. */
api.get('/storage', async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  return c.json(await storageInfo(c.env.DB, bucket, c.get('user'), storageLimitBytes(c.env.MAX_STORAGE_MB_PER_USER)))
})

// ---------- Scheduled backups ----------
// The daily cron saves each user's encrypted vault and notes (the file the app exports) in the same bucket.

api.get('/backups', async (c) => {
  const bucket = c.env.ATTACHMENTS
  return c.json({ backups: bucket ? await listBackups(bucket, c.get('user')) : [] })
})

api.get('/backups/:date', async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const date = c.req.param('date') ?? ''
  if (!isBackupDate(date)) return c.json({ error: 'invalid_date' }, 400)
  const object = await bucket.get(backupKey(c.get('user'), date))
  if (!object) return c.json({ error: 'not_found' }, 404)
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="noteflare-backup-${date}.json"`,
      'Cache-Control': 'private, no-store',
    },
  })
})

api.get('/tokens', sessionOnly, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, user_id, name, prefix, scope, created_at, last_used_at, expires_at
     FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC`,
  )
    .bind(c.get('user'))
    .all<TokenRow>()
  return c.json(results.map(toApiToken))
})

api.post('/tokens', sessionOnly, async (c) => {
  const body = await c.req.json<CreateTokenBody>().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const days = body?.expiresInDays
  if (
    !name ||
    name.length > 60 ||
    (body?.scope !== 'read' && body?.scope !== 'write') ||
    !(days === null || (Number.isInteger(days) && days! >= 1 && days! <= 3650))
  ) {
    return c.json({ error: 'bad_request' }, 400)
  }
  const user = c.get('user')
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ?')
    .bind(user)
    .first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_TOKENS_PER_USER) {
    return c.json({ error: 'too_many_tokens', message: `Revoke a token first (limit ${MAX_TOKENS_PER_USER}).` }, 409)
  }

  const token = generateToken()
  const now = Date.now()
  const row: TokenRow = {
    id: crypto.randomUUID(),
    user_id: user,
    name,
    prefix: tokenPrefix(token),
    scope: body!.scope,
    created_at: now,
    last_used_at: null,
    expires_at: days ? now + days * DAY_MS : null,
  }
  await c.env.DB.prepare(
    `INSERT INTO api_tokens (id, user_id, name, prefix, hash, scope, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(row.id, user, row.name, row.prefix, await hashToken(token), row.scope, row.created_at, row.expires_at)
    .run()
  return c.json<CreateTokenResponse>({ token, info: toApiToken(row) }, 201)
})

api.delete('/tokens/:id', sessionOnly, async (c) => {
  const res = await c.env.DB.prepare('DELETE FROM api_tokens WHERE user_id = ? AND id = ?')
    .bind(c.get('user'), c.req.param('id') ?? '')
    .run()
  return res.meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404)
})

// ---------- App ----------

const app = new Hono<{ Bindings: Env; Variables: Vars }>()

// The share host serves shared links and nothing else: not the app, its service worker or the
// API, so a page there can never reach the vault, and Access needs no exceptions on the main host.
const isShareHost = (c: Ctx) => !!c.env.SHARE_HOST && new URL(c.req.url).hostname === c.env.SHARE_HOST.toLowerCase()
const PUBLIC_PATH = /^\/(?:f\/[A-Za-z0-9_-]{11}(?:\/(?:info|start|data))?|f\/sw\.js|s\/markdown\.js|s\/[A-Za-z0-9_-]{11,22}|api\/share\/[A-Za-z0-9_-]{11,22}(?:\/files\/[0-9a-f-]{36})?)$/
app.use('*', async (c, next) => {
  if (isShareHost(c) && !PUBLIC_PATH.test(c.req.path)) {
    return c.text('Not found', 404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow' })
  }
  await next()
})

// Hardening headers for API responses (the app's pages get theirs from public/_headers).
app.use('/api/*', async (c, next) => {
  await next()
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Frame-Options', 'DENY')
})

app.use(
  '/api/v1/*',
  cors({
    origin: '*',
    allowHeaders: ['Authorization', 'Content-Type', 'Range', 'CF-Access-Client-Id', 'CF-Access-Client-Secret'],
    allowMethods: ['GET', 'PUT', 'POST', 'DELETE', 'OPTIONS'],
    exposeHeaders: ['X-File-Key', 'X-File-Header', 'X-File-Size', 'Content-Range', 'Accept-Ranges'],
    maxAge: 86400,
  }),
)
// Public, no token needed: lets clients and code generators discover the API.
app.get('/api/v1/openapi.json', (c) => c.json(openApiSpec(new URL(c.req.url).origin)))
// No version here: with a Bypass policy this is public, and a version helps target old deployments.
app.get('/api/v1/health', (c) => c.json({ ok: true, api: 'v1' }))

// ---------- Which way people sign in ----------

/**
 * Access settings in effect: from wrangler.jsonc, or values the old in-app Access setup saved in D1.
 * Local development (DEV_USER_EMAIL on localhost, Access unset) skips the D1 lookup.
 */
async function accessSettings(c: Ctx): Promise<AccessEnv> {
  const local = LOCAL_HOSTS.has(new URL(c.req.url).hostname)
  if (local && c.env.DEV_USER_EMAIL && (isUnset(c.env.ACCESS_TEAM_DOMAIN) || isUnset(c.env.ACCESS_AUD))) {
    return { ...c.env, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: isUnset(c.env.ALLOWED_EMAILS) ? '' : c.env.ALLOWED_EMAILS }
  }
  return resolveAccess(c.env, d1Settings(c.env.DB))
}

/**
 * The sign-in mode for this request (resolveAuthMode in worker/setup.ts), resolved once. Access
 * "resolves" when its two variables are set, when values the old in-app setup saved in D1 exist,
 * or in local development (DEV_USER_EMAIL on localhost). Only the last case needs D1, and only
 * when AUTH_MODE is unset and the variables are too.
 */
async function modeFor(c: Ctx): Promise<AuthMode> {
  const known = c.get('mode')
  if (known) return known
  const env = c.env
  let mode = explicitAuthMode(env.AUTH_MODE)
  if (!mode) {
    // Unset, or a value that names no mode (a typo): follow the deployment.
    let resolves = !isUnset(env.ACCESS_TEAM_DOMAIN) && !isUnset(env.ACCESS_AUD)
    if (!resolves && env.DEV_USER_EMAIL && LOCAL_HOSTS.has(new URL(c.req.url).hostname)) resolves = true
    if (!resolves) resolves = !needsSetup(await accessSettings(c))
    mode = resolveAuthMode(env, resolves)
  }
  c.set('mode', mode)
  return mode
}

/** Access settings and the mode in effect, together: isAllowed and the rest read the mode from here. */
async function accessFor(c: Ctx): Promise<AccessEnv> {
  return { ...(await accessSettings(c)), AUTH_MODE: await modeFor(c) }
}

// Signing out: the app calls this before leaving, so the browser empties its HTTP cache for this
// origin. Behind Access like the rest of /api; it changes nothing on the server.
app.post('/api/signout', (c) => c.body(null, 204, { 'Clear-Site-Data': '"cache"', 'Cache-Control': 'no-store' }))

// ---------- Public shared links ----------
// The only routes open to anyone: ciphertext of one shared note, and the page that decrypts it.
// The key is in the link's #fragment, which never reaches this server.

const visitOf = (c: Ctx): Visit => ({
  country: ((c.req.raw as { cf?: { country?: unknown } }).cf?.country as string | undefined) ?? null,
  browser: browserFamily(c.req.header('User-Agent')),
})

app.get('/api/share/:id', async (c) => {
  c.header('Cache-Control', 'no-store')
  if (await isRateLimited(c.env.SHARE_LIMITER, c.req.raw)) return tooMany(c)
  const id = c.req.param('id')
  const shared = SHARE_ID_RE.test(id) ? await publicShare(c.env.DB, id).catch(() => null) : null
  if (!shared) return c.json({ error: 'not_found' }, 404)
  // Past its date, not revoked: the page says when it expired (kept 30 days for that, then purged).
  if ('expired' in shared) return c.json({ error: 'expired', expiresAt: shared.expired }, 410)
  await countShareView(c.env.DB, id, visitOf(c)).catch(() => {}) // before the views column exists, still serve the link
  return c.json(shared.note)
})

// A picture of a shared note (19g): its ciphertext, only for a live link that lists it.
app.get('/api/share/:id/files/:fileId', async (c) => {
  c.header('Cache-Control', 'no-store')
  if (await isRateLimited(c.env.SHARE_LIMITER, c.req.raw)) return tooMany(c)
  const id = c.req.param('id')
  const res = SHARE_ID_RE.test(id) ? await shareFile(c.env.DB, c.env.ATTACHMENTS, id, c.req.param('fileId').toLowerCase()).catch(() => null) : null
  return res ?? c.json({ error: 'not_found' }, 404)
})

// The shared note page's Markdown renderer (src/share/markdown.ts, built to dist/share/markdown.js).
// Registered before /s/:id, which would take it for a link. Without it (no build yet, tests) the
// page shows the note as plain text, as it always did.
app.get('/s/markdown.js', async (c) => {
  const asset = c.env.ASSETS ? await c.env.ASSETS.fetch(new Request(new URL('/share/markdown.js', c.req.url))) : null
  // A missing file comes back as the app's index.html (single-page fallback): never serve that as script.
  if (!asset?.ok || !/javascript/.test(asset.headers.get('Content-Type') ?? '')) return c.text('Not found', 404, { 'Cache-Control': 'no-store' })
  return new Response(asset.body, {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  })
})

app.get('/s/:id', (c) => {
  const nonce = crypto.randomUUID().replace(/-/g, '')
  return c.body(sharePage(nonce), 200, sharePageHeaders(nonce))
})

// File links: the page, what it needs, a counted start, and the bytes for a started download.
// Served on the share host (or here, when SHARE_HOST is unset).
const fileLinksHere = (c: Ctx) => !c.env.SHARE_HOST || isShareHost(c)

// The file page's download worker (FILE_SHARE_SW), the share host's only one; it answers
// /f/__download/<id> itself, so that path reaching the server means no worker took it.
app.get('/f/sw.js', (c) => {
  if (!fileLinksHere(c)) return c.notFound()
  return c.body(FILE_SHARE_SW, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' })
})
app.all('/f/__download/*', (c) => c.text('Not found', 404))

app.get('/f/:id', (c) => {
  if (!fileLinksHere(c)) return c.notFound()
  const nonce = crypto.randomUUID().replace(/-/g, '')
  return c.body(fileSharePage(nonce), 200, sharePageHeaders(nonce, { media: true }))
})

app.get('/f/:id/info', async (c) => {
  c.header('Cache-Control', 'no-store')
  if (!fileLinksHere(c) || !c.env.ATTACHMENTS) return c.json({ error: 'not_found' }, 404)
  if (await isRateLimited(c.env.SHARE_LIMITER, c.req.raw)) return tooMany(c)
  const r = await openFileShare(c.env.DB, c.env.ATTACHMENTS, c.req.param('id'), visitOf(c))
  return c.json(r.body, r.status as 200)
})

app.post('/f/:id/start', async (c) => {
  c.header('Cache-Control', 'no-store')
  if (!fileLinksHere(c) || !c.env.ATTACHMENTS) return c.json({ error: 'not_found' }, 404)
  if (await isRateLimited(c.env.SHARE_LIMITER, c.req.raw)) return tooMany(c)
  const r = await startDownload(c.env.DB, c.req.param('id'), visitOf(c))
  return c.json(r.body, r.status as 200)
})

app.get('/f/:id/data', async (c) => {
  if (!fileLinksHere(c) || !c.env.ATTACHMENTS) return c.json({ error: 'not_found' }, 404)
  const r = await shareData(c.env.DB, c.env.ATTACHMENTS, c.req.param('id'), c.req.query('t'), c.req.header('Range'))
  return r instanceof Response ? r : c.json(r.body, r.status as 403)
})

app.route('/api/v1', api)
app.route('/api', api)
app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))
// Answered by the app's service worker only (streamed saves, src/lib/swDownload.ts). Reaching the
// server means no worker took it: say so, rather than loading the app in the hidden frame.
app.all('/__download/*', (c) => c.text('Not found', 404))

// Everything else is the app itself (the Worker runs first for every path, so the share host
// above can refuse it). Without an ASSETS binding (tests), there is nothing to serve.
app.all('*', async (c) => {
  if (!c.env.ASSETS) return c.notFound()
  const res = await c.env.ASSETS.fetch(c.req.raw)
  // A build file that isn't there (an older version's, after a deploy) is a 404, never the app's page:
  // served as a script, the page fails in a way the app can't tell from a broken network, and the
  // service worker would keep it under the file's name.
  if (c.req.path.startsWith('/assets/') && (res.headers.get('Content-Type') ?? '').startsWith('text/html')) {
    return c.text('Not found', 404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  }
  return res
})

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'internal' }, 500)
})

// ---------- helpers ----------

function getNote(db: D1Database, user: string, id: string, table: NoteTable = 'notes') {
  return db
    .prepare(
      `SELECT id, ciphertext, iv, pinned, archived, trashed_at, position, version, created_at, updated_at
       FROM ${table} WHERE user_id = ? AND id = ?`,
    )
    .bind(user, id)
    .first<NoteRow>()
}

function isValidNoteBody(b: unknown): b is Omit<PutNoteBody, 'baseVersion'> & { baseVersion?: number } {
  if (!b || typeof b !== 'object') return false
  const n = b as Record<string, unknown>
  return (
    isB64(n.ciphertext, MAX_CIPHERTEXT) &&
    isB64(n.iv, 24) &&
    typeof n.pinned === 'boolean' &&
    typeof n.archived === 'boolean' &&
    typeof n.position === 'number' &&
    Number.isFinite(n.position) &&
    (n.trashedAt === null || (typeof n.trashedAt === 'number' && Number.isFinite(n.trashedAt)))
  )
}

function isB64(v: unknown, maxLen: number): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= maxLen && B64_RE.test(v)
}

export default {
  fetch: app.fetch,
  async scheduled(event, env) {
    // Every minute: send the reminders that are due (does nothing without the VAPID secrets).
    if (event.cron === push.PUSH_CRON) {
      await push.runPushCron(env).catch((err) => console.error('push cron', err))
      return
    }
    const cutoff = Date.now() - TRASH_TTL_MS
    // Earlier versions of the notes about to go first, found from the (small) set in the trash.
    await revisions.purgeTrashedNoteRevisions(env.DB, 'notes', cutoff)
    await env.DB.prepare('DELETE FROM notes WHERE trashed_at IS NOT NULL AND trashed_at < ?').bind(cutoff).run()
    await revisions.purgeTrashedNoteRevisions(env.DB, 'protected', cutoff)
    await env.DB.prepare('DELETE FROM protected_notes WHERE trashed_at IS NOT NULL AND trashed_at < ?')
      .bind(cutoff)
      .run()
      .catch(() => {}) // the table may not exist yet
    await purgeShares(env.DB).catch(() => {}) // the shares table may not exist yet
    await purgeFileShares(env.DB).catch(() => {})
    await spaces.purgeSpaceTrash(env.DB).catch(() => {})
    await live.purgeNoteUpdates(env.DB)
    await push.purgeSentReminders(env.DB).catch(() => {}) // the table may not exist yet
    // Built-in sign-in: what has expired (the tables may not exist yet).
    await purgeSessions(env.DB).catch(() => {})
    await purgeThrottle(env.DB).catch(() => {})
    const now = Date.now()
    await env.DB.prepare('DELETE FROM auth_challenges WHERE expires_at <= ?').bind(now).run().catch(() => {})
    await env.DB.prepare('DELETE FROM trusted_devices WHERE expires_at <= ?').bind(now).run().catch(() => {})
    await env.DB.prepare('DELETE FROM invites WHERE expires_at <= ?').bind(now).run().catch(() => {})
    // Thin and expire earlier versions, then count what each person's take.
    await revisions.dailyRevisions(env.DB).catch(() => {})
    if (env.ATTACHMENTS) await purgeStaleUploads(env.DB, env.ATTACHMENTS).catch(() => {})
    if (env.ATTACHMENTS) await purgeRetired(env.DB, env.ATTACHMENTS).catch(() => {})
    await runScheduledBackups(env)
  },
} satisfies ExportedHandler<Env>
