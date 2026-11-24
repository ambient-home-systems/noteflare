/**
 * The app's side of a live editing room (worker/roomObject.ts): one WebSocket per shared notebook,
 * and one for your own notes, shared by the live documents of the notes open there, reconnecting
 * with backoff. Each document joins its note when the socket opens and hears only that note's
 * messages.
 */
import type { LiveDoc, RoomMessage } from './liveDoc'

const BACKOFF_MIN_MS = 1_000
const BACKOFF_MAX_MS = 30_000
const PING_MS = 45_000

type Socket = Pick<WebSocket, 'send' | 'close' | 'readyState'> & {
  onopen: ((e: Event) => void) | null
  onmessage: ((e: MessageEvent) => void) | null
  onclose: ((e: CloseEvent) => void) | null
}

export class RoomClient {
  private ws: Socket | null = null
  private docs = new Map<string, Set<LiveDoc>>()
  private backoff = BACKOFF_MIN_MS
  private retry: ReturnType<typeof setTimeout> | undefined
  private ping: ReturnType<typeof setInterval> | undefined
  private stopped = false

  constructor(
    /** The room's address, e.g. /api/spaces/<id>/live. */
    readonly path: string,
    private readonly makeSocket: (url: string) => Socket = (url) => new WebSocket(url),
  ) {}

  get open() {
    return this.ws?.readyState === 1
  }

  /** Follow `doc`'s note on this room; returns how to stop. */
  add(item: string, doc: LiveDoc): () => void {
    if (!this.docs.has(item)) this.docs.set(item, new Set())
    this.docs.get(item)!.add(doc)
    if (this.open) doc.roomOpen()
    else this.connect()
    return () => {
      const set = this.docs.get(item)
      set?.delete(doc)
      if (set && !set.size) this.docs.delete(item)
      if (!this.docs.size) this.stop()
    }
  }

  send(msg: object): boolean {
    if (!this.open) return false
    try {
      this.ws!.send(JSON.stringify(msg))
      return true
    } catch {
      return false
    }
  }

  private connect() {
    if (this.ws || this.stopped) return
    clearTimeout(this.retry)
    const sock = this.makeSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${this.path}`)
    this.ws = sock
    sock.onopen = () => {
      this.backoff = BACKOFF_MIN_MS
      clearInterval(this.ping)
      this.ping = setInterval(() => this.open && this.ws!.send('ping'), PING_MS)
      for (const set of this.docs.values()) for (const doc of set) doc.roomOpen()
    }
    sock.onmessage = (e) => {
      if (e.data === 'pong') return
      let msg: RoomMessage
      try {
        msg = JSON.parse(String(e.data))
      } catch {
        return
      }
      for (const doc of this.docs.get(msg?.item) ?? []) doc.handle(msg)
    }
    sock.onclose = (e) => {
      if (this.ws !== sock) return
      this.ws = null
      clearInterval(this.ping)
      for (const set of this.docs.values()) for (const doc of set) doc.roomClosed()
      if (this.stopped || !this.docs.size) return
      // Access changed (4001): straight back, with the access we have now. Otherwise wait longer each time.
      const wait = e.code === 4001 ? 200 : this.backoff
      this.backoff = Math.min(this.backoff * 2, BACKOFF_MAX_MS)
      this.retry = setTimeout(() => this.connect(), wait)
    }
  }

  private stop() {
    this.stopped = true
    clearTimeout(this.retry)
    clearInterval(this.ping)
    const sock = this.ws
    this.ws = null
    try {
      sock?.close(1000, 'done')
    } catch {
      /* already closed */
    }
  }
}

const rooms = new Map<string, RoomClient>()

/** The room of a shared notebook (or, with null, of your own notes), shared by every note open there. */
export function roomFor(space: string | null): RoomClient {
  const path = space ? `/api/spaces/${space}/live` : '/api/live/notes'
  let room = rooms.get(path)
  // A room whose last note closed has stopped: start a new one.
  if (!room || (room as unknown as { stopped: boolean }).stopped) {
    room = new RoomClient(path)
    rooms.set(path, room)
  }
  return room
}
