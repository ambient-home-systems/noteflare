/**
 * Offline-first note sync.
 *
 * - Notes are decrypted from the on-device cache first, so the app opens instantly
 *   and works without a connection.
 * - Every edit is encrypted and written to an outbox (persisted in IndexedDB),
 *   then pushed. If the push fails because the device is offline, the session
 *   expired or the server is down, the change waits and is retried later.
 * - The server's per-note `version` detects edits made on another device. When
 *   both sides changed a note, the server copy wins and the local edit is kept as
 *   a separate "conflict copy" — nothing is silently lost.
 * - A change the server refuses (or one too large to send) stays queued and marked
 *   failed: it isn't retried by itself, isn't overwritten by pulls, and goes again when
 *   the note is edited or on retryRejected(). discardRejected() goes back to the server copy.
 *
 * Framework-free so it can be tested without React; see `useNotes` for the hook.
 */
import {
  BATCH_MAX_BYTES,
  BATCH_MAX_NOTES,
  MAX_NOTE_CIPHERTEXT,
  type BatchNoteItem,
  type BatchResult,
  type EncryptedNote,
  type PutNoteBody,
} from '../../../shared/types'
import { ApiError } from '../api'
import { decryptNote, encryptNote, textEdited, type NotePayload } from '../crypto'
import { dedupeKey, freshNotes, linkImported, type ParsedNote } from '../importMarkdown'
import { buildCategories, planCategoryImport } from '../categories'
import { isBookmark, isCategory, isNote, isTemplate } from '../kinds'
import { freshBookmarks } from '../bookmarks'
import { contentChanged, emptyNote, localRow, mergeSide, sameContent, toPayload, type Note, type NotePatch } from '../noteModel'
import type { LocalStore, OutboxEntry, Refusal } from './localStore'
import { mergeNotes } from './merge'
import { readSorts, type NoteSort } from '../sortNotes'

export interface SyncApi {
  /** One page when `page` is given (see GET /notes), else everything changed since `since`. */
  listNotes(since: number, page?: { limit: number; after?: string }): Promise<EncryptedNote[]>
  noteIndex(): Promise<{ id: string; version: number }[]>
  getNote(id: string): Promise<EncryptedNote>
  putNote(id: string, body: PutNoteBody): Promise<EncryptedNote>
  deleteNote(id: string): Promise<void>
  createNotes(notes: BatchNoteItem[]): Promise<BatchResult>
}

/**
 * How rows are encrypted. Your own notes use your data key (`dekCipher`); a shared notebook
 * uses its space key, and can read rows under its older keys too (see sync/spaces.ts).
 */
export interface NoteCipher {
  encrypt(id: string, payload: NotePayload): Promise<{ ciphertext: string; iv: string }>
  decrypt(id: string, ciphertext: string, iv: string): Promise<NotePayload>
}

export const dekCipher = (dek: CryptoKey): NoteCipher => ({
  encrypt: (id, payload) => encryptNote(dek, id, payload),
  decrypt: (id, ciphertext, iv) => decryptNote(dek, id, ciphertext, iv),
})

export interface SyncStatus {
  /** The last request reached the server. */
  online: boolean
  /** Cloudflare Access session expired; changes wait until the user signs in again. */
  authExpired: boolean
  /** A push is in progress. */
  syncing: boolean
  /** Changes on their way to the server (queued or waiting for the debounce). */
  pending: number
  /** Changes the server refused, or too large to send. Kept on this device until retried, edited or undone. */
  rejected: RejectedChange[]
  /** When the server last confirmed a pull or a push in this session (device clock); null before the first. */
  lastSyncedAt: number | null
}

export type RejectedChange = { id: string } & Refusal

export interface Snapshot {
  notes: Map<string, Note>
  loading: boolean
  status: SyncStatus
  /**
   * While the notes kept on this device are still being decrypted after the first ones were shown:
   * how many of how many. Absent (or null) once all are in `notes`.
   */
  decrypting?: { done: number; total: number } | null
}

export interface SyncHooks {
  /** A conflict copy was created. */
  onConflict(): void
  /** Edits from another device were merged into a note automatically. */
  onMerged(): void
  /** A change was refused by the server (4xx) or is too large to send. It stays on this device. */
  onRejected(): void
  /** The server confirmed a delete forever: these attachments of the note may be freed, unless a note still uses them. */
  onDeletedForever(blobs: string[]): void
  /** Nothing cached and the first load failed. */
  onLoadFailed(): void
  conflictTitle(title: string): string
  /** The address of a note in this notebook, for links between imported notes. Absent: links aren't rewritten. */
  noteHref?: (id: string) => string
}

export interface ImportResult {
  created: number
  /** Saved on this device, will upload when back online. */
  queued: number
  duplicates: number
  failed: number
}

const DEBOUNCE_MS = 700
/** Re-read a little before the last sync point so same-millisecond writes are never missed. */
const SINCE_OVERLAP_MS = 2000
const MAX_FLUSH_ROUNDS = 8
/** Rows per request when pulling: a first sync of a large notebook comes in pages. */
export const PULL_PAGE = 500
/** Repairing more notes than this one by one costs more than pulling everything once. */
const REPAIR_ONE_BY_ONE = 40
/** Notes decrypted before the board first shows: more than a first screen holds. */
export const FIRST_BATCH = 60
/** Then the rest, this many at a time, giving the page a turn between batches. */
const BATCH = 150

type FirstScreenRow = Pick<EncryptedNote, 'pinned' | 'archived' | 'trashedAt' | 'position' | 'createdAt' | 'updatedAt'>

/**
 * The order the first screen needs notes in, before anything is decrypted: in the trash or archive
 * last, then pinned, then as Notes is sorted on this device (src/lib/sortNotes.ts). The stored times
 * stand in for the dates; Title can't be known yet, so it goes by position (and the board waits for
 * every note before it shows a title sort).
 */
export function firstScreenOrder(sort: NoteSort = 'manual'): (a: FirstScreenRow, b: FirstScreenRow) => number {
  const away = (r: FirstScreenRow) => (r.trashedAt ? 2 : r.archived ? 1 : 0)
  const key = (a: FirstScreenRow, b: FirstScreenRow) => (sort === 'edited' ? b.updatedAt - a.updatedAt : sort === 'created' ? b.createdAt - a.createdAt : 0)
  return (a, b) => away(a) - away(b) || Number(b.pinned) - Number(a.pinned) || key(a, b) || b.position - a.position
}

/** Give the page a turn: after the next frame is painted where there are frames, else after other tasks. */
const nextTask = () =>
  new Promise<void>((resolve) =>
    typeof requestAnimationFrame === 'function' && typeof document !== 'undefined' && document.visibilityState === 'visible'
      ? requestAnimationFrame(() => setTimeout(resolve, 0))
      : setTimeout(resolve, 0),
  )

export class NoteSync {
  private snap: Snapshot = {
    notes: new Map(),
    loading: true,
    status: { online: true, authExpired: false, syncing: false, pending: 0, rejected: [], lastSyncedAt: null },
  }
  private listeners = new Set<() => void>()
  private outbox = new Map<string, OutboxEntry>()
  private dirty = new Set<string>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Latest enqueue per note; older encryptions that finish late are discarded. */
  private tickets = new Map<string, number>()
  /** Last server-confirmed copy of each note: the base for three-way merges. */
  private synced = new Map<string, EncryptedNote>()
  private seq = 0
  private lastSync = 0
  private flushing: Promise<void> | null = null
  private rerun: Promise<void> | null = null
  private inflightId: string | null = null
  private started: Promise<void> | null = null
  private stopped = false
  /** `id@version` of server copies that wouldn't decrypt here, so repairs don't fetch them again and again. */
  private unreadable = new Set<string>()
  /**
   * A note's title and text before the edits that aren't queued yet: a save whose text differs
   * from it asks the server to keep the copy it replaces (`keep`, see docs/PLAN.md section 9).
   * In memory only; decided without decrypting anything.
   */
  private textBefore = new Map<string, { title: string; body: string }>()

  private readonly cipher: NoteCipher

  constructor(
    key: CryptoKey | NoteCipher,
    private readonly api: SyncApi,
    private readonly store: LocalStore,
    private readonly hooks: SyncHooks,
  ) {
    this.cipher = 'encrypt' in key ? key : dekCipher(key)
  }

  /** Save a note again as it is: re-encrypts it (with a shared notebook's newest key) and sends it. */
  resave = (id: string) => {
    if (this.snap.notes.has(id)) this.schedule(id, true)
  }

  // ------------------------------------------------------------ external store

  getSnapshot = () => this.snap

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private emit(patch: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...patch }
    this.listeners.forEach((fn) => fn())
  }

  /** The server just confirmed a pull or a push. */
  private markSynced() {
    this.setStatus({ online: true, authExpired: false, lastSyncedAt: Date.now() })
  }

  private setStatus(patch: Partial<SyncStatus>) {
    const cur = this.snap.status
    if (Object.entries(patch).every(([k, v]) => cur[k as keyof SyncStatus] === v)) return
    this.emit({ status: { ...cur, ...patch } })
  }

  private setNotes(fn: (m: Map<string, Note>) => Map<string, Note>) {
    const next = fn(this.snap.notes)
    if (next !== this.snap.notes) this.emit({ notes: next })
  }

  private refreshPending() {
    const rejected: RejectedChange[] = [...this.outbox.values()]
      .filter((e) => e.failed)
      .map((e) => ({ id: e.id, ...e.failed! }))
      .sort((a, b) => a.id.localeCompare(b.id))
    const cur = this.snap.status.rejected
    const same = rejected.length === cur.length && rejected.every((r, i) => r.id === cur[i].id && r.reason === cur[i].reason && r.status === cur[i].status)
    this.setStatus({ pending: this.outbox.size - rejected.length + this.dirty.size, ...(!same && { rejected }) })
  }

  /** Queued changes that can be sent (the refused ones wait). */
  private sendable() {
    return [...this.outbox.values()].filter((e) => !e.failed)
  }

  // ------------------------------------------------------------ lifecycle

  /** Load the cache, then sync. Safe to call more than once. */
  start = () => {
    this.stopped = false
    return (this.started ??= this.load().then(() => this.sync({ reconcile: true })))
  }

  /** Stop timers; edits waiting for the debounce are queued right away. */
  stop = () => {
    this.stopped = true
    this.flushDirty()
  }

  private async load() {
    const [rows, entries, meta] = await Promise.all([this.store.allNotes(), this.store.allOutbox(), this.store.getMeta()])
    this.lastSync = meta?.lastSync ?? 0
    for (const e of entries) this.outbox.set(e.id, e)
    this.seq = entries.reduce((max, e) => Math.max(max, e.seq), 0)

    const queue: EncryptedNote[] = []
    for (const row of rows) {
      const entry = this.outbox.get(row.id)
      if (entry?.kind === 'delete') continue
      if (!entry) this.synced.set(row.id, row) // no local edits: the cached row is the server copy
      queue.push(row)
    }
    // What the first screen shows comes first (pinned, then the highest places, in the open notes), and
    // is shown as soon as it's decrypted; the rest follow in batches, each shown as it's done. The first
    // sync waits for all of them (start), so it never takes a note still decrypting for a missing one.
    queue.sort(firstScreenOrder(readSorts().notes))
    const open = async (batch: EncryptedNote[]) => {
      const out = await Promise.all(batch.map((row) => this.decryptRow(row)))
      return out.flatMap((n) => {
        if (!n) return []
        // A queued push carries the version it builds on (it may have been rebased).
        const entry = this.outbox.get(n.id)
        if (entry?.kind === 'put') n.version = entry.body.baseVersion
        return [n]
      })
    }
    // Notes that arrived meanwhile (an edit, a pull) are newer than the cached copy: they stay.
    const add = (found: Note[]) => this.setNotes((m) => {
      const next = new Map(m)
      for (const n of found) if (!next.has(n.id)) next.set(n.id, n)
      return next
    })
    const first = await open(queue.slice(0, FIRST_BATCH))
    const notes = new Map(first.map((n) => [n.id, n] as const))
    const rest = queue.length - Math.min(queue.length, FIRST_BATCH)
    this.emit({ notes, loading: queue.length === 0, decrypting: rest ? { done: notes.size, total: queue.length } : null })
    this.refreshPending()
    for (let at = FIRST_BATCH; at < queue.length; at += BATCH) {
      await nextTask()
      add(await open(queue.slice(at, at + BATCH)))
      const done = Math.min(queue.length, at + BATCH)
      this.emit({ decrypting: done < queue.length ? { done, total: queue.length } : null })
    }
  }

  /** Push queued changes, then pull what changed elsewhere. */
  sync = async (opts: { reconcile?: boolean } = {}) => {
    await this.flush()
    if (this.snap.status.authExpired) {
      this.finishLoading(false)
      return
    }
    try {
      await this.pull(opts.reconcile ?? false)
      this.markSynced()
      this.finishLoading(true)
    } catch (err) {
      this.handleError(err)
      this.finishLoading(false)
    }
  }

  /** Called on a timer: retry queued pushes, or check whether we're back online. */
  retry = () => {
    if (this.flushing) return
    if (!this.snap.status.online || this.snap.status.authExpired) void this.sync({ reconcile: true })
    else if (this.sendable().length) void this.flush()
  }

  markOffline = () => this.setStatus({ online: false })

  hasUnqueuedEdits = () => this.dirty.size > 0

  /** A change to this note hasn't reached the server yet (waiting, queued or being sent). */
  hasLocalWork = (id: string) => this.dirty.has(id) || this.outbox.has(id)

  private finishLoading(ok: boolean) {
    if (!this.snap.loading) return
    if (!ok && this.snap.notes.size === 0) this.hooks.onLoadFailed()
    this.emit({ loading: false })
  }

  private handleError(err: unknown) {
    if (err instanceof ApiError) {
      if (err.status === 401) this.setStatus({ authExpired: true })
      else this.setStatus({ online: true })
    } else {
      this.setStatus({ online: false })
    }
  }

  // ------------------------------------------------------------ pull

  private async pull(reconcile: boolean) {
    const isBusy = (id: string) => this.outbox.has(id) || this.dirty.has(id)
    // Only notes the server already knew about, untouched locally, may be removed by reconciliation.
    const removable = new Set(
      [...this.snap.notes.values()].filter((n) => n.version > 0 && !isBusy(n.id)).map((n) => n.id),
    )

    const [rows, index] = await Promise.all([
      this.listSince(Math.max(0, this.lastSync - SINCE_OVERLAP_MS)),
      reconcile ? this.api.noteIndex() : Promise.resolve(null),
    ])

    const newer = rows.filter((r) => !isBusy(r.id) && (this.snap.notes.get(r.id)?.version ?? 0) < r.version)
    // The pull goes by time and can miss a write whose server timestamp fell before our sync point.
    // The index has every note's version: fetch the ones this device has older, or not at all.
    if (index) {
      const pulled = new Map(rows.map((r) => [r.id, r.version]))
      const stale = index.filter(
        (x) =>
          !isBusy(x.id) &&
          Math.max(this.snap.notes.get(x.id)?.version ?? 0, pulled.get(x.id) ?? 0) < x.version &&
          !this.unreadable.has(`${x.id}@${x.version}`),
      )
      if (stale.length) newer.push(...(await this.fetchRows(stale.map((x) => x.id))))
    }
    const decode = async (list: EncryptedNote[]) =>
      (
        await Promise.all(
          list.map(async (r) => {
            const n = await this.decryptRow(r)
            if (!n) this.unreadable.add(`${r.id}@${r.version}`)
            return { r, n }
          }),
        )
      ).filter((d): d is { r: EncryptedNote; n: Note } => !!d.n)
    let early: { r: EncryptedNote; n: Note }[] = []
    // A first sync on a new device: what the first screen shows goes up at once, before the rest is decrypted.
    if (this.snap.loading && this.snap.notes.size === 0 && newer.length > FIRST_BATCH) {
      newer.sort(firstScreenOrder(readSorts().notes))
      early = await decode(newer.slice(0, FIRST_BATCH))
      this.setNotes((m) => {
        const next = new Map(m)
        for (const { n } of early) if (!next.has(n.id)) next.set(n.id, n)
        return next
      })
      this.emit({ loading: false, decrypting: { done: early.length, total: newer.length } })
      await nextTask()
    }
    const decoded = [...early, ...(await decode(early.length ? newer.slice(FIRST_BATCH) : newer))]
    if (early.length) this.emit({ decrypting: null })

    // Deleted forever on another device, or purged from the trash by the server.
    let removed: string[] = []
    if (index) {
      const live = new Set(index.map((x) => x.id))
      removed = [...removable].filter((id) => !live.has(id) && !isBusy(id))
    }

    if (decoded.length || removed.length) {
      this.setNotes((m) => {
        const next = new Map(m)
        for (const { n } of decoded) {
          if (isBusy(n.id)) continue
          const cur = next.get(n.id)
          if (!cur || cur.version < n.version) next.set(n.id, n)
        }
        for (const id of removed) next.delete(id)
        return next
      })
    }
    for (const { r } of decoded) if (!isBusy(r.id)) this.synced.set(r.id, r)
    for (const id of removed) this.synced.delete(id)
    await Promise.all([this.store.putNotes(decoded.map((d) => d.r)), this.store.deleteNotes(removed)])

    if (rows.length) {
      // Advance only from pulled rows. Advancing from our own pushes could skip
      // another device's change that landed between the last pull and our push.
      this.lastSync = Math.max(this.lastSync, ...rows.map((r) => r.updatedAt))
      await this.store.setMeta({ lastSync: this.lastSync })
    }
  }

  /** Everything changed after `since`, page by page. */
  private async listSince(since: number): Promise<EncryptedNote[]> {
    const rows: EncryptedNote[] = []
    let after: string | undefined
    for (;;) {
      const page = await this.api.listNotes(since, { limit: PULL_PAGE, after })
      rows.push(...page)
      if (page.length < PULL_PAGE) return rows
      const last = page[page.length - 1]
      since = last.updatedAt
      after = last.id
    }
  }

  /** The server's current copies of these notes; ones deleted meanwhile are left out. */
  private async fetchRows(ids: string[]): Promise<EncryptedNote[]> {
    if (ids.length > REPAIR_ONE_BY_ONE) {
      const wanted = new Set(ids)
      return (await this.listSince(0)).filter((r) => wanted.has(r.id))
    }
    const rows = await Promise.all(
      ids.map((id) =>
        this.api.getNote(id).catch((err) => {
          if (err instanceof ApiError && err.status === 404) return null
          throw err
        }),
      ),
    )
    return rows.filter((r): r is EncryptedNote => !!r)
  }

  // ------------------------------------------------------------ edits

  upsert = (note: Note, opts: { immediate?: boolean } = {}) => {
    const cur = this.snap.notes.get(note.id)
    // The engine owns version/createdAt; never take them from a stale editor copy.
    const next: Note = {
      ...note,
      version: cur?.version ?? note.version,
      createdAt: cur?.createdAt ?? note.createdAt,
      updatedAt: Date.now(),
    }
    // An imported note shows its original edit date until its content changes here. In a shared
    // notebook, changing the content makes you its last editor (the server says so on the next pull).
    if (cur && contentChanged(cur, next)) {
      delete next.importedUpdatedAt
      delete next.updatedBy
    }
    // Sorting by "Last edited" (src/lib/sortNotes.ts): the title, text or labels changed now. Anything
    // else (a pin, a move, an editor's older copy) never makes the time go back.
    if (cur && textEdited(cur, next)) next.editedAt = next.updatedAt
    else if (cur?.editedAt && !(next.editedAt && next.editedAt >= cur.editedAt)) next.editedAt = cur.editedAt
    // The first text edit since the last queued save: remember what it replaces.
    if (cur && isNote(cur) && !this.textBefore.has(note.id) && (cur.title !== next.title || cur.body !== next.body)) {
      this.textBefore.set(note.id, { title: cur.title, body: cur.body })
    }
    this.setNotes((m) => new Map(m).set(note.id, next))
    this.schedule(note.id, opts.immediate)
  }

  update = (id: string, patch: NotePatch, opts: { immediate?: boolean } = {}) => {
    const cur = this.snap.notes.get(id)
    if (cur) this.upsert({ ...cur, ...patch }, opts)
  }

  /** Queue edits waiting for the debounce right away (one note, or all). */
  flushDirty = (id?: string) => {
    const ids = id ? (this.dirty.has(id) ? [id] : []) : [...this.dirty]
    for (const x of ids) void this.enqueue(x)
  }

  /** Drop a draft that was never saved. */
  discard = (id: string) => {
    const cur = this.snap.notes.get(id)
    if (!cur || cur.version !== 0) return
    this.clearLocalWork(id)
    this.synced.delete(id)
    this.setNotes((m) => without(m, id))
    if (this.outbox.has(id) && this.inflightId !== id) void this.removeEntry(id)
    void this.store.deleteNotes([id])
    this.refreshPending()
  }

  /**
   * Delete forever (used from the trash). Works offline; the delete is queued. `blobs` are the
   * note's attachments: reported to onDeletedForever only once the server has deleted the note.
   */
  destroy = async (id: string, opts: { blobs?: string[] } = {}) => {
    const note = this.snap.notes.get(id)
    this.clearLocalWork(id)
    this.synced.delete(id)
    this.setNotes((m) => without(m, id))
    await this.store.deleteNotes([id])

    // Never reached the server and isn't being sent right now: nothing to delete remotely.
    if (note?.version === 0 && this.inflightId !== id) {
      await this.removeEntry(id)
      this.refreshPending()
      return
    }
    const entry: OutboxEntry = { id, kind: 'delete', seq: ++this.seq, ...(opts.blobs?.length && { blobs: opts.blobs }) }
    this.outbox.set(id, entry)
    this.refreshPending()
    await this.store.putOutbox(entry)
    void this.flush()
  }

  private schedule(id: string, immediate = false) {
    this.dirty.add(id)
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    if (immediate || this.stopped) void this.enqueue(id)
    else this.timers.set(id, setTimeout(() => void this.enqueue(id), DEBOUNCE_MS))
    this.refreshPending()
  }

  private clearLocalWork(id: string) {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    this.dirty.delete(id)
    this.textBefore.delete(id)
    this.tickets.set(id, (this.tickets.get(id) ?? 0) + 1)
  }

  private async enqueue(id: string) {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    const ticket = (this.tickets.get(id) ?? 0) + 1
    this.tickets.set(id, ticket)

    const snapshot = this.snap.notes.get(id)
    if (!snapshot) {
      this.dirty.delete(id)
      this.refreshPending()
      return
    }
    const { ciphertext, iv } = await this.cipher.encrypt(id, toPayload(snapshot))
    if (this.tickets.get(id) !== ticket) return // a newer enqueue (or a delete) superseded this one

    // Read the version only now, right before queuing: a push that finished
    // during encryption is then already reflected. The other ordering is
    // handled by rebasing in onPushed.
    const latest = this.snap.notes.get(id)
    if (!latest) return
    if (!this.timers.has(id)) this.dirty.delete(id)

    // Remember what this edit is based on, so a later conflict can be merged.
    const prev = this.outbox.get(id)
    const known = prev?.kind === 'put' ? prev.base : this.synced.get(id)
    const base = known && known.version === latest.version ? known : undefined
    // Keep the copy this save replaces when the text changed since the last queued save, or the
    // save it replaces in the outbox (queued together, offline) would have.
    const before = this.textBefore.get(id)
    // Typed more while this was being encrypted: what is queued now is what the next edit is compared with.
    if (latest.title !== snapshot.title || latest.body !== snapshot.body) this.textBefore.set(id, { title: snapshot.title, body: snapshot.body })
    else this.textBefore.delete(id)
    const keep =
      latest.version > 0 &&
      isNote(snapshot) &&
      ((!!before && (before.title !== snapshot.title || before.body !== snapshot.body)) || (prev?.kind === 'put' && prev.body.keep === true))
    // The server would refuse it: keep it here. The editor and the banner say so; no toast (SAVE-01).
    const tooLarge = ciphertext.length > MAX_NOTE_CIPHERTEXT

    // Too large and going to the trash: don't hold the trash back on the text (SAVE-01).
    if (tooLarge && snapshot.trashedAt) {
      const accepted = known ?? this.synced.get(id)
      if (latest.version === 0 && this.inflightId !== id) {
        // Never saved: nothing on the server to trash. Drop what was queued; the note stays in this
        // device's trash until it's deleted or restored (restoring it holds it back again).
        if (prev) await this.removeEntry(id, prev)
        this.refreshPending()
        return
      }
      if (accepted) {
        // Saved before: trash the copy the server last accepted, with the trash's flags. The longer
        // text stays on this device (in the open note) until it's reloaded from the server.
        const entry: OutboxEntry = {
          id,
          kind: 'put',
          seq: ++this.seq,
          base,
          body: {
            ciphertext: accepted.ciphertext,
            iv: accepted.iv,
            pinned: snapshot.pinned,
            archived: snapshot.archived,
            trashedAt: snapshot.trashedAt,
            position: snapshot.position,
            baseVersion: latest.version,
          },
        }
        this.outbox.set(id, entry)
        this.refreshPending()
        await this.store.putOutbox(entry)
        void this.flush()
        return
      }
    }

    const entry: OutboxEntry = {
      id,
      kind: 'put',
      seq: ++this.seq,
      base,
      body: {
        ciphertext,
        iv,
        pinned: snapshot.pinned,
        archived: snapshot.archived,
        trashedAt: snapshot.trashedAt,
        position: snapshot.position,
        baseVersion: latest.version,
        ...(keep && { keep: true }),
      },
      ...(tooLarge && { failed: { reason: 'too_large' } }),
    }
    this.outbox.set(id, entry)
    this.refreshPending()
    await Promise.all([
      this.store.putOutbox(entry),
      this.store.putNotes([localRow({ ...snapshot, version: latest.version }, ciphertext, iv)]),
    ])
    void this.flush()
  }

  // ------------------------------------------------------------ push

  /**
   * Push the outbox. If a push is already running, one more run is scheduled
   * right after it, so callers always get a pass that saw their change.
   */
  flush = (): Promise<void> => {
    if (!this.flushing) return this.startFlush()
    this.rerun ??= this.flushing.then(() => {
      this.rerun = null
      return this.flush()
    })
    return this.rerun
  }

  private startFlush() {
    // Clear the flag from a separate continuation: with an empty outbox the run
    // finishes synchronously, before `this.flushing` would even be assigned.
    const run = this.runFlush()
    this.flushing = run
    void run.finally(() => {
      if (this.flushing === run) this.flushing = null
    })
    return run
  }

  private async runFlush() {
    if (this.sendable().length) this.setStatus({ syncing: true })
    try {
      for (let round = 0; round < MAX_FLUSH_ROUNDS; round++) {
        const entries = this.sendable().sort((a, b) => a.seq - b.seq)
        if (!entries.length) break
        let keepGoing = true
        for (const e of entries) {
          if (this.outbox.get(e.id) !== e) continue // replaced meanwhile; the next round sends the new one
          keepGoing = await this.send(e)
          if (!keepGoing) break
        }
        if (!keepGoing) break
      }
    } finally {
      this.setStatus({ syncing: false })
      this.refreshPending()
    }
  }

  /** Returns false when sending should stop for now (offline, signed out, server down). */
  private async send(e: OutboxEntry): Promise<boolean> {
    this.inflightId = e.id
    try {
      if (e.kind === 'put') {
        const saved = await this.api.putNote(e.id, e.body)
        await this.onPushed(e, saved)
      } else {
        let deleted = true
        try {
          await this.api.deleteNote(e.id)
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 404)) throw err
          // 404: already gone, or no longer in the trash (restored on another device). Look.
          deleted = !(await this.bringBack(e.id))
        }
        await this.removeEntry(e.id, e)
        if (deleted && e.blobs?.length) this.hooks.onDeletedForever(e.blobs)
      }
      this.markSynced()
      return true
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409 && e.kind === 'put') {
          await this.resolveConflict(e, (err.body as { current?: EncryptedNote } | null)?.current)
          this.markSynced()
          return true
        }
        if (err.status === 404 && e.kind === 'put') {
          await this.recreate(e) // deleted forever elsewhere: the local edit wins and the note comes back
          return true
        }
        if (err.status === 401) {
          this.setStatus({ authExpired: true })
          return false
        }
        if (err.status >= 500 || err.status === 429) {
          this.setStatus({ online: true })
          return false
        }
        // Refused (400, 403, 413…): retrying won't help, but dropping the change would lose it.
        await this.markFailed(e, { reason: 'refused', status: err.status })
        this.hooks.onRejected()
        return true
      }
      // fetch reports network failures as TypeError; anything else is a bug worth seeing.
      if (!(err instanceof TypeError)) console.error('Sync failed', err)
      this.setStatus({ online: false })
      return false
    } finally {
      this.inflightId = null
    }
  }

  private async onPushed(sent: Extract<OutboxEntry, { kind: 'put' }>, saved: EncryptedNote) {
    const cur = this.outbox.get(sent.id)
    this.synced.set(sent.id, saved)
    if (cur === sent) {
      this.outbox.delete(sent.id)
      await Promise.all([this.store.deleteOutbox(sent.id), this.store.putNotes([saved])])
    } else if (cur?.kind === 'put' && cur.body.baseVersion === sent.body.baseVersion) {
      // A newer edit was queued while this one was in flight, built on the same
      // version. We created the new server version ourselves, so rebase onto it.
      const rebased: OutboxEntry = { ...cur, base: saved, body: { ...cur.body, baseVersion: saved.version } }
      this.outbox.set(sent.id, rebased)
      await this.store.putOutbox(rebased)
    }
    this.setNotes((m) => {
      const n = m.get(sent.id)
      if (!n) return m
      return new Map(m).set(sent.id, { ...n, version: saved.version, createdAt: saved.createdAt })
    })
  }

  private async recreate(sent: Extract<OutboxEntry, { kind: 'put' }>) {
    const cur = this.outbox.get(sent.id)
    if (cur?.kind !== 'put') return
    this.synced.delete(sent.id)
    const { keep: _keep, ...body } = cur.body // a create keeps nothing
    const reborn: OutboxEntry = { ...cur, base: undefined, body: { ...body, baseVersion: 0 } }
    this.outbox.set(sent.id, reborn)
    await this.store.putOutbox(reborn)
    this.setNotes((m) => {
      const n = m.get(sent.id)
      return n ? new Map(m).set(sent.id, { ...n, version: 0 }) : m
    })
  }

  /**
   * A delete forever the server refused because the note still exists (restored elsewhere):
   * show the server's copy again. Returns false when the note really is gone.
   */
  private async bringBack(id: string): Promise<boolean> {
    let row: EncryptedNote
    try {
      row = await this.api.getNote(id)
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return false
      throw err
    }
    const note = await this.decryptRow(row)
    if (!note) return true // there, but unreadable here: never free its attachments
    this.synced.set(id, row)
    this.setNotes((m) => new Map(m).set(id, note))
    await this.store.putNotes([row])
    return true
  }

  private async resolveConflict(sent: Extract<OutboxEntry, { kind: 'put' }>, current?: EncryptedNote) {
    // Deleted forever while this edit was on its way: the delete stands and is sent next.
    if (this.outbox.get(sent.id)?.kind === 'delete') {
      if (current) this.synced.set(sent.id, current)
      return
    }
    const local = this.snap.notes.get(sent.id)
    const server = current ? await this.decryptRow(current) : null
    if (!server) {
      // Can't read the server copy (shouldn't happen): keep ours, rebased on whatever exists.
      await this.removeEntry(sent.id)
      return
    }

    // The merge or conflict copy below captures the newest local content, so all pending work for this id goes.
    this.clearLocalWork(sent.id)
    await this.removeEntry(sent.id)
    this.synced.set(sent.id, current!)
    await this.store.putNotes([current!])

    // Both devices changed the note: try a three-way merge from the version both started at.
    const base = sent.base ? await this.decryptRow(sent.base) : null
    const merged = local && base ? mergeNotes(mergeSide(base), mergeSide(local), mergeSide(server)) : null
    if (local && merged) {
      const note: Note = { ...server, ...merged }
      this.setNotes((m) => new Map(m).set(note.id, note))
      if (!sameContent(note, server)) {
        // The resend replaces the other device's copy: keep it when the text differs.
        if (note.title !== server.title || note.body !== server.body) this.textBefore.set(note.id, { title: server.title, body: server.body })
        this.schedule(note.id, true)
        this.hooks.onMerged()
      }
      return
    }

    // Couldn't merge (same lines changed differently): the server copy stays, ours becomes a copy.
    this.setNotes((m) => new Map(m).set(server.id, server))
    if (!local || sameContent(local, server)) return
    const copy: Note = {
      ...emptyNote(),
      ...toPayload(local),
      pinned: local.pinned,
      archived: local.archived,
      trashedAt: local.trashedAt,
      position: local.position,
      title: this.hooks.conflictTitle(local.title),
    }
    this.setNotes((m) => new Map(m).set(copy.id, copy))
    this.schedule(copy.id, true)
    this.hooks.onConflict()
  }

  /** Mark a queued change as refused, unless a newer one replaced it meanwhile (that one is sent next). */
  private async markFailed(e: OutboxEntry, failed: Refusal) {
    if (this.outbox.get(e.id) !== e) return
    const next: OutboxEntry = { ...e, failed }
    this.outbox.set(e.id, next)
    await this.store.putOutbox(next)
    this.refreshPending()
  }

  /** Send every refused change again. A note's current content is encrypted afresh first. */
  retryRejected = async () => {
    for (const e of [...this.outbox.values()]) {
      if (!e.failed) continue
      if (e.kind === 'put' && this.snap.notes.has(e.id)) {
        await this.enqueue(e.id) // still too large stays held back
        continue
      }
      const { failed: _failed, ...rest } = e
      this.outbox.set(e.id, rest)
      await this.store.putOutbox(rest)
    }
    this.refreshPending()
    await this.flush()
  }

  /** Give up a refused change: the note goes back to the server's copy, or away if the server has none. */
  discardRejected = async (id: string) => {
    const e = this.outbox.get(id)
    if (!e?.failed) return
    this.clearLocalWork(id)
    await this.removeEntry(id, e)
    let row: EncryptedNote | undefined
    try {
      row = await this.api.getNote(id)
    } catch (err) {
      // Gone from the server (or never saved): nothing to go back to. Offline: the copy the edit started from.
      if (!(err instanceof ApiError && err.status === 404)) row = e.kind === 'put' ? e.base : undefined
    }
    const note = row ? await this.decryptRow(row) : null
    if (row && note) {
      this.synced.set(id, row)
      this.setNotes((m) => new Map(m).set(id, note))
      await this.store.putNotes([row])
    } else {
      this.synced.delete(id)
      this.setNotes((m) => without(m, id))
      await this.store.deleteNotes([id])
    }
    this.refreshPending()
  }

  /** Remove the outbox entry for `id` (only if it is still `expected`, when given). */
  private async removeEntry(id: string, expected?: OutboxEntry) {
    const cur = this.outbox.get(id)
    if (!cur || (expected && cur !== expected)) return
    this.outbox.delete(id)
    await this.store.deleteOutbox(id)
  }

  // ------------------------------------------------------------ import

  /**
   * Import many notes: skip duplicates, encrypt locally, show them right away,
   * upload in batches. Batches that can't be sent are queued for later.
   */
  importMany = async (
    parsed: ParsedNote[],
    onProgress?: (done: number, total: number) => void,
    attach?: (fresh: ParsedNote[]) => Promise<ParsedNote[]>,
  ): Promise<ImportResult> => {
    // Categories (from a restored backup) are matched by name or created; notes are pointed at them.
    const cats = buildCategories(this.snap.notes.values())
    const { create, ids } = planCategoryImport(parsed, cats)
    for (const c of create) this.upsert(c, { immediate: true })
    const incoming = parsed
      .filter((p) => !isCategory(p))
      .map((p) => {
        if (!p.category) return p
        const category = ids.get(p.category) ?? (cats.byId.has(p.category) ? p.category : undefined)
        return { ...p, category }
      })
    // Notes are duplicates by their text, bookmarks by their link, templates by their text among templates.
    const here = [...this.snap.notes.values()].filter((n) => !n.trashedAt)
    let fresh = [
      ...freshNotes(incoming.filter((p) => !isBookmark(p) && !isTemplate(p)), here.filter(isNote)),
      ...freshNotes(incoming.filter(isTemplate), here.filter(isTemplate)),
      ...freshBookmarks(incoming.filter(isBookmark), here),
    ]
    const result: ImportResult = { created: 0, queued: 0, duplicates: incoming.length - fresh.length, failed: 0 }
    // Every fresh note's id now, so links between notes imported together can point at it; one that
    // turned out to be a duplicate is linked to the note already here (or imported now) with that text.
    const noteIds = new Map<string, string>(fresh.map((p) => [p.sourcePath, crypto.randomUUID()]))
    const byKey = new Map<string, string>()
    for (const n of here) if (isNote(n)) byKey.set(dedupeKey(n), n.id)
    // Links point at notes: a template with the same text is never taken for one.
    for (const p of fresh) if (!isBookmark(p) && !isTemplate(p) && !byKey.has(dedupeKey(p))) byKey.set(dedupeKey(p), noteIds.get(p.sourcePath)!)
    for (const p of incoming) {
      if (noteIds.has(p.sourcePath) || isBookmark(p) || isTemplate(p)) continue
      const id = byKey.get(dedupeKey(p))
      if (id) noteIds.set(p.sourcePath, id)
    }
    if (attach && fresh.length) fresh = await attach(fresh)
    if (!fresh.length) return result
    if (this.hooks.noteHref) fresh = linkImported(fresh, noteIds, this.hooks.noteHref)

    const prepared = await Promise.all(
      fresh.map(async (p) => {
        const note: Note = {
          ...emptyNote(),
          id: noteIds.get(p.sourcePath) ?? crypto.randomUUID(),
          title: p.title,
          body: p.body,
          color: p.color,
          labels: p.labels,
          reminder: p.reminder,
          pinned: p.pinned && !p.archived,
          archived: p.archived,
          position: p.modifiedAt,
          importedCreatedAt: p.createdAt ?? p.modifiedAt,
          importedUpdatedAt: p.modifiedAt,
          ...(p.category && { category: p.category }),
          ...(p.bookmark && { bookmark: p.bookmark }),
          // A kind from a newer version (in a backup) stays, so the item stays hidden rather than turning into a note.
          ...(p.kind && { kind: p.kind }),
          ...(p.extra && { extra: p.extra }),
        }
        const { ciphertext, iv } = await this.cipher.encrypt(note.id, toPayload(note))
        return { note, row: localRow(note, ciphertext, iv) }
      }),
    )

    // Visible and cached immediately, before any upload.
    this.setNotes((m) => {
      const next = new Map(m)
      for (const { note } of prepared) next.set(note.id, note)
      return next
    })
    await this.store.putNotes(prepared.map((p) => p.row))

    const chunks = chunk(prepared, (p) => p.row.ciphertext.length + 200)
    let reachable = true
    onProgress?.(0, prepared.length)
    for (const part of chunks) {
      if (reachable) {
        try {
          const res = await this.api.createNotes(part.map(({ row }) => toBatchItem(row)))
          const created = new Map(res.created.map((c) => [c.id, c]))
          this.setNotes((m) => {
            const next = new Map(m)
            for (const c of res.created) {
              const n = next.get(c.id)
              if (n) next.set(c.id, { ...n, version: c.version, createdAt: c.createdAt })
            }
            return next
          })
          const confirmed = part.filter(({ row }) => created.has(row.id)).map(({ row }) => ({ ...row, ...created.get(row.id)! }))
          for (const row of confirmed) this.synced.set(row.id, row)
          await this.store.putNotes(confirmed)
          result.created += res.created.length
          result.failed += res.skipped.length
          this.markSynced()
          onProgress?.(result.created + result.queued + result.failed, prepared.length)
          continue
        } catch (err) {
          const transient = !(err instanceof ApiError) || err.status === 401 || err.status >= 500 || err.status === 429
          if (!transient) {
            result.failed += part.length
            this.setNotes((m) => {
              const next = new Map(m)
              for (const { note } of part) next.delete(note.id)
              return next
            })
            await this.store.deleteNotes(part.map(({ note }) => note.id))
            continue
          }
          this.handleError(err)
          reachable = false
        }
      }
      // Offline / signed out / server down: queue each note for a later push.
      for (const { row } of part) {
        const entry: OutboxEntry = { id: row.id, kind: 'put', seq: ++this.seq, body: { ...toBatchItem(row), baseVersion: 0 } }
        this.outbox.set(row.id, entry)
        await this.store.putOutbox(entry)
      }
      result.queued += part.length
      onProgress?.(result.created + result.queued + result.failed, prepared.length)
    }
    this.refreshPending()
    return result
  }

  // ------------------------------------------------------------ helpers

  private async decryptRow(row: EncryptedNote): Promise<Note | null> {
    try {
      const payload = await this.cipher.decrypt(row.id, row.ciphertext, row.iv)
      const { ciphertext: _c, iv: _i, ...meta } = row
      return { ...meta, ...payload }
    } catch {
      console.warn('Could not decrypt note', row.id)
      return null
    }
  }
}

function without<K, V>(m: Map<K, V>, key: K) {
  if (!m.has(key)) return m
  const next = new Map(m)
  next.delete(key)
  return next
}

function toBatchItem(row: EncryptedNote): BatchNoteItem {
  return {
    id: row.id,
    ciphertext: row.ciphertext,
    iv: row.iv,
    pinned: row.pinned,
    archived: row.archived,
    trashedAt: row.trashedAt,
    position: row.position,
  }
}

/** Split into batches by count and approximate request size. */
function chunk<T>(items: T[], size: (item: T) => number): T[][] {
  const out: T[][] = []
  let cur: T[] = []
  let bytes = 0
  for (const item of items) {
    const b = size(item)
    if (cur.length && (cur.length >= BATCH_MAX_NOTES || bytes + b > BATCH_MAX_BYTES * 0.9)) {
      out.push(cur)
      cur = []
      bytes = 0
    }
    cur.push(item)
    bytes += b
  }
  if (cur.length) out.push(cur)
  return out
}
