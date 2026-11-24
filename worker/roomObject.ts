import { DurableObject } from 'cloudflare:workers'
import type { SpaceRole } from '../shared/types'
import { addEntry, addSnapshot, canEdit, forgetEntries, itemExists, MAX_DOC_CHARS, MAX_UPDATE_CHARS, validSealed, type LiveScope } from './spaceLive'

/**
 * A room for live editing (hibernation API: it sleeps between messages): one per shared notebook,
 * and one per person for their own notes, between their devices. The Worker checks who may be
 * here and hands over the person, their role and the key version with each connection; here every
 * socket says which notes it has open, and what it sends is relayed to the others with the same
 * note open. Edits are stored (worker/spaceLive.ts) before they're relayed, so a note can always
 * be rebuilt from the server. Everything that passes through is encrypted (with the notebook's
 * key, or the person's data key); this object reads only the routing fields.
 *
 * A note is edited live only while two or more apps have it open (at least one of them able to
 * edit): a *session*. Each session starts with an empty document, which the first app to open the
 * note seeds with its text, and ends when one app is left, which then goes on editing the note the
 * ordinary way; what the session stored goes then. Writes name their session, so nothing from an
 * earlier one gets into the next.
 *
 * In a session, the editor who opened the note first is its *writer*: the one app that saves the
 * note's text back to the notebook, so cards, search and older apps see it. When it leaves, the
 * next one takes over.
 */

interface Seat {
  /** This socket, among the room's. */
  conn: string
  user: string
  role: SpaceRole
  /** The notebook's key version when this socket connected: writes under another one are refused. */
  keyVersion: number
  /** Whose notes: the notebook's, or the person's own. */
  scope: LiveScope
  /** The notes open on this socket, with when each was joined. */
  items: Record<string, number>
  /** The live session this socket is in, for each of its notes that has one. */
  sessions?: Record<string, string>
}

type Incoming =
  | { t: 'join'; item: string }
  | { t: 'leave'; item: string }
  | { t: 'seed' | 'up'; item: string; s: string; kv: number; iv: string; ct: string; ref: string }
  | { t: 'snap'; item: string; s: string; upTo: number; kv: number; iv: string; ct: string }
  | { t: 'aware'; item: string; iv: string; ct: string }

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REF_RE = /^[\w-]{1,40}$/
/** Messages a socket may send in a second before it's closed. */
const MAX_PER_SECOND = 60
/** Notes one socket may have open at once. */
const MAX_ITEMS = 20

export class SpaceRoom extends DurableObject<{ DB: D1Database }> {
  private rate = new Map<string, { at: number; n: number }>()
  /** Join times only go up, so two joins in one millisecond keep their order. */
  private lastJoin = 0

  async fetch(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url)
    if (pathname === '/connect' && req.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const user = req.headers.get('X-Member') ?? ''
      const role = req.headers.get('X-Role') as SpaceRole
      const keyVersion = Number(req.headers.get('X-Key-Version'))
      const space = req.headers.get('X-Space') ?? ''
      const own = req.headers.get('X-Own-Notes') === '1'
      if (!user || !['owner', 'editor', 'viewer'].includes(role) || !Number.isSafeInteger(keyVersion) || (own ? role !== 'owner' : !ID_RE.test(space))) {
        return new Response(null, { status: 400 })
      }
      const scope: LiveScope = own ? { user } : { space: space.toLowerCase() }
      const { 0: client, 1: server } = new WebSocketPair()
      this.ctx.acceptWebSocket(server, [user])
      server.serializeAttachment({ conn: crypto.randomUUID(), user, role, keyVersion, scope, items: {} } satisfies Seat)
      return new Response(null, { status: 101, webSocket: client })
    }
    // Someone's access changed (removed, left, a new role, a new key, the notebook deleted): close
    // their sockets, or everyone's. Those still allowed reconnect, and get their new role and key.
    if (pathname === '/kick' && req.method === 'POST') {
      const body = (await req.json().catch(() => null)) as { users?: unknown } | null
      const users = Array.isArray(body?.users) ? new Set(body.users.filter((u): u is string => typeof u === 'string')) : null
      for (const ws of this.ctx.getWebSockets()) {
        const seat = this.seat(ws)
        if (!seat || (users && !users.has(seat.user))) continue
        try {
          ws.close(4001, 'access changed')
        } catch {
          /* already closing */
        }
      }
      return new Response(null, { status: 204 })
    }
    return new Response(null, { status: 404 })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (raw === 'ping') return ws.send('pong')
    const seat = this.seat(ws)
    if (!seat || typeof raw !== 'string' || raw.length > MAX_DOC_CHARS + 1024) return ws.close(1009, 'too large')
    if (this.tooFast(seat.conn)) return ws.close(1008, 'too many messages')
    let msg: Incoming
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    const item = typeof msg?.item === 'string' && ID_RE.test(msg.item) ? msg.item.toLowerCase() : null
    if (!item) return
    switch (msg.t) {
      case 'join': {
        if (seat.items[item] || Object.keys(seat.items).length >= MAX_ITEMS) return
        if (!(await itemExists(this.env.DB, seat.scope, item))) return send(ws, { t: 'error', item, error: 'not_found' })
        seat.items[item] = this.lastJoin = Math.max(Date.now(), this.lastJoin + 1)
        ws.serializeAttachment(seat)
        return this.settle(item, seat.scope)
      }
      case 'leave': {
        if (!seat.items[item]) return
        delete seat.items[item]
        if (seat.sessions) delete seat.sessions[item]
        ws.serializeAttachment(seat)
        return this.settle(item, seat.scope)
      }
      case 'seed':
      case 'up':
      case 'snap': {
        const ref = 'ref' in msg && typeof msg.ref === 'string' && REF_RE.test(msg.ref) ? msg.ref : ''
        if (!seat.items[item]) return send(ws, { t: 'error', item, ref, error: 'not_joined' })
        if (!canEdit(seat.role)) return send(ws, { t: 'error', item, ref, error: 'read_only' })
        // Only into the session going on now: an app still on an earlier one starts over.
        if (!seat.sessions?.[item] || msg.s !== seat.sessions[item]) return send(ws, { t: 'error', item, ref, error: 'stale_session' })
        const sealed = { keyVersion: msg.kv, iv: msg.iv, ciphertext: msg.ct }
        if (!validSealed(sealed, msg.t === 'up' ? MAX_UPDATE_CHARS : MAX_DOC_CHARS)) return send(ws, { t: 'error', item, ref, error: 'bad_request' })
        // Only under the notebook's current key (as for its notes): an app on an old one reconnects first.
        if (sealed.keyVersion !== seat.keyVersion) return send(ws, { t: 'error', item, ref, error: 'stale_key' })
        if (msg.t === 'snap') {
          // A snapshot of the whole document, for every entry up to `upTo` (later apps load less).
          if (!Number.isSafeInteger(msg.upTo) || msg.upTo < 1) return send(ws, { t: 'error', item, error: 'bad_request' })
          await addSnapshot(this.env.DB, seat.scope, item, msg.upTo, sealed, seat.user).catch(() => send(ws, { t: 'error', item, error: 'not_saved' }))
          return
        }
        let entry
        try {
          entry = await addEntry(this.env.DB, seat.scope, item, msg.t === 'seed' ? 'seed' : 'update', sealed, seat.user)
        } catch {
          return send(ws, { t: 'error', item, ref, error: 'not_saved' })
        }
        // A seed someone else got in first: this app starts from theirs instead.
        if (!entry) return send(ws, { t: 'seeded', item, ref })
        send(ws, { t: 'ack', item, ref, seq: entry.seq })
        return this.toOthers(ws, item, { t: 'entry', item, entry })
      }
      case 'aware': {
        if (!seat.sessions?.[item] || typeof msg.iv !== 'string' || typeof msg.ct !== 'string' || msg.ct.length > 4096 || msg.iv.length > 32) return
        return this.toOthers(ws, item, { t: 'aware', item, conn: seat.conn, user: seat.user, iv: msg.iv, ct: msg.ct })
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number) {
    const seat = this.seat(ws)
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye')
    } catch {
      /* already closed */
    }
    if (!seat) return
    this.rate.delete(seat.conn)
    for (const item of Object.keys(seat.items)) await this.settle(item, seat.scope, ws)
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws, 1011)
  }

  private seat(ws: WebSocket): Seat | null {
    try {
      const seat = (ws.deserializeAttachment() as (Seat & { space?: string }) | null) ?? null
      // A socket from before rooms had scopes was a notebook's.
      if (seat && !seat.scope && seat.space) seat.scope = { space: seat.space }
      return seat?.scope ? seat : null
    } catch {
      return null
    }
  }

  /** The sockets with `item` open, in the order they joined (`leaving` left out). */
  private present(item: string, leaving?: WebSocket) {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws !== leaving)
      .map((ws) => ({ ws, seat: this.seat(ws) }))
      .filter((p): p is { ws: WebSocket; seat: Seat } => !!p.seat?.items[item])
      .sort((a, b) => a.seat.items[item] - b.seat.items[item] || a.seat.conn.localeCompare(b.seat.conn))
  }

  /**
   * Someone opened or closed `item`: start or end its live session as needed, and tell everyone
   * with it open who's there, the session, and who its writer is (the first editor to open it).
   * Nothing else runs in this room meanwhile, so two joins can't start two sessions.
   */
  private settle(item: string, scope: LiveScope, leaving?: WebSocket) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const here = this.present(item, leaving)
      const writer = here.find((p) => canEdit(p.seat.role))?.seat.conn ?? null
      const had = here.map((p) => p.seat.sessions?.[item]).find((s): s is string => !!s) ?? null
      const session = here.length >= 2 && writer ? (had ?? crypto.randomUUID()) : null
      // A new session starts from nothing; one that ended leaves nothing behind.
      if (session !== had) await forgetEntries(this.env.DB, scope, item)
      for (const p of here) {
        if ((p.seat.sessions?.[item] ?? null) === session) continue
        p.seat.sessions ??= {}
        if (session) p.seat.sessions[item] = session
        else delete p.seat.sessions[item]
        p.ws.serializeAttachment(p.seat)
      }
      const peers = here.map((p) => ({ conn: p.seat.conn, user: p.seat.user, role: p.seat.role }))
      for (const p of here) send(p.ws, { t: 'peers', item, peers, writer, session, me: p.seat.conn })
    })
  }

  private toOthers(from: WebSocket, item: string, msg: unknown) {
    const text = JSON.stringify(msg)
    for (const p of this.present(item)) if (p.ws !== from) sendText(p.ws, text)
  }

  private tooFast(conn: string) {
    const now = Date.now()
    const r = this.rate.get(conn)
    if (!r || now - r.at >= 1000) {
      this.rate.set(conn, { at: now, n: 1 })
      return false
    }
    return ++r.n > MAX_PER_SECOND
  }
}

const send = (ws: WebSocket, msg: unknown) => sendText(ws, JSON.stringify(msg))
function sendText(ws: WebSocket, text: string) {
  try {
    ws.send(text)
  } catch {
    /* a socket that just closed */
  }
}
