import type { LiveEntry } from './live/liveDoc'
import type {
  ApiToken,
  BatchNoteItem,
  BatchResult,
  CreateTokenBody,
  CreateTokenResponse,
  EncryptedNote,
  MeResponse,
  MoveNoteBody,
  KeepRevisionBody,
  NoteRevision,
  NoteRevisionInfo,
  SpacesBackup,
  PutNoteBody,
  PasskeyRecord,
  CreateShareBody,
  ReplaceShareBody,
  ShareInfo,
  VaultRecord,
  KdfParams,
  SignInStatus,
  UnfurlResult,
  CreateFileBody,
  CreateFileResponse,
  FilePart,
  StorageInfo,
  CreateFileShareBody,
  FileShareInfo,
  ShareEvent,
  UpdateShareBody,
  MyKey,
  UserKey,
  AddMemberBody,
  CreateSpaceBody,
  PutSpaceItemBody,
  RotateSpaceBody,
  SpaceInfo,
  SpaceInvite,
  SpaceItem,
  SpaceItemFlags,
  SpaceKeyLink,
  SpaceMember,
  SpaceRole,
} from '../../shared/types'
import type { VersionInfo } from '../../shared/release'
import type { CreationOptionsJSON, RequestOptionsJSON } from './passkeys'

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(`API ${status}`)
  }
}

/** The deployment's storage limit for each person (MAX_STORAGE_MB_PER_USER) refused an upload. */
export const isQuotaError = (err: unknown): err is ApiError & { body: { used: number; limit: number } } =>
  err instanceof ApiError && err.status === 507 && typeof (err.body as { limit?: unknown } | null)?.limit === 'number'

/**
 * Network failures (offline) surface as a plain TypeError from fetch;
 * everything the server answered surfaces as ApiError.
 */
async function req<T>(path: string, init?: RequestInit): Promise<T> {
  // The demo build answers from the browser; the flag is fixed at build time, so the normal build drops this.
  if (import.meta.env.VITE_DEMO === '1') {
    const { demoServer } = await import('./demo')
    return (await demoServer.handle(init?.method ?? 'GET', path, init?.body ? JSON.parse(String(init.body)) : undefined)) as T
  }
  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    // An expired Cloudflare Access session answers with a redirect to the login
    // page. Don't follow it (it would fail as a CORS error and look like "offline").
    redirect: 'manual',
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (res.type === 'opaqueredirect') throw new ApiError(401, null)
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 403) reportNotAllowed(body)
    throw new ApiError(res.status, body)
  }
  return body as T
}

/** Fired when the server says this account may not use NoteFlare (removed in Settings → People, or never added). */
export const NOT_ALLOWED_EVENT = 'noteflare:not-allowed'

/** The 403 `{ error: 'not_allowed', email }` every session request gets once you're off the list. */
export function notAllowedEmail(body: unknown): string | null {
  const b = body as { error?: unknown; email?: unknown } | null
  return b?.error === 'not_allowed' && typeof b.email === 'string' ? b.email : null
}

function reportNotAllowed(body: unknown) {
  const email = notAllowedEmail(body)
  if (email && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(NOT_ALLOWED_EVENT, { detail: email }))
}

/** What /api/me adds for the web app: whether Settings → People is yours to manage, whether anyone manages it, and built-in sign-in. */
export type AppMe = MeResponse & { admin?: boolean; peopleManaged?: boolean; login?: 'builtin' }

/**
 * Sign-in keys sent beside a vault record (never inside it, so they're never kept on the device):
 * the keys to save, and the current ones that prove it's the owner. All base64, 32 bytes.
 */
export interface VaultKeys {
  authKey?: string
  recoveryAuthKey?: string
  currentAuthKey?: string
  currentRecoveryAuthKey?: string
}

/** The answer a passphrase sign-in gets when this browser needs a second proof. */
export const secondFactorMethods = (e: unknown): string[] | null => {
  const b = e instanceof ApiError && e.status === 401 ? (e.body as { error?: unknown; methods?: unknown } | null) : null
  return b?.error === 'second_factor_required' && Array.isArray(b.methods) ? (b.methods as string[]) : null
}

/** The error code of a refused request (`invalid_credentials`, `invalid_code`, `too_many_attempts`…), or null. */
export const apiErrorCode = (e: unknown): string | null => {
  const b = e instanceof ApiError ? (e.body as { error?: unknown } | null) : null
  return typeof b?.error === 'string' ? b.error : null
}

/** Settings → People (administrators only). */
export interface PeopleList {
  admins: string[]
  people: { email: string; addedBy: string; addedAt: number }[]
  editable: boolean
  /** Built-in sign-in: each address's latest link. */
  invites?: InviteInfo[]
}

/** A link an administrator made (built-in sign-in): to join, or to sign in once. Never its token. */
export interface InviteInfo {
  email: string
  kind: 'join' | 'signin'
  createdAt: number
  expiresAt: number
  usedAt: number | null
}

/** A new link, shown once: `${origin}/join#${token}`. */
export interface NewLink {
  token: string
  expiresAt: number
  kind: 'join' | 'signin'
}

/** A signed-in browser (built-in sign-in), for Settings → Security. */
export interface SessionInfo {
  id: string
  browser: string | null
  createdAt: number
  lastSeenAt: number
  current: boolean
}

/** A trusted browser: the passphrase alone signs in there. */
export interface DeviceInfo {
  id: string
  browser: string | null
  createdAt: number
  lastUsedAt: number | null
  expiresAt: number
  current: boolean
}

/** The address of a link, from its token. The token goes after #, so the browser never sends it anywhere. */
export const linkUrl = (token: string) => `${location.origin}/join#${token}`

/** Binary requests (attachments). The server marks them no-store; the app keeps its own encrypted copy (blobCache). */
async function raw(path: string, init?: RequestInit): Promise<Response> {
  if (import.meta.env.VITE_DEMO === '1') throw new ApiError(404, { error: 'not_in_demo' }) // no attachment storage or server backups
  const res = await fetch(`/api${path}`, { credentials: 'same-origin', redirect: 'manual', ...init })
  if (res.type === 'opaqueredirect') throw new ApiError(401, null)
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    if (res.status === 403) reportNotAllowed(body)
    throw new ApiError(res.status, body)
  }
  return res
}

/** The query that puts an upload in a shared notebook. */
const inSpace = (space: string | undefined) => (space ? `?space=${encodeURIComponent(space)}` : '')

export interface PutBlobOptions {
  /** Upload into this shared notebook. */
  space?: string
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
}

/** Upload with progress and cancel, which fetch can't do. Network failures are TypeErrors, as with fetch. Resolves with the response's JSON, if any. */
function putWithProgress(path: string, data: Uint8Array<ArrayBuffer>, { onProgress, signal }: PutBlobOptions): Promise<unknown> {
  if (import.meta.env.VITE_DEMO === '1') return Promise.reject(new ApiError(404, { error: 'not_in_demo' }))
  return new Promise((resolve, reject) => {
    const aborted = () => new DOMException('Aborted', 'AbortError')
    if (signal?.aborted) return reject(aborted())
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', `/api${path}`)
    xhr.withCredentials = true
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total)
    }
    xhr.onload = () => {
      let body: unknown = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body)
      reject(new ApiError(xhr.status, body))
    }
    xhr.onerror = () => reject(new TypeError('Network error'))
    xhr.onabort = () => reject(aborted())
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(data)
  })
}

/** First-run setup of the Cloudflare Access login (no sign-in yet). */
export interface SetupInfo {
  needed: boolean
  host?: string
  emails?: string
  tokenUrl?: string
}

export const api = {
  setupInfo: () => req<SetupInfo>('/setup'),
  setup: (token: string, emails: string) =>
    req<{ ok: true; teamDomain: string }>('/setup', { method: 'POST', body: JSON.stringify({ token, emails }) }),
  me: () => req<AppMe>('/me'),
  listPeople: () => req<PeopleList>('/people'),
  addPerson: (email: string) => req<PeopleList['people'][number] & { invite?: NewLink }>('/people', { method: 'POST', body: JSON.stringify({ email }) }),
  newLink: (email: string) => req<NewLink>(`/people/${encodeURIComponent(email)}/link`, { method: 'POST', body: '{}' }),
  removePerson: (email: string) => req<void>(`/people/${encodeURIComponent(email)}`, { method: 'DELETE' }),
  version: (refresh = false) => req<VersionInfo>(refresh ? '/version?refresh=1' : '/version'),
  getVault: () => req<VaultRecord>('/vault'),
  putVault: (v: VaultRecord, keys: VaultKeys = {}) => {
    const { kdf, wrappedDek, recoveryDek, version } = v
    return req<{ version: number }>('/vault', { method: 'PUT', body: JSON.stringify({ kdf, wrappedDek, recoveryDek, version, ...keys }) })
  },
  // Built-in sign-in (docs/LOGIN-PLAN.md). Only sign-in keys go out: never a passphrase, code or key.
  prelogin: (email: string) => req<{ kdf: KdfParams }>('/auth/prelogin', { method: 'POST', body: JSON.stringify({ email }) }),
  login: (email: string, authKey: string, totp?: string) =>
    req<VaultRecord>('/auth/login', { method: 'POST', body: JSON.stringify({ email, authKey, ...(totp && { totp }) }) }),
  recover: (email: string, recoveryAuthKey: string) => req<VaultRecord>('/auth/recover', { method: 'POST', body: JSON.stringify({ email, recoveryAuthKey }) }),
  endSession: () => req<void>('/auth/signout', { method: 'POST', body: '{}' }),
  saveVerifier: (keys: VaultKeys) => req<SignInStatus>('/auth/verifier', { method: 'PUT', body: JSON.stringify(keys) }),
  startTotp: () => req<{ secret: string; uri: string }>('/auth/totp', { method: 'POST', body: '{}' }),
  confirmTotp: (code: string, currentAuthKey?: string) =>
    req<{ totp: true }>('/auth/totp/confirm', { method: 'POST', body: JSON.stringify({ code, ...(currentAuthKey && { currentAuthKey }) }) }),
  removeTotp: (currentAuthKey: string) => req<void>('/auth/totp', { method: 'DELETE', body: JSON.stringify({ currentAuthKey }) }),
  /** Add a passkey's wrapped key; with `registration` the server verifies it and it also signs in. */
  addPasskey: (p: Omit<PasskeyRecord, 'createdAt' | 'signIn'> & { registration?: unknown; currentAuthKey?: string }) => req<PasskeyRecord>('/passkeys', { method: 'POST', body: JSON.stringify(p) }),
  passkeyOptions: () => req<CreationOptionsJSON>('/auth/passkeys/options', { method: 'POST', body: '{}' }),
  passkeySignInOptions: () => req<RequestOptionsJSON>('/auth/passkey/options', { method: 'POST', body: '{}' }),
  passkeySignIn: (assertion: unknown) => req<VaultRecord>('/auth/passkey/verify', { method: 'POST', body: JSON.stringify(assertion) }),
  inviteCheck: (token: string) => req<{ email: string; hasVault: boolean }>('/auth/invite/check', { method: 'POST', body: JSON.stringify({ token }) }),
  inviteRedeem: (token: string, fresh?: { vault: VaultRecord } & VaultKeys) =>
    req<VaultRecord>('/auth/invite/redeem', { method: 'POST', body: JSON.stringify({ token, ...fresh }) }),
  bootstrap: (email: string, setupCode: string, fresh?: { vault: VaultRecord } & VaultKeys) =>
    req<VaultRecord>('/auth/bootstrap', { method: 'POST', body: JSON.stringify({ email, setupCode, ...fresh }) }),
  sessions: () => req<SessionInfo[]>('/auth/sessions'),
  endOneSession: (id: string) => req<void>(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  endOtherSessions: () => req<void>('/auth/sessions', { method: 'DELETE' }),
  devices: () => req<DeviceInfo[]>('/auth/devices'),
  forgetDevice: (id: string) => req<void>(`/auth/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listShares: () => req<ShareInfo[]>('/shares'),
  createShare: (body: CreateShareBody) => req<ShareInfo>('/shares', { method: 'POST', body: JSON.stringify(body) }),
  revokeShare: (id: string) => req<void>(`/shares/${id}`, { method: 'DELETE' }),
  updateShare: (id: string, body: UpdateShareBody) => req<ShareInfo>(`/shares/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  replaceShare: (id: string, body: ReplaceShareBody) => req<ShareInfo>(`/shares/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  listFileShares: () => req<FileShareInfo[]>('/file-shares'),
  createFileShare: (body: CreateFileShareBody) => req<FileShareInfo>('/file-shares', { method: 'POST', body: JSON.stringify(body) }),
  updateFileShare: (id: string, body: UpdateShareBody) => req<FileShareInfo>(`/file-shares/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  revokeFileShare: (id: string) => req<void>(`/file-shares/${id}`, { method: 'DELETE' }),
  shareEvents: (id: string) => req<ShareEvent[]>(`/share-events/${id}`),
  // Identity keys, for shared notebooks.
  getMyKey: () => req<MyKey>('/keys/me'),
  putMyKey: (key: MyKey) => req<MyKey>('/keys/me', { method: 'PUT', body: JSON.stringify(key) }),
  getUserKey: (email: string) => req<UserKey>(`/keys/${encodeURIComponent(email)}`),
  // Shared notebooks (see sync/spaces.ts).
  listSpaces: () => req<SpaceInfo[]>('/spaces'),
  createSpace: (body: CreateSpaceBody) => req<SpaceInfo>('/spaces', { method: 'POST', body: JSON.stringify(body) }),
  updateSpace: (id: string, meta: string) => req<{ meta: string }>(`/spaces/${id}`, { method: 'PATCH', body: JSON.stringify({ meta }) }),
  deleteSpace: (id: string) => req<void>(`/spaces/${id}`, { method: 'DELETE' }),
  addSpaceMember: (id: string, body: AddMemberBody) => req<SpaceMember>(`/spaces/${id}/members`, { method: 'POST', body: JSON.stringify(body) }),
  setSpaceRole: (id: string, email: string, role: Exclude<SpaceRole, 'owner'>) =>
    req<{ email: string; role: SpaceRole }>(`/spaces/${id}/members/${encodeURIComponent(email)}`, { method: 'PATCH', body: JSON.stringify({ role }) }),
  leaveSpace: (id: string) => req<void>(`/spaces/${id}/members/me`, { method: 'DELETE' }),
  rotateSpace: (id: string, body: RotateSpaceBody) => req<SpaceInfo>(`/spaces/${id}/rotate`, { method: 'POST', body: JSON.stringify(body) }),
  // Pending invites (owner only): people who haven't set up NoteFlare yet, and whether they have now.
  listSpaceInvites: (id: string) => req<SpaceInvite[]>(`/spaces/${id}/invites`),
  listMyInvites: () => req<SpaceInvite[]>('/space-invites'),
  inviteToSpace: (id: string, email: string, role: Exclude<SpaceRole, 'owner'>) =>
    req<SpaceInvite>(`/spaces/${id}/invites`, { method: 'POST', body: JSON.stringify({ email, role }) }),
  removeSpaceInvite: (id: string, email: string) => req<void>(`/spaces/${id}/invites/${encodeURIComponent(email)}`, { method: 'DELETE' }),
  spaceKeyChain: (id: string) => req<SpaceKeyLink[]>(`/spaces/${id}/keys`),
  listSpaceItems: (id: string, since = 0, page?: { limit: number; after?: string }) =>
    req<SpaceItem[]>(`/spaces/${id}/items?since=${since}${page ? `&limit=${page.limit}${page.after ? `&after=${page.after}` : ''}` : ''}`),
  spaceItemIndex: (id: string) => req<{ id: string; version: number }[]>(`/spaces/${id}/items/index`),
  getSpaceItem: (id: string, item: string) => req<SpaceItem>(`/spaces/${id}/items/${item}`),
  putSpaceItem: (id: string, item: string, body: PutSpaceItemBody) => req<SpaceItem>(`/spaces/${id}/items/${item}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteSpaceItem: (id: string, item: string) => req<void>(`/spaces/${id}/items/${item}`, { method: 'DELETE' }),
  putSpaceItemFlags: (id: string, item: string, flags: SpaceItemFlags) =>
    req<SpaceItem>(`/spaces/${id}/items/${item}/flags`, { method: 'PUT', body: JSON.stringify(flags) }),
  removePasskey: (id: string) => req<void>(`/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listNotes: (since = 0, page?: { limit: number; after?: string }) =>
    req<EncryptedNote[]>(`/notes?since=${since}${page ? `&limit=${page.limit}${page.after ? `&after=${page.after}` : ''}` : ''}`),
  noteIndex: () => req<{ id: string; version: number }[]>('/notes/index'),
  getNote: (id: string) => req<EncryptedNote>(`/notes/${id}`),
  /** What a page is; `image` also fetches its preview image, `page` sends the page itself back for a saved copy. */
  unfurl: (url: string, opts: { image?: boolean; page?: boolean } = {}) => req<UnfurlResult>('/unfurl', { method: 'POST', body: JSON.stringify({ url, ...opts }) }),
  /** A saved page's pictures, fetched by the Worker: link → base64 picture, for those it could fetch. */
  unfurlImages: (urls: string[]) =>
    req<{ images: Record<string, { type: string; data: string }> }>('/unfurl/images', { method: 'POST', body: JSON.stringify({ urls }) }),
  putNote: (id: string, body: PutNoteBody) =>
    req<EncryptedNote>(`/notes/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  createNotes: (notes: BatchNoteItem[]) =>
    req<BatchResult>('/notes/batch', { method: 'POST', body: JSON.stringify({ notes }) }),
  deleteNote: (id: string) => req<void>(`/notes/${id}`, { method: 'DELETE' }),
  // Protected notes: the same calls on their own table (see protected.tsx), and moving between the two.
  listProtected: (since = 0, page?: { limit: number; after?: string }) =>
    req<EncryptedNote[]>(`/protected?since=${since}${page ? `&limit=${page.limit}${page.after ? `&after=${page.after}` : ''}` : ''}`),
  protectedIndex: () => req<{ id: string; version: number }[]>('/protected/index'),
  getProtected: (id: string) => req<EncryptedNote>(`/protected/${id}`),
  putProtected: (id: string, body: PutNoteBody) => req<EncryptedNote>(`/protected/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  createProtected: (notes: BatchNoteItem[]) => req<BatchResult>('/protected/batch', { method: 'POST', body: JSON.stringify({ notes }) }),
  deleteProtected: (id: string) => req<void>(`/protected/${id}`, { method: 'DELETE' }),
  /** Your shared notebooks for a downloaded backup, still encrypted; null when there are none. */
  backupSpaces: () => req<SpacesBackup | null>('/backup/spaces'),
  // Earlier versions of a note (web app only). `base` is /notes/<id>, /protected/<id> or /spaces/<space>/items/<id>.
  listRevisions: (base: string) => req<NoteRevisionInfo[]>(`${base}/revisions`),
  getRevision: (base: string, version: number) => req<NoteRevision>(`${base}/revisions/${version}`),
  keepRevision: (base: string, version: number) =>
    req<NoteRevision>(`${base}/revisions`, { method: 'POST', body: JSON.stringify({ version } satisfies KeepRevisionBody) }),
  deleteRevision: (base: string, version: number) => req<void>(`${base}/revisions/${version}`, { method: 'DELETE' }),
  deleteRevisions: (base: string) => req<void>(`${base}/revisions`, { method: 'DELETE' }),
  moveNote: (body: MoveNoteBody) => req<EncryptedNote>('/protected/move', { method: 'POST', body: JSON.stringify(body) }),
  listTokens: () => req<ApiToken[]>('/tokens'),
  createToken: (body: CreateTokenBody) =>
    req<CreateTokenResponse>('/tokens', { method: 'POST', body: JSON.stringify(body) }),
  revokeToken: (id: string) => req<void>(`/tokens/${id}`, { method: 'DELETE' }),
  putBlob: (id: string, data: Uint8Array<ArrayBuffer>, opts?: PutBlobOptions) =>
    opts
      ? putWithProgress(`/blobs/${id}${inSpace(opts.space)}`, data, opts).then(() => undefined)
      : raw(`/blobs/${id}`, { method: 'PUT', body: data, headers: { 'Content-Type': 'application/octet-stream' } }).then(() => undefined),
  getBlob: (id: string) => raw(`/blobs/${id}`).then(async (res) => new Uint8Array(await res.arrayBuffer())),
  listBackups: () => req<{ backups: { date: string; size: number }[] }>('/backups').then((r) => r.backups),
  getBackup: (date: string) => raw(`/backups/${date}`).then((res) => res.text()),
  deleteBlob: (id: string) => raw(`/blobs/${id}`, { method: 'DELETE' }).then(() => undefined),
  // Files (attachment format v2): uploaded in parts, read as a stream.
  /** In a shared notebook (`space`), the file is the notebook's. */
  createFile: (body: CreateFileBody, space?: string) =>
    import.meta.env.VITE_DEMO === '1'
      ? Promise.reject(new ApiError(404, { error: 'not_in_demo' }))
      : req<CreateFileResponse>(`/files${inSpace(space)}`, { method: 'POST', body: JSON.stringify(body) }),
  putFilePart: (id: string, n: number, data: Uint8Array<ArrayBuffer>, opts: PutBlobOptions = {}) =>
    putWithProgress(`/files/${id}/parts/${n}${inSpace(opts.space)}`, data, opts) as Promise<FilePart>,
  completeFile: (id: string, parts: FilePart[], space?: string) =>
    req<{ id: string; size: number }>(`/files/${id}/complete${inSpace(space)}`, { method: 'POST', body: JSON.stringify({ parts }) }),
  /** The encrypted file as a response, so it can be read as it arrives. Its key and header are in X-File-* headers. */
  getFile: (id: string, init?: RequestInit) => raw(`/files/${id}`, init),
  deleteFile: (id: string) => raw(`/files/${id}`, { method: 'DELETE' }).then(() => undefined),
  storage: () =>
    import.meta.env.VITE_DEMO === '1' ? Promise.reject(new ApiError(404, { error: 'not_in_demo' })) : req<StorageInfo>('/storage'),
  /** A note's live document (its encrypted entries after `after`): in a shared notebook, or (null) among your own notes. */
  liveEntries: (space: string | null, item: string, after = 0) =>
    req<{ entries: LiveEntry[] }>(`${space ? `/spaces/${space}/items/${item}` : `/notes/${item}`}/live${after ? `?after=${after}` : ''}`).then((r) => r.entries),
  /** Deleted attachments the server still keeps (yours and your shared notebooks'), and keeping the ones a note uses. */
  retiredAttachments: () => req<{ ids: string[] }>('/attachments/retired'),
  keepAttachments: (ids: string[]) => req<{ kept: number }>('/attachments/keep', { method: 'POST', body: JSON.stringify({ ids }) }),
  // Reminder notifications (see push.ts): this browser's push subscription, and an opaque token and time per reminder.
  /** The deployment's VAPID public key, or null when push is off. */
  pushKey: () => req<{ publicKey: string | null }>('/push/key').then((r) => r.publicKey),
  pushSubscribe: (subscription: PushSubscriptionJSON) => req<void>('/push/subscribe', { method: 'POST', body: JSON.stringify(subscription) }),
  pushUnsubscribe: (endpoint: string) => req<void>('/push/subscribe', { method: 'DELETE', body: JSON.stringify({ endpoint }) }),
  /** Your reminders the server hasn't sent yet. */
  listReminders: () => req<{ reminders: { token: string; fireAt: number }[] }>('/reminders').then((r) => r.reminders),
  putReminder: (token: string, fireAt: number) => req<void>(`/reminders/${token}`, { method: 'PUT', body: JSON.stringify({ fireAt }) }),
  deleteReminder: (token: string) => req<void>(`/reminders/${token}`, { method: 'DELETE' }),
}
