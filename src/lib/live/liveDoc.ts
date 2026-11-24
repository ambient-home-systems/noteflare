/**
 * A note's live document, in the app: a Yjs document with the note's title and body, kept in step
 * with the other apps that have the note open (other people in a shared notebook, or your other
 * devices).
 *
 * - The note's room (worker/roomObject.ts) says who has it open. Live editing happens only in a
 *   *session*: while two or more apps have the note open. Alone, nothing here does anything and
 *   the editor works as it always has.
 * - Each session starts with an empty document on the server. Its writer (the first editor to open
 *   the note, as the room says) seeds it with the text it has then. The seed is built in a separate
 *   document and applied only once the server took it, so two apps can never both seed.
 * - Your edits go out in small batches, encrypted, and are sent again after a reconnect until the
 *   server confirms them (applying an update twice changes nothing, so a lost confirmation is fine).
 * - Now and then the writer stores a snapshot of the whole document, which replaces the entries it
 *   stands for, so an app joining a long session loads less.
 * - When one app is left, the session ends and its document goes; that app carries on with the text.
 *
 * Everything that leaves this file is sealed (liveCrypto.ts).
 */
import * as Y from 'yjs'
import { openLive, sealLive } from './liveCrypto'
import { applyTextChange, type TextDelta } from './text'

export interface LiveEntry {
  seq: number
  kind: 'seed' | 'update' | 'snapshot'
  keyVersion: number
  iv: string
  ciphertext: string
  by: string
}

/** The keys: the current one to write with, and any version to read with. */
export interface LiveKeys {
  version: number
  key: CryptoKey
  byVersion: (version: number) => CryptoKey | undefined
}

export interface Peer {
  conn: string
  user: string
  role: string
}

/** What the room sends about this note. */
export type RoomMessage =
  | { t: 'peers'; item: string; peers: Peer[]; writer: string | null; session?: string | null; me: string }
  | { t: 'entry'; item: string; entry: LiveEntry }
  | { t: 'ack'; item: string; ref: string; seq: number }
  | { t: 'seeded'; item: string; ref: string }
  | { t: 'error'; item: string; ref?: string; error: string }
  | { t: 'aware'; item: string; conn: string; user: string; iv: string; ct: string }

export interface LiveIO {
  /** Which note, for the encryption's additional data (liveNoteRef). */
  note: string
  item: string
  keys(): LiveKeys | null
  /** The text a session starts from here: the editor's, as it is now. */
  text(): { title: string; body: string }
  /** The note's entries after `after`, in order. */
  fetchEntries(after: number): Promise<LiveEntry[]>
  /** Send to the room; false when it isn't connected (the document sends again after reconnecting). */
  send(msg: object): boolean
}

export type Field = 'title' | 'body'
/** In a session: loading it, live, cut off for now (edits wait), or it couldn't load. */
export type LiveStatus = 'loading' | 'live' | 'offline' | 'failed'
export interface CursorAt {
  field: Field
  anchor: number
  head: number
}

/** How a session ended here: its text, whether this app saved it back, and edits the server never got. */
export interface SessionEnd {
  title: string
  body: string
  writer: boolean
  unsent: boolean
}

export interface LiveEvents {
  /** Someone else's edit changed the text: the new text, and how (to keep a cursor in place). */
  onRemote?(field: Field, text: string, delta: TextDelta): void
  /** null: no session (the note is open here only). */
  onStatus?(status: LiveStatus | null): void
  /** Who has the note open, and whether this app is its writer. */
  onPeers?(peers: Peer[], writer: boolean, me: string): void
  /** A session began here, from this text. */
  onSessionStart?(initial: { title: string; body: string }): void
  /** The session ended with this app still here (the others left). Only for a session that had loaded. */
  onSessionEnd?(end: SessionEnd): void
  /** Someone moved their cursor, or (null) it went away. */
  onCursor?(conn: string): void
  /** An edit from `user` arrived just now. */
  onActivity?(user: string): void
}

const LOCAL = Symbol('local')
const REMOTE = Symbol('remote')
/** Edits are sent this long after the last keystroke, together. */
const FLUSH_MS = 120
/** The writer stores a snapshot after this many entries. */
const COMPACT_AFTER = 200
const CURSOR_MS = 120

const newRef = () => crypto.randomUUID().slice(0, 13)

interface RemoteCursor {
  user: string
  field: Field
  anchor: Y.RelativePosition
  head: Y.RelativePosition
}

/** One session's document and what this app knows of it. */
class Session {
  readonly doc = new Y.Doc()
  readonly title = this.doc.getText('title')
  readonly body = this.doc.getText('body')
  /** The document has the note's text from the server (a seed or a snapshot): edits can go in. */
  seeded = false
  /** How many entries since the last snapshot, for the writer to store a new one. */
  sinceSnapshot = 0
  fetchedTo = 0
  applied = new Set<number>()
  logEmpty = false
  pending: Uint8Array[] = []
  unacked = new Map<string, Uint8Array>()
  seedRef: string | null = null
  seedBytes: Uint8Array | null = null
  cursors = new Map<string, RemoteCursor>()
  constructor(
    readonly id: string,
    readonly initial: { title: string; body: string },
  ) {}
  get unsent() {
    return this.pending.length > 0 || this.unacked.size > 0
  }
}

export class LiveDoc {
  status: LiveStatus | null = null
  /** This app saves the note's text back (the room picks one per note). */
  writer = false
  me: string | null = null
  peers: Peer[] = []
  private s: Session | null = null
  private flushTimer: ReturnType<typeof setTimeout> | undefined
  private queue: Promise<void> = Promise.resolve()
  private connected = false
  /** The room reconnected: the next word on who's here says whether we're back in the same session. */
  private rejoined = false
  private closed = false
  private cursorTimer: ReturnType<typeof setTimeout> | undefined
  private lastCursor: CursorAt | null = null

  constructor(
    private readonly io: LiveIO,
    private readonly on: LiveEvents = {},
  ) {}

  /** The session going on now, if any. */
  get session() {
    return this.s?.id ?? null
  }

  /** The session's document has the note's text: edits go into it. */
  get seeded() {
    return !!this.s?.seeded
  }

  /** Whether edits made here haven't reached the server yet. */
  get unsent() {
    return !!this.s?.unsent
  }

  // ------------------------------------------------------------ the room

  /** The room is (re)connected: open the note there. */
  roomOpen() {
    if (this.closed) return
    this.connected = true
    this.rejoined = true
    this.io.send({ t: 'join', item: this.io.item })
  }

  roomClosed() {
    this.connected = false
    const s = this.s
    if (!s) return
    // A seed the server never confirmed: try again (maybe someone else's) when back.
    s.seedRef = null
    s.seedBytes = null
    this.setStatus(s.seeded ? 'offline' : 'loading')
  }

  handle(msg: RoomMessage) {
    if (this.closed || msg.item !== this.io.item) return
    const s = this.s
    switch (msg.t) {
      case 'peers': {
        const wasWriter = this.writer
        this.me = msg.me
        this.peers = msg.peers
        this.writer = msg.writer === msg.me
        const rejoined = this.rejoined
        this.rejoined = false
        const session = msg.session ?? null
        if (session !== (s?.id ?? null)) {
          if (s) this.end(s, wasWriter)
          if (session) this.start(session)
        } else if (s && rejoined) {
          // Back in the same session after a reconnect: catch up, and send again what the server never confirmed.
          this.serial(() => this.catchUp())
          for (const [ref, bytes] of s.unacked) void this.sendUpdate(s, ref, bytes)
        }
        const now = this.s
        if (now) for (const conn of [...now.cursors.keys()]) if (!msg.peers.some((p) => p.conn === conn)) (now.cursors.delete(conn), this.on.onCursor?.(conn))
        this.on.onPeers?.(msg.peers, this.writer, msg.me)
        if (now && this.writer && now.logEmpty && !now.seeded) void this.seed(now)
        return
      }
      case 'entry':
        if (s) this.serial(() => this.apply(s, msg.entry, true))
        return
      case 'ack':
        if (!s) return
        if (msg.ref === s.seedRef && s.seedBytes) {
          // Ours is the seed: it's in now.
          const bytes = s.seedBytes
          s.seedRef = null
          s.seedBytes = null
          Y.applyUpdate(s.doc, bytes, REMOTE)
          s.applied.add(msg.seq)
          s.seeded = true
          s.logEmpty = false
          this.setStatus(this.connected ? 'live' : 'offline')
          return
        }
        if (s.unacked.delete(msg.ref)) {
          s.applied.add(msg.seq)
          s.sinceSnapshot++
          this.maybeCompact(s)
        }
        return
      case 'seeded':
        // Someone else seeded it first: start from theirs.
        if (s && msg.ref === s.seedRef) {
          s.seedRef = null
          s.seedBytes = null
          this.serial(() => this.catchUp())
        }
        return
      case 'error':
        if (!s) return
        // An edit the server won't take (read only, or for a session that's over): it can't be sent, so stop trying.
        if (msg.ref && (msg.error === 'read_only' || msg.error === 'stale_session')) s.unacked.delete(msg.ref)
        if (msg.error === 'not_found') this.setStatus('failed')
        return
      case 'aware':
        if (s) void this.cursorFrom(s, msg.conn, msg.user, msg.iv, msg.ct)
        return
    }
  }

  // ------------------------------------------------------------ the document

  /** Put your edit of a field into the document. False when there's no loaded session. */
  edit(field: Field, value: string): boolean {
    const s = this.s
    if (!s?.seeded || this.closed) return false
    s.doc.transact(() => applyTextChange(s[field], value), LOCAL)
    return true
  }

  text(field: Field) {
    return this.s?.[field].toString() ?? ''
  }

  /** Send what's waiting now (the page is going away). */
  flushNow() {
    const s = this.s
    if (!s) return
    clearTimeout(this.flushTimer)
    void this.flush(s)
  }

  /** Send what's waiting now and leave the room. How the session ended here, if this app was in one. */
  async close(): Promise<SessionEnd | null> {
    clearTimeout(this.cursorTimer)
    clearTimeout(this.flushTimer)
    const s = this.s
    let end: SessionEnd | null = null
    if (s) {
      await this.flush(s)
      await this.queue.catch(() => {})
      // The others go on without us: they load less if they ever reconnect.
      if (this.writer && this.connected && s.sinceSnapshot > 20 && !s.unsent && this.peers.length > 2) await this.compact(s).catch(() => {})
      if (s.seeded) end = { title: s.title.toString(), body: s.body.toString(), writer: this.writer, unsent: s.unsent }
    }
    this.closed = true
    this.io.send({ t: 'leave', item: this.io.item })
    this.s = null
    s?.doc.destroy()
    return end
  }

  // ------------------------------------------------------------ cursors

  /** Where your cursor is, for the others (sent a little later, the latest only). */
  setCursor(at: CursorAt | null) {
    this.lastCursor = at
    if (this.cursorTimer) return
    this.cursorTimer = setTimeout(() => {
      this.cursorTimer = undefined
      void this.sendCursor(this.lastCursor)
    }, CURSOR_MS)
  }

  /** The others' cursors (and selections), as indexes in the text now. */
  remoteCursors(): { conn: string; user: string; at: CursorAt }[] {
    const s = this.s
    const out: { conn: string; user: string; at: CursorAt }[] = []
    if (!s) return out
    for (const [conn, c] of s.cursors) {
      const anchor = Y.createAbsolutePositionFromRelativePosition(c.anchor, s.doc)
      const head = Y.createAbsolutePositionFromRelativePosition(c.head, s.doc)
      if (anchor && head) out.push({ conn, user: c.user, at: { field: c.field, anchor: anchor.index, head: head.index } })
    }
    return out
  }

  private async sendCursor(at: CursorAt | null) {
    const keys = this.io.keys()
    const s = this.s
    if (!keys || !s?.seeded || !this.connected || this.closed) return
    const payload = at
      ? {
          field: at.field,
          anchor: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(s[at.field], at.anchor)),
          head: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(s[at.field], at.head)),
        }
      : null
    const sealed = await sealLive(keys.key, this.io.note, s.id, 'aware', new TextEncoder().encode(JSON.stringify(payload)))
    if (this.s === s) this.io.send({ t: 'aware', item: this.io.item, iv: sealed.iv, ct: sealed.ciphertext })
  }

  private async cursorFrom(s: Session, conn: string, user: string, iv: string, ct: string) {
    const keys = this.io.keys()
    if (!keys) return
    try {
      const json = JSON.parse(new TextDecoder().decode(await openLive(keys.key, this.io.note, s.id, 'aware', iv, ct)))
      if (this.s !== s) return
      if (!json) s.cursors.delete(conn)
      else if (json.field === 'title' || json.field === 'body')
        s.cursors.set(conn, { user, field: json.field, anchor: Y.createRelativePositionFromJSON(json.anchor), head: Y.createRelativePositionFromJSON(json.head) })
      this.on.onCursor?.(conn)
    } catch {
      /* not one we can read */
    }
  }

  // ------------------------------------------------------------ sessions

  private start(id: string) {
    const s = new Session(id, this.io.text())
    this.s = s
    s.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== LOCAL || this.s !== s) return
      s.pending.push(update)
      clearTimeout(this.flushTimer)
      this.flushTimer = setTimeout(() => void this.flush(s), FLUSH_MS)
    })
    for (const field of ['title', 'body'] as const) {
      s[field].observe((e, tr) => {
        if (tr.origin !== LOCAL && this.s === s) this.on.onRemote?.(field, s[field].toString(), e.delta as TextDelta)
      })
    }
    this.on.onSessionStart?.(s.initial)
    this.setStatus('loading')
    this.serial(() => this.catchUp())
  }

  private end(s: Session, wasWriter: boolean) {
    clearTimeout(this.flushTimer)
    this.s = null
    const end: SessionEnd = { title: s.title.toString(), body: s.body.toString(), writer: wasWriter, unsent: s.unsent }
    const loaded = s.seeded
    s.doc.destroy()
    this.setStatus(null)
    if (loaded) this.on.onSessionEnd?.(end)
  }

  // ------------------------------------------------------------ internals

  /** Run steps that touch the document one after another. */
  private serial(step: () => Promise<void>) {
    this.queue = this.queue.then(step, step).catch(() => {
      if (this.s && !this.s.seeded) this.setStatus('failed')
    })
  }

  private async catchUp() {
    const s = this.s
    if (!s || this.closed) return
    const entries = await this.io.fetchEntries(s.fetchedTo)
    if (this.s !== s) return
    for (const e of entries) await this.apply(s, e, false)
    if (entries.length) s.fetchedTo = Math.max(s.fetchedTo, entries[entries.length - 1].seq)
    s.logEmpty = !s.seeded && s.fetchedTo === 0 && entries.length === 0
    if (s.logEmpty && this.writer) await this.seed(s)
    if (s.seeded) this.setStatus(this.connected ? 'live' : 'offline')
  }

  private async apply(s: Session, entry: LiveEntry, live: boolean) {
    if (s.applied.has(entry.seq) || this.s !== s) return
    const key = this.io.keys()?.byVersion(entry.keyVersion)
    if (!key) return
    const bytes = await openLive(key, this.io.note, s.id, 'doc', entry.iv, entry.ciphertext)
    if (this.s !== s || s.applied.has(entry.seq)) return
    Y.applyUpdate(s.doc, bytes, REMOTE)
    s.applied.add(entry.seq)
    if (entry.kind !== 'update') s.seeded = true
    s.logEmpty = false
    s.sinceSnapshot = entry.kind === 'snapshot' ? 0 : s.sinceSnapshot + 1
    if (live) {
      this.on.onActivity?.(entry.by)
      if (s.seeded) this.setStatus(this.connected ? 'live' : 'offline')
      this.maybeCompact(s)
    }
  }

  private async seed(s: Session) {
    if (s.seeded || s.seedRef || this.closed || !this.connected || this.s !== s) return
    const keys = this.io.keys()
    if (!keys) return
    // Built apart from the document, applied once the server took it: see the file's comment.
    const draft = new Y.Doc()
    draft.getText('title').insert(0, s.initial.title)
    draft.getText('body').insert(0, s.initial.body)
    const bytes = Y.encodeStateAsUpdate(draft)
    draft.destroy()
    const ref = newRef()
    s.seedRef = ref
    s.seedBytes = bytes
    const sealed = await sealLive(keys.key, this.io.note, s.id, 'doc', bytes)
    if (s.seedRef !== ref || this.s !== s) return
    this.io.send({ t: 'seed', item: this.io.item, s: s.id, kv: keys.version, iv: sealed.iv, ct: sealed.ciphertext, ref })
  }

  private async flush(s: Session) {
    if (!s.pending.length || this.s !== s) return
    const bytes = Y.mergeUpdates(s.pending)
    s.pending = []
    const ref = newRef()
    s.unacked.set(ref, bytes)
    await this.sendUpdate(s, ref, bytes)
  }

  private async sendUpdate(s: Session, ref: string, bytes: Uint8Array) {
    const keys = this.io.keys()
    if (!keys || !this.connected) return
    const sealed = await sealLive(keys.key, this.io.note, s.id, 'doc', bytes)
    if (this.s === s) this.io.send({ t: 'up', item: this.io.item, s: s.id, kv: keys.version, iv: sealed.iv, ct: sealed.ciphertext, ref })
  }

  private maybeCompact(s: Session) {
    if (this.writer && s.sinceSnapshot >= COMPACT_AFTER && !s.unsent) this.serial(() => this.compact(s))
  }

  /** Store the whole document as one snapshot, for every entry up to the newest this app has. */
  private async compact(s: Session) {
    const keys = this.io.keys()
    if (!keys || this.s !== s || !this.connected) return
    // Everything up to the newest entry first, so the snapshot stands for all it replaces.
    await this.catchUp()
    const upTo = Math.max(0, ...s.applied)
    if (!upTo || this.s !== s) return
    const sealed = await sealLive(keys.key, this.io.note, s.id, 'doc', Y.encodeStateAsUpdate(s.doc))
    if (this.s !== s) return
    this.io.send({ t: 'snap', item: this.io.item, s: s.id, upTo, kv: keys.version, iv: sealed.iv, ct: sealed.ciphertext })
    s.sinceSnapshot = 0
  }

  private setStatus(status: LiveStatus | null) {
    if (this.status === status || (this.closed && status !== null)) return
    this.status = status
    this.on.onStatus?.(status)
  }
}
