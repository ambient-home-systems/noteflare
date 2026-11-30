/**
 * Sync for shared notebooks ("spaces"). Each space runs the same engine as your own notes
 * (NoteSync: outbox, merges, conflict copies, offline queue), with three things swapped in:
 *
 * - SpaceCipher: the space's key instead of your data key, and the older keys from the key
 *   chain, so notes written before a rotation still open;
 * - spaceSyncApi: the /spaces/:id/items routes. Pin, archive and order are yours alone, so a
 *   change to only those goes to the flags route and doesn't count as an edit for the others;
 * - its own on-device database, `noteflare-space-<id>`, removed when you leave or sign out.
 *
 * SpacesManager opens your spaces with your identity key (identity.ts), runs an engine for
 * each, and does what needs keys: creating a space, adding a member (their public key wraps
 * the space key), and moving a space to a new key when someone is removed or leaves. After a
 * move, an editor's app saves notes still under an old key again, under the new one.
 */
import type { BatchResult, EncryptedNote, PutNoteBody, SpaceInfo, SpaceItem, SpaceRole } from '../../../shared/types'
import { api, ApiError } from '../api'
import { noteHref } from '../noteLinks'
import {
  createSpaceKey,
  decryptSpaceItem,
  decryptSpaceMeta,
  encryptSpaceItem,
  encryptSpaceMeta,
  openPreviousKey,
  sealPreviousKey,
  unwrapSpaceKey,
  wrapSpaceKey,
  type NotePayload,
  type SpaceKey,
  type SpaceMeta,
} from '../crypto'
import { NoteSync, type NoteCipher, type Snapshot, type SyncApi, type SyncHooks } from './engine'
import { createLocalStore, type LocalStore } from './localStore'

export const SPACE_DB_PREFIX = 'noteflare-space-'

export type SpacesHttp = Pick<
  typeof api,
  | 'listSpaces'
  | 'createSpace'
  | 'updateSpace'
  | 'deleteSpace'
  | 'addSpaceMember'
  | 'setSpaceRole'
  | 'leaveSpace'
  | 'rotateSpace'
  | 'spaceKeyChain'
  | 'listSpaceItems'
  | 'spaceItemIndex'
  | 'getSpaceItem'
  | 'putSpaceItem'
  | 'deleteSpaceItem'
  | 'putSpaceItemFlags'
  | 'getUserKey'
>

// ---------------------------------------------------------------- keys

/** A space's keys: the current one for writing, and older ones for reading notes not yet moved over. */
export class SpaceCipher implements NoteCipher {
  constructor(
    readonly spaceId: string,
    public version: number,
    public current: SpaceKey,
    public older: Map<number, CryptoKey> = new Map(),
  ) {}

  encrypt(id: string, payload: NotePayload) {
    return encryptSpaceItem(this.current.key, this.spaceId, id, payload)
  }

  async decrypt(id: string, ciphertext: string, iv: string): Promise<NotePayload> {
    try {
      return await decryptSpaceItem(this.current.key, this.spaceId, id, ciphertext, iv)
    } catch (err) {
      for (const v of [...this.older.keys()].sort((a, b) => b - a)) {
        try {
          return await decryptSpaceItem(this.older.get(v)!, this.spaceId, id, ciphertext, iv)
        } catch {
          /* an older one, then */
        }
      }
      throw err
    }
  }
}

// ---------------------------------------------------------------- the server, as the engine sees it

/** A shared note as the engine stores it: like your own notes, with who changed it last. */
const toRow = (item: SpaceItem): EncryptedNote & { updatedBy: string } => ({
  id: item.id,
  ciphertext: item.ciphertext,
  iv: item.iv,
  pinned: item.pinned,
  archived: item.archived,
  trashedAt: item.trashedAt,
  position: item.position,
  version: item.version,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
  updatedBy: item.updatedBy,
})

export interface SpaceSyncApi extends SyncApi {
  /** The last server copy of each note: its key version, and the base for telling edits from flag changes. */
  rows: Map<string, SpaceItem>
}

export function spaceSyncApi(spaceId: string, cipher: SpaceCipher, http: SpacesHttp, opts: { onStaleKey: () => Promise<void> }): SpaceSyncApi {
  const rows = new Map<string, SpaceItem>()
  const keep = (item: SpaceItem) => (rows.set(item.id, item), toRow(item))

  /** Whether two ciphertexts of a note hold the same note (each encryption looks different). */
  const sameNote = async (id: string, a: { ciphertext: string; iv: string }, b: { ciphertext: string; iv: string }) => {
    try {
      const [x, y] = await Promise.all([cipher.decrypt(id, a.ciphertext, a.iv), cipher.decrypt(id, b.ciphertext, b.iv)])
      return JSON.stringify(x) === JSON.stringify(y)
    } catch {
      return false
    }
  }

  const putContent = async (id: string, body: PutNoteBody): Promise<SpaceItem> => {
    const send = (sealed: { ciphertext: string; iv: string }) =>
      // `keep` is passed on its own, so it survives the stale-key retry, which seals the body again.
      http.putSpaceItem(spaceId, id, { ...sealed, keyVersion: cipher.version, baseVersion: body.baseVersion, trashedAt: body.trashedAt, ...(body.keep && { keep: true }) })
    try {
      return await send(body)
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409)) throw err
      const b = err.body as { error?: string; current?: SpaceItem } | null
      // Someone else saved first: the engine merges with their copy, as for your own notes.
      if (b?.error === 'conflict' && b.current) throw new ApiError(409, { error: 'conflict', current: keep(b.current) })
      if (b?.error !== 'stale_key') throw err
      // The space moved to a new key since this was encrypted: open the new key and send it again under it.
      await opts.onStaleKey()
      return send(await cipher.encrypt(id, await cipher.decrypt(id, body.ciphertext, body.iv)))
    }
  }

  return {
    rows,
    listNotes: async (since, page) => (await http.listSpaceItems(spaceId, since, page)).map(keep),
    noteIndex: () => http.spaceItemIndex(spaceId),
    getNote: async (id) => keep(await http.getSpaceItem(spaceId, id)),
    async putNote(id, body) {
      const prev = rows.get(id)
      const content =
        !prev ||
        body.baseVersion === 0 ||
        body.baseVersion !== prev.version ||
        (prev.trashedAt !== null) !== (body.trashedAt !== null) ||
        prev.keyVersion !== cipher.version ||
        !(await sameNote(id, prev, body))
      let item = content ? await putContent(id, body) : prev
      if (item.pinned !== body.pinned || item.archived !== body.archived || item.position !== body.position) {
        item = await http.putSpaceItemFlags(spaceId, id, { pinned: body.pinned, archived: body.archived, position: body.position })
      }
      return keep(item)
    },
    async deleteNote(id) {
      await http.deleteSpaceItem(spaceId, id)
      rows.delete(id)
    },
    // Moving notes into a space creates them one by one: spaces have no batch route.
    async createNotes(notes): Promise<BatchResult> {
      const out: BatchResult = { created: [], skipped: [] }
      for (const n of notes) {
        try {
          const body: PutNoteBody = { ciphertext: n.ciphertext, iv: n.iv, pinned: n.pinned, archived: n.archived, trashedAt: n.trashedAt, position: n.position, baseVersion: 0 }
          const saved = await this.putNote(n.id, body)
          out.created.push({ id: saved.id, version: saved.version, createdAt: saved.createdAt, updatedAt: saved.updatedAt })
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 409)) throw err
          out.skipped.push(n.id)
        }
      }
      return out
    },
  }
}

// ---------------------------------------------------------------- the manager

export interface SpaceView {
  id: string
  info: SpaceInfo
  /** Its name, color and icon; null when its key couldn't be opened here. */
  meta: SpaceMeta | null
  /** Its notes, as the engine has them; null until its key opens. */
  snapshot: Snapshot | null
}

interface Session {
  info: SpaceInfo
  meta: SpaceMeta | null
  cipher: SpaceCipher | null
  api: SpaceSyncApi | null
  engine: NoteSync | null
  store: LocalStore | null
  /** Notes already sent again under the current key, so a slow server isn't asked twice. */
  resaved: Set<string>
}

export interface SpacesDeps {
  me: string
  identity: { publicKey: string; privateKey: CryptoKey }
  http: SpacesHttp
  /** The on-device database for a space. */
  storeFor?: (spaceId: string) => LocalStore
  hooks: SyncHooks
}

export class SpacesManager {
  private sessions = new Map<string, Session>()
  private views: SpaceView[] = []
  private listeners = new Set<() => void>()
  private refreshing: Promise<void> | null = null
  private stopped = false

  constructor(private readonly deps: SpacesDeps) {}

  getSnapshot = () => this.views

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private publish() {
    this.views = [...this.sessions.entries()].map(([id, s]) => ({ id, info: s.info, meta: s.meta, snapshot: s.engine?.getSnapshot() ?? null }))
    this.listeners.forEach((fn) => fn())
  }

  /** The engine of one space, to read and change its notes. */
  engine = (spaceId: string) => this.sessions.get(spaceId)?.engine ?? null

  /** A space's cipher (its key chain), to open its earlier versions; null until its key is open. */
  cipher = (spaceId: string) => this.sessions.get(spaceId)?.cipher ?? null

  /** Every key of the spaces open here, current and older: their attachments open with one of them. */
  allKeys = (): CryptoKey[] => [...this.sessions.values()].flatMap((s) => (s.cipher ? [s.cipher.current.key, ...s.cipher.older.values()] : []))

  /** A space's keys for live editing: the current one to write with, any version to read with. */
  liveKeys = (spaceId: string): { version: number; key: CryptoKey; byVersion: (v: number) => CryptoKey | undefined } | null => {
    const c = this.sessions.get(spaceId)?.cipher
    if (!c) return null
    return { version: c.version, key: c.current.key, byVersion: (v) => (v === c.version ? c.current.key : c.older.get(v)) }
  }

  /** Where an attachment added to a space goes: the space, under its current key. */
  uploadTarget = (spaceId: string): { id: string; key: CryptoKey } | null => {
    const s = this.sessions.get(spaceId)
    return s?.cipher ? { id: spaceId, key: s.cipher.current.key } : null
  }

  /** Fetch your spaces, open new ones, follow key changes, drop the ones you left. */
  refresh = (): Promise<void> =>
    (this.refreshing ??= (async () => {
      try {
        const list = await this.deps.http.listSpaces()
        const seen = new Set(list.map((s) => s.id))
        for (const info of list) await this.open(info)
        for (const id of [...this.sessions.keys()]) if (!seen.has(id)) await this.drop(id)
        this.publish()
        // A member left: the owner's app moves the space to a key they never had.
        for (const info of list) if (info.rotateNeeded && info.role === 'owner') await this.rotate(info.id).catch(() => {})
      } finally {
        this.refreshing = null
      }
    })())

  private async keysFor(info: SpaceInfo): Promise<{ current: SpaceKey; older: Map<number, CryptoKey> }> {
    const { me, identity, http } = this.deps
    const current = await unwrapSpaceKey(info.wrappedKey, info.id, info.keyVersion, me, identity.privateKey)
    const older = new Map<number, CryptoKey>()
    if (info.keyVersion > 1) {
      const chain = await http.spaceKeyChain(info.id)
      let next = current.key
      for (let v = info.keyVersion - 1; v >= 1; v--) {
        const link = chain.find((l) => l.version === v)
        if (!link) break
        const prev = await openPreviousKey(next, info.id, v, link.sealed)
        older.set(v, prev.key)
        next = prev.key
      }
    }
    return { current, older }
  }

  private async open(info: SpaceInfo) {
    const s = this.sessions.get(info.id)
    if (s?.cipher && s.cipher.version === info.keyVersion) {
      if (s.info.meta !== info.meta) s.meta = await decryptSpaceMeta(s.cipher.current.key, info.id, info.meta).catch(() => s.meta)
      s.info = info
      return
    }
    let keys: Awaited<ReturnType<SpacesManager['keysFor']>>
    let meta: SpaceMeta
    try {
      keys = await this.keysFor(info)
      meta = await decryptSpaceMeta(keys.current.key, info.id, info.meta)
    } catch {
      // Wrapped for a key this device doesn't hold, or damaged: show it, without its notes.
      this.sessions.set(info.id, { info, meta: null, cipher: null, api: null, engine: null, store: null, resaved: new Set() })
      return
    }
    if (s?.cipher) {
      // The space moved to a new key: keep the engine, give it the new keys.
      s.cipher.older = keys.older
      s.cipher.current = keys.current
      s.cipher.version = info.keyVersion
      s.info = info
      s.meta = meta
      s.resaved.clear()
      this.reencryptStale(info.id)
      return
    }
    const cipher = new SpaceCipher(info.id, info.keyVersion, keys.current, keys.older)
    const syncApi = spaceSyncApi(info.id, cipher, this.deps.http, { onStaleKey: () => this.reopen(info.id) })
    const store = (this.deps.storeFor ?? ((id) => createLocalStore(`${SPACE_DB_PREFIX}${id}`)))(info.id)
    // Links between notes imported into this notebook point at its own addresses.
    const engine = new NoteSync(cipher, syncApi, store, { ...this.deps.hooks, noteHref: (id) => noteHref({ notebook: info.id, id }) })
    const session: Session = { info, meta, cipher, api: syncApi, engine, store, resaved: new Set() }
    this.sessions.set(info.id, session)
    engine.subscribe(() => this.publish())
    if (!this.stopped) await engine.start()
    this.reencryptStale(info.id)
  }

  private async reopen(spaceId: string) {
    const info = (await this.deps.http.listSpaces()).find((s) => s.id === spaceId)
    if (info) await this.open(info)
  }

  private async drop(spaceId: string) {
    const s = this.sessions.get(spaceId)
    this.sessions.delete(spaceId)
    s?.engine?.stop()
    await s?.store?.destroy()
  }

  /** Notes still under an old key: an editor's app saves them again under the current one. */
  private reencryptStale(spaceId: string) {
    const s = this.sessions.get(spaceId)
    if (!s?.engine || !s.api || !s.cipher || s.info.role === 'viewer') return
    for (const [id, row] of s.api.rows) {
      if (row.keyVersion < s.cipher.version && !s.resaved.has(id)) {
        s.resaved.add(id)
        s.engine.resave(id)
      }
    }
  }

  /** Pull one space (a live update said it changed), or all of them. */
  sync = async (spaceId?: string) => {
    const targets = spaceId ? [this.sessions.get(spaceId)] : [...this.sessions.values()]
    await Promise.all(targets.map((s) => s?.engine?.sync()))
    for (const s of targets) if (s) this.reencryptStale(s.info.id)
  }

  stop = () => {
    this.stopped = true
    for (const s of this.sessions.values()) s.engine?.stop()
  }

  // ------------------------------------------------------------ changes that need keys

  /** A new shared notebook, with you as its owner. Returns its id. */
  create = async (meta: SpaceMeta): Promise<string> => {
    const { me, identity, http } = this.deps
    const id = crypto.randomUUID()
    const key = await createSpaceKey()
    await http.createSpace({ id, meta: await encryptSpaceMeta(key.key, id, meta), wrappedKey: await wrapSpaceKey(key.raw, id, 1, me, identity.publicKey) })
    await this.refresh()
    return id
  }

  rename = async (spaceId: string, meta: SpaceMeta) => {
    const s = this.session(spaceId)
    await this.deps.http.updateSpace(spaceId, await encryptSpaceMeta(s.cipher.current.key, spaceId, meta))
    s.meta = meta
    this.publish()
  }

  /**
   * Add someone: the space key is wrapped for their public key. Pass the key you showed them the
   * fingerprint of, so it's the one used; without it, the server's current one. Returns the key used.
   */
  addMember = async (spaceId: string, email: string, role: Exclude<SpaceRole, 'owner'>, key?: string): Promise<string> => {
    const s = this.session(spaceId)
    const publicKey = key ?? (await this.deps.http.getUserKey(email)).publicKey
    await this.deps.http.addSpaceMember(spaceId, {
      email,
      role,
      keyVersion: s.cipher.version,
      wrappedKey: await wrapSpaceKey(s.cipher.current.raw, spaceId, s.cipher.version, email, publicKey),
    })
    await this.refresh()
    return publicKey
  }

  setRole = async (spaceId: string, email: string, role: Exclude<SpaceRole, 'owner'>) => {
    await this.deps.http.setSpaceRole(spaceId, email, role)
    await this.refresh()
  }

  /** Remove someone: the space moves to a new key that only the others get. */
  removeMember = (spaceId: string, email: string) => this.rotate(spaceId, [email.toLowerCase()])

  leave = async (spaceId: string) => {
    await this.deps.http.leaveSpace(spaceId)
    await this.drop(spaceId)
    this.publish()
  }

  deleteSpace = async (spaceId: string) => {
    await this.deps.http.deleteSpace(spaceId)
    await this.drop(spaceId)
    this.publish()
  }

  /** Move a space to a new key, removing `remove` at the same time. Owner only. */
  rotate = async (spaceId: string, remove: string[] = []) => {
    const { me, identity, http } = this.deps
    const s = this.session(spaceId)
    const version = s.cipher.version + 1
    const next = await createSpaceKey()
    const staying = s.info.members.filter((m) => !remove.includes(m.email))
    const keys = await Promise.all(
      staying.map(async (m) => {
        const publicKey = m.email === me ? identity.publicKey : (await http.getUserKey(m.email)).publicKey
        return { email: m.email, wrappedKey: await wrapSpaceKey(next.raw, spaceId, version, m.email, publicKey) }
      }),
    )
    const info = await http.rotateSpace(spaceId, {
      keyVersion: version,
      meta: await encryptSpaceMeta(next.key, spaceId, s.meta ?? { name: '' }),
      previous: await sealPreviousKey(next.key, spaceId, s.cipher.version, s.cipher.current.raw),
      keys,
      remove,
    })
    s.cipher.older.set(s.cipher.version, s.cipher.current.key)
    s.cipher.current = next
    s.cipher.version = version
    s.info = info
    s.resaved.clear()
    this.reencryptStale(spaceId)
    this.publish()
  }

  private session(spaceId: string) {
    const s = this.sessions.get(spaceId)
    if (!s?.cipher || !s.engine) throw new Error('This space is not open here')
    return s as Session & { cipher: SpaceCipher; engine: NoteSync }
  }
}

/** Delete every shared notebook's database on this device (signing out). */
export async function deleteSpaceStores() {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return
  const dbs = await indexedDB.databases().catch(() => [])
  await Promise.all(dbs.filter((d) => d.name?.startsWith(SPACE_DB_PREFIX)).map((d) => createLocalStore(d.name!).destroy()))
}

