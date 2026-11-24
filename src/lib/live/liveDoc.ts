/**
 * One shared note's live document, in the app: a Yjs document with the note's title and body,
 * kept in step with everyone else who has the note open.
 *
 * - On the server the document is a list of encrypted entries (worker/spaceLive.ts). Opening the
 *   note fetches them; while it's open, the notebook's room (worker/roomObject.ts) relays new ones.
 * - The first time a note is opened live, its writer (the first editor to open it, as the room
 *   says) seeds the document with the note's text. The seed is built in a separate document and
 *   applied only once the server took it, so two apps can never both seed the same note.
 * - Your edits go out in small batches, encrypted, and are sent again after a reconnect until the
 *   server confirms them (applying an update twice changes nothing, so a lost confirmation is fine).
 * - Now and then the writer stores a snapshot of the whole document, which replaces the entries
 *   it stands for.
 *
 * Everything that leaves this file is sealed with the notebook's key (liveCrypto.ts).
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

/** The notebook's keys: the current one to write with, and any version to read with. */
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
  | { t: 'peers'; item: string; peers: Peer[]; writer: string | null; me: string }
  | { t: 'entry'; item: string; entry: LiveEntry }
  | { t: 'ack'; item: string; ref: string; seq: number }
  | { t: 'seeded'; item: string; ref: string }
  | { t: 'error'; item: string; ref?: string; error: string }
  | { t: 'aware'; item: string; conn: string; user: string; iv: string; ct: string }

export interface LiveIO {
  space: string
  item: string
  keys(): LiveKeys | null
  /** The note's entries after `after`, in order. */
  fetchEntries(after: number): Promise<LiveEntry[]>
  postSnapshot(upTo: number, sealed: { keyVersion: number; iv: string; ciphertext: string }): Promise<void>
  /** Send to the room; false when it isn't connected (the document sends again after reconnecting). */
  send(msg: object): boolean
}

export type Field = 'title' | 'body'
export type LiveStatus = 'loading' | 'live' | 'offline' | 'failed'
export interface CursorAt {
  field: Field
  anchor: number
  head: number
}

export interface LiveEvents {
  /** Someone else's edit changed the text: the new text, and how (to keep a cursor in place). */
  onRemote?(field: Field, text: string, delta: TextDelta): void
  onStatus?(status: LiveStatus): void
  /** Who has the note open, and whether this app is its writer. */
  onPeers?(peers: Peer[], writer: boolean, me: string): void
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

export class LiveDoc {
  readonly doc = new Y.Doc()
  readonly title = this.doc.getText('title')
  readonly body = this.doc.getText('body')
  status: LiveStatus = 'loading'
  /** This app saves the note's text back to the notebook (the room picks one per note). */
  writer = false
  me: string | null = null
  peers: Peer[] = []
  /** The document has the note's text from the server (a seed or a snapshot): edits can go in. */
  seeded = false
  /** How many entries since the last snapshot, for the writer to store a new one. */
  private sinceSnapshot = 0
  private fetchedTo = 0
  private applied = new Set<number>()
  private logEmpty = false
  private pending: Uint8Array[] = []
  private unacked = new Map<string, Uint8Array>()
  private seedRef: string | null = null
  private seedBytes: Uint8Array | null = null
  private flushTimer: ReturnType<typeof setTimeout> | undefined
  private queue: Promise<void> = Promise.resolve()
  private connected = false
  private closed = false
  private cursors = new Map<string, RemoteCursor>()
  private cursorTimer: ReturnType<typeof setTimeout> | undefined
  private lastCursor: CursorAt | null = null

  constructor(
    private readonly io: LiveIO,
    private readonly initial: { title: string; body: string },
    private readonly on: LiveEvents = {},
  ) {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== LOCAL) return
      this.pending.push(update)
      clearTimeout(this.flushTimer)
      this.flushTimer = setTimeout(() => void this.flush(), FLUSH_MS)
    })
    for (const field of ['title', 'body'] as const) {
      this[field].observe((e, tr) => {
        if (tr.origin !== LOCAL) this.on.onRemote?.(field, this[field].toString(), e.delta as TextDelta)
      })
    }
  }

  // ------------------------------------------------------------ the room

  /** The room is (re)connected: open the note there, catch up, send what's waiting. */
  roomOpen() {
    if (this.closed) return
    this.connected = true
    this.io.send({ t: 'join', item: this.io.item })
    this.serial(() => this.catchUp())
    for (const [ref, bytes] of this.unacked) void this.sendUpdate(ref, bytes)
  }

  roomClosed() {
    this.connected = false
    // A seed the server never confirmed: try again (maybe someone else's) when back.
    this.seedRef = null
    this.seedBytes = null
    this.setStatus(this.seeded ? 'offline' : 'loading')
  }

  handle(msg: RoomMessage) {
    if (this.closed || msg.item !== this.io.item) return
    switch (msg.t) {
      case 'peers':
        this.me = msg.me
        this.peers = msg.peers
        this.writer = msg.writer === msg.me
        for (const conn of [...this.cursors.keys()]) if (!msg.peers.some((p) => p.conn === conn)) (this.cursors.delete(conn), this.on.onCursor?.(conn))
        this.on.onPeers?.(msg.peers, this.writer, msg.me)
        if (this.writer && this.logEmpty && !this.seeded) void this.seed()
        return
      case 'entry':
        this.serial(() => this.apply(msg.entry, true))
        return
      case 'ack':
        if (msg.ref === this.seedRef && this.seedBytes) {
          // Ours is the seed: it's in now.
          const bytes = this.seedBytes
          this.seedRef = null
          this.seedBytes = null
          Y.applyUpdate(this.doc, bytes, REMOTE)
          this.applied.add(msg.seq)
          this.seeded = true
          this.logEmpty = false
          this.setStatus(this.connected ? 'live' : 'offline')
          return
        }
        if (this.unacked.delete(msg.ref)) {
          this.applied.add(msg.seq)
          this.sinceSnapshot++
          this.maybeCompact()
        }
        return
      case 'seeded':
        // Someone else seeded it first: start from theirs.
        if (msg.ref === this.seedRef) {
          this.seedRef = null
          this.seedBytes = null
          this.serial(() => this.catchUp())
        }
        return
      case 'error':
        // An edit the server won't take from us (read only): it can't be sent, so stop trying.
        if (msg.ref && msg.error === 'read_only') this.unacked.delete(msg.ref)
        if (msg.error === 'not_found') this.setStatus('failed')
        return
      case 'aware':
        void this.cursorFrom(msg.conn, msg.user, msg.iv, msg.ct)
        return
    }
  }

  // ------------------------------------------------------------ the document

  /** Put your edit of a field into the document. False while it isn't ready (nothing from the server yet). */
  edit(field: Field, value: string): boolean {
    if (!this.seeded || this.closed) return false
    this.doc.transact(() => applyTextChange(this[field], value), LOCAL)
    return true
  }

  /** Apply a change from outside live editing (an edit made elsewhere, merged): it's sent like your own. */
  replace(field: Field, value: string) {
    return this.edit(field, value)
  }

  text(field: Field) {
    return this[field].toString()
  }

  /** Whether edits made here haven't reached the server yet. */
  get unsent() {
    return this.pending.length > 0 || this.unacked.size > 0
  }

  /** Send what's waiting now, leave the room, and stop. Says whether edits were left unsent. */
  async close(): Promise<{ unsent: boolean }> {
    clearTimeout(this.flushTimer)
    clearTimeout(this.cursorTimer)
    await this.flush()
    await this.queue.catch(() => {})
    if (this.writer && this.connected && this.sinceSnapshot > 20 && !this.unsent) await this.compact().catch(() => {})
    const unsent = this.unsent
    this.closed = true
    this.io.send({ t: 'leave', item: this.io.item })
    this.doc.destroy()
    return { unsent }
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

  /** The others' cursors, as indexes in the text now. */
  remoteCursors(): { conn: string; user: string; at: CursorAt }[] {
    const out: { conn: string; user: string; at: CursorAt }[] = []
    for (const [conn, c] of this.cursors) {
      const anchor = Y.createAbsolutePositionFromRelativePosition(c.anchor, this.doc)
      const head = Y.createAbsolutePositionFromRelativePosition(c.head, this.doc)
      if (anchor && head) out.push({ conn, user: c.user, at: { field: c.field, anchor: anchor.index, head: head.index } })
    }
    return out
  }

  private async sendCursor(at: CursorAt | null) {
    const keys = this.io.keys()
    if (!keys || !this.connected || !this.seeded || this.closed) return
    const payload = at
      ? {
          field: at.field,
          anchor: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(this[at.field], at.anchor)),
          head: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(this[at.field], at.head)),
        }
      : null
    const sealed = await sealLive(keys.key, this.io.space, this.io.item, 'aware', new TextEncoder().encode(JSON.stringify(payload)))
    this.io.send({ t: 'aware', item: this.io.item, iv: sealed.iv, ct: sealed.ciphertext })
  }

  private async cursorFrom(conn: string, user: string, iv: string, ct: string) {
    const keys = this.io.keys()
    if (!keys) return
    try {
      const json = JSON.parse(new TextDecoder().decode(await openLive(keys.key, this.io.space, this.io.item, 'aware', iv, ct)))
      if (!json) this.cursors.delete(conn)
      else if (json.field === 'title' || json.field === 'body')
        this.cursors.set(conn, { user, field: json.field, anchor: Y.createRelativePositionFromJSON(json.anchor), head: Y.createRelativePositionFromJSON(json.head) })
      this.on.onCursor?.(conn)
    } catch {
      /* not one we can read */
    }
  }

  // ------------------------------------------------------------ internals

  /** Run steps that touch the document one after another. */
  private serial(step: () => Promise<void>) {
    this.queue = this.queue.then(step, step).catch(() => {
      if (!this.seeded) this.setStatus('failed')
    })
  }

  private async catchUp() {
    if (this.closed) return
    const entries = await this.io.fetchEntries(this.fetchedTo)
    for (const e of entries) await this.apply(e, false)
    if (entries.length) this.fetchedTo = Math.max(this.fetchedTo, entries[entries.length - 1].seq)
    this.logEmpty = !this.seeded && this.fetchedTo === 0 && entries.length === 0
    if (this.logEmpty && this.writer) await this.seed()
    if (this.seeded) this.setStatus(this.connected ? 'live' : 'offline')
  }

  private async apply(entry: LiveEntry, live: boolean) {
    if (this.applied.has(entry.seq) || this.closed) return
    const key = this.io.keys()?.byVersion(entry.keyVersion)
    if (!key) return
    const bytes = await openLive(key, this.io.space, this.io.item, 'doc', entry.iv, entry.ciphertext)
    Y.applyUpdate(this.doc, bytes, REMOTE)
    this.applied.add(entry.seq)
    if (entry.kind !== 'update') this.seeded = true
    this.logEmpty = false
    this.sinceSnapshot = entry.kind === 'snapshot' ? 0 : this.sinceSnapshot + 1
    if (live) {
      this.on.onActivity?.(entry.by)
      if (this.seeded) this.setStatus(this.connected ? 'live' : 'offline')
      this.maybeCompact()
    }
  }

  private async seed() {
    if (this.seeded || this.seedRef || this.closed || !this.connected) return
    const keys = this.io.keys()
    if (!keys) return
    // Built apart from the document, applied once the server took it: see the file's comment.
    const draft = new Y.Doc()
    draft.getText('title').insert(0, this.initial.title)
    draft.getText('body').insert(0, this.initial.body)
    const bytes = Y.encodeStateAsUpdate(draft)
    draft.destroy()
    const ref = newRef()
    this.seedRef = ref
    this.seedBytes = bytes
    const sealed = await sealLive(keys.key, this.io.space, this.io.item, 'doc', bytes)
    if (this.seedRef !== ref) return
    this.io.send({ t: 'seed', item: this.io.item, kv: keys.version, iv: sealed.iv, ct: sealed.ciphertext, ref })
  }

  private async flush() {
    if (!this.pending.length) return
    const bytes = Y.mergeUpdates(this.pending)
    this.pending = []
    const ref = newRef()
    this.unacked.set(ref, bytes)
    await this.sendUpdate(ref, bytes)
  }

  private async sendUpdate(ref: string, bytes: Uint8Array) {
    const keys = this.io.keys()
    if (!keys || !this.connected) return
    const sealed = await sealLive(keys.key, this.io.space, this.io.item, 'doc', bytes)
    this.io.send({ t: 'up', item: this.io.item, kv: keys.version, iv: sealed.iv, ct: sealed.ciphertext, ref })
  }

  private maybeCompact() {
    if (this.writer && this.sinceSnapshot >= COMPACT_AFTER && !this.unsent) this.serial(() => this.compact())
  }

  /** Store the whole document as one snapshot, for every entry up to the newest this app has. */
  private async compact() {
    const keys = this.io.keys()
    if (!keys || this.closed) return
    // Everything up to the newest entry first, so the snapshot stands for all it replaces.
    await this.catchUp()
    const upTo = Math.max(0, ...this.applied)
    if (!upTo) return
    const sealed = await sealLive(keys.key, this.io.space, this.io.item, 'doc', Y.encodeStateAsUpdate(this.doc))
    await this.io.postSnapshot(upTo, { keyVersion: keys.version, ...sealed })
    this.sinceSnapshot = 0
  }

  private setStatus(s: LiveStatus) {
    if (this.status === s || this.closed) return
    this.status = s
    this.on.onStatus?.(s)
  }
}
