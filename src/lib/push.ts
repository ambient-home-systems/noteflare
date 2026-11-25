import { useEffect, useRef, useSyncExternalStore } from 'react'
import { api, ApiError } from './api'
import type { Note } from './noteModel'

/**
 * Reminder notifications through Web Push, content-free.
 *
 * Each reminder carries a random token inside the encrypted note (`reminderToken`). This device tells
 * the server "token T fires at time X" (and "forget T"), nothing more: no note id, title or text.
 * At that time the server sends an empty push to each of your subscribed browsers; the service
 * worker shows "NoteFlare reminder", and the app shows which note once it's open and unlocked.
 *
 * Changes to the schedule wait in a small queue in localStorage until the server has them, so a
 * reminder set offline is scheduled when the device is back online.
 */

const QUEUE_KEY = 'noteflare:pushQueue'
const SENT_KEY = 'noteflare:pushSent'
/** Remembered schedules whose time is this long past are forgotten (the server forgets them too). */
const FORGET_AFTER_MS = 30 * 24 * 60 * 60 * 1000
const RETRY_MS = 60_000

export type ScheduleOp = { op: 'put'; token: string; fireAt: number; note: string } | { op: 'del'; token: string }

/** What this device has scheduled: token → its time and (on this device only) its note. `foreign`: someone else's (409). */
export type SentMap = Record<string, { at: number; note: string; foreign?: true }>

// ---------------------------------------------------------------- support and status

export function pushSupported(): boolean {
  return (
    import.meta.env.VITE_DEMO !== '1' &&
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'PushManager' in window &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator
  )
}

let keyPromise: Promise<string | null> | null = null

/** The server's VAPID public key, or null when push is off there (or out of reach: asked again next time). */
export function getPushKey(): Promise<string | null> {
  if (import.meta.env.VITE_DEMO === '1') return Promise.resolve(null)
  if (!keyPromise) {
    keyPromise = api.pushKey().catch(() => {
      keyPromise = null
      return null
    })
  }
  return keyPromise
}

export type NotifyPermission = NotificationPermission | 'unsupported'
export interface PushStatus {
  /** The browser's notification permission for NoteFlare. */
  permission: NotifyPermission
  /** The server can send pushes (has VAPID keys); null until known. */
  serverPush: boolean | null
  /** This browser can receive pushes (Push API and a service worker). */
  browserPush: boolean
}

let status: PushStatus = { permission: 'unsupported', serverPush: null, browserPush: false }
const listeners = new Set<() => void>()
let statusStarted = false

function setStatus(next: Partial<PushStatus>) {
  const merged = { ...status, ...next }
  if (merged.permission === status.permission && merged.serverPush === status.serverPush && merged.browserPush === status.browserPush) return
  status = merged
  listeners.forEach((fn) => fn())
}

export function refreshPushStatus() {
  const permission: NotifyPermission = typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  setStatus({ permission, browserPush: pushSupported() })
  void getPushKey().then((key) => setStatus({ serverPush: !!key }))
}

function startStatus() {
  if (statusStarted) return
  statusStarted = true
  refreshPushStatus()
  // The permission can change in the browser's site settings while the app is open.
  void navigator.permissions
    ?.query({ name: 'notifications' as PermissionName })
    .then((p) => p.addEventListener('change', refreshPushStatus))
    .catch(() => {})
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshPushStatus()
  })
}

export function usePushStatus(): PushStatus {
  return useSyncExternalStore(
    (fn) => {
      startStatus()
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => status,
    () => status,
  )
}

// ---------------------------------------------------------------- subscription

const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

function sameKey(a: ArrayBuffer | null | undefined, key: string) {
  if (!a) return false
  const x = new Uint8Array(a)
  const y = fromB64url(key)
  return x.length === y.length && x.every((v, i) => v === y[i])
}

/**
 * Subscribe this browser to pushes and tell the server. Needs the permission already granted.
 * Safe to call on every start: it re-sends the same subscription (or replaces one made with old keys).
 */
export async function enablePush(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  const key = await getPushKey()
  if (!key) return false
  const reg = await navigator.serviceWorker.getRegistration()
  if (!reg) return false // no service worker (development build)
  let sub = await reg.pushManager.getSubscription()
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => false)
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key) })
  await api.pushSubscribe(sub.toJSON())
  return true
}

/** Stop pushes to this browser. */
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
  if (!sub) return
  await api.pushUnsubscribe(sub.endpoint).catch(() => {})
  await sub.unsubscribe().catch(() => false)
}

/**
 * Ask for notifications and, when allowed, subscribe to pushes. Call it straight from a click:
 * browsers only show the permission prompt for a user gesture.
 */
export async function turnOnNotifications(): Promise<NotifyPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
  refreshPushStatus()
  if (permission === 'granted') await enablePush().catch(() => false)
  return permission
}

// ---------------------------------------------------------------- the schedule (pure parts)

/** Add an op to the queue: one op per token, the newest wins. */
export function enqueue(queue: ScheduleOp[], op: ScheduleOp): ScheduleOp[] {
  return [...queue.filter((o) => o.token !== op.token), op]
}

/** A note whose reminder should notify: it has a time and a token, and isn't in the trash or archived. */
export const isActiveReminder = (n: Note) =>
  typeof n.reminder === 'number' && typeof n.reminderToken === 'string' && !n.trashedAt && !n.archived

/**
 * What to send so the server's schedule matches the given notes, as far as this device knows it.
 * - Each active reminder in the future is scheduled, unless this device already sent that time.
 * - A token this device scheduled that's no longer active is cancelled, but only when its note is
 *   among the given notes (or `gone` says it's deleted): a note in a notebook that isn't loaded
 *   (Protected while locked, a shared notebook still loading) keeps its reminder. Better a
 *   spurious notification than a lost reminder.
 * - Someone else's token (refused with 409 before) is never sent again, and is forgotten once inactive.
 */
export function planSchedule(
  notes: Note[],
  sent: SentMap,
  queue: ScheduleOp[],
  now: number,
  gone: (noteId: string) => boolean = () => false,
): { ops: ScheduleOp[]; forget: string[] } {
  const ops: ScheduleOp[] = []
  const forget: string[] = []
  const loaded = new Set(notes.map((n) => n.id))
  const active = new Map<string, { at: number; note: string }>()
  for (const n of notes) if (isActiveReminder(n)) active.set(n.reminderToken!, { at: n.reminder!, note: n.id })

  /** What the server has (or will have once the queue is sent), as far as this device knows. */
  const known = (token: string): number | null | undefined => {
    const q = queue.find((o) => o.token === token)
    if (q) return q.op === 'put' ? q.fireAt : null
    return sent[token]?.at
  }

  for (const [token, a] of active) {
    if (sent[token]?.foreign) continue
    const k = known(token)
    if (k === a.at) continue
    if (a.at > now) ops.push({ op: 'put', token, fireAt: a.at, note: a.note })
    // Moved into the past: the old time must not ring.
    else if (k != null) ops.push({ op: 'del', token })
  }

  const scheduled = new Map<string, string>()
  for (const [token, s] of Object.entries(sent)) scheduled.set(token, s.note)
  for (const o of queue) if (o.op === 'put') scheduled.set(o.token, o.note)
  for (const [token, note] of scheduled) {
    if (active.has(token)) continue
    const s = sent[token]
    if (s?.foreign) {
      forget.push(token)
      continue
    }
    if (loaded.has(note) || gone(note)) {
      if (known(token) != null) ops.push({ op: 'del', token })
    } else if (s && s.at < now - FORGET_AFTER_MS) forget.push(token)
  }
  return { ops, forget }
}

/** After the server answered an op: what this device now knows it has scheduled. */
export function applyResult(sent: SentMap, op: ScheduleOp, result: 'ok' | 'foreign'): SentMap {
  const next = { ...sent }
  if (op.op === 'put') next[op.token] = { at: op.fireAt, note: op.note, ...(result === 'foreign' && { foreign: true as const }) }
  else delete next[op.token]
  return next
}

// ---------------------------------------------------------------- the schedule (storage and sending)

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* private mode or full: the next start schedules again */
  }
}

export const loadQueue = () => {
  const q = load<unknown>(QUEUE_KEY, [])
  return Array.isArray(q) ? (q as ScheduleOp[]) : []
}
export const loadSent = () => {
  const s = load<unknown>(SENT_KEY, {})
  return s && typeof s === 'object' && !Array.isArray(s) ? (s as SentMap) : {}
}

/** Forget this device's schedule bookkeeping (sign-out). The server's rows fire once, content-free. */
export function clearPushState() {
  try {
    localStorage.removeItem(QUEUE_KEY)
    localStorage.removeItem(SENT_KEY)
  } catch {
    /* ignore */
  }
}

export function enqueueOps(ops: ScheduleOp[]) {
  if (!ops.length) return
  let queue = loadQueue()
  for (const op of ops) queue = enqueue(queue, op)
  save(QUEUE_KEY, queue)
  void flushQueue()
}

let flushing: Promise<void> | null = null

/** Send what's queued, in order. Stops at the first failure that a retry could fix (offline, signed out, rate limit). */
export function flushQueue(): Promise<void> {
  flushing ??= (async () => {
    try {
      for (;;) {
        const op = loadQueue()[0]
        if (!op) return
        let result: 'ok' | 'foreign' | 'drop'
        try {
          if (op.op === 'put') await api.putReminder(op.token, op.fireAt)
          else await api.deleteReminder(op.token)
          result = 'ok'
        } catch (err) {
          if (!(err instanceof ApiError)) return // offline: try again later
          if (err.status === 409) result = 'foreign' // another person's reminder (shared notebook): not ours to send
          else if (err.status === 404 && op.op === 'del') result = 'ok'
          else if (err.status === 400 || err.status === 404) result = 'drop'
          else return // 401, 429, 5xx: later
        }
        if (result !== 'drop') save(SENT_KEY, applyResult(loadSent(), op, result))
        // Only this op: another may have replaced it for the same token while it was in flight.
        save(QUEUE_KEY, loadQueue().filter((o) => JSON.stringify(o) !== JSON.stringify(op)))
      }
    } finally {
      flushing = null
    }
  })()
  return flushing
}

// ---------------------------------------------------------------- React

export interface PushRemindersOptions {
  /** Off: nothing is scheduled (the demo, say). */
  enabled?: boolean
  /** True for a note id known to be deleted for good, so its reminder can be cancelled although it isn't in `notes`. */
  gone?: (noteId: string) => boolean
  /**
   * Called once per note whose future reminder has no token yet (set before this version, or by
   * an import): give it one with `{ reminderToken: newReminderToken() }`. Only pass this for notes
   * that are your own, so a shared notebook's reminder isn't claimed by every member's device.
   */
  assignToken?: (note: Note) => void
}

/**
 * Keep the server's reminder schedule in step with `notes` (every note whose reminders should
 * notify you: your own and your shared notebooks'). Also refreshes this browser's push
 * subscription when notifications are allowed. Does nothing while the server has no VAPID keys.
 */
export function usePushReminders(notes: Note[], opts: PushRemindersOptions = {}) {
  const enabled = opts.enabled !== false && import.meta.env.VITE_DEMO !== '1'
  const optsRef = useRef(opts)
  optsRef.current = opts
  const status = usePushStatus()
  const assigned = useRef(new Set<string>())

  // Re-send this browser's subscription once per start: it may have changed, or the server lost it.
  useEffect(() => {
    if (enabled && status.serverPush && status.permission === 'granted') void enablePush().catch(() => {})
  }, [enabled, status.serverPush, status.permission])

  useEffect(() => {
    if (!enabled || !status.serverPush) return
    const now = Date.now()
    const { ops, forget } = planSchedule(notes, loadSent(), loadQueue(), now, optsRef.current.gone)
    if (forget.length) {
      const sent = loadSent()
      for (const token of forget) delete sent[token]
      save(SENT_KEY, sent)
    }
    enqueueOps(ops)
    const assign = optsRef.current.assignToken
    if (assign) {
      for (const n of notes) {
        if (typeof n.reminder === 'number' && n.reminder > now && !n.reminderToken && !n.trashedAt && !n.archived && !assigned.current.has(n.id)) {
          assigned.current.add(n.id)
          assign(n)
        }
      }
    }
  }, [enabled, status.serverPush, notes])

  // Send what's waiting when the connection or the app comes back, and every minute while something waits.
  useEffect(() => {
    if (!enabled) return
    const flush = () => {
      if (loadQueue().length) void flushQueue()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') flush()
    }
    const timer = setInterval(flush, RETRY_MS)
    window.addEventListener('online', flush)
    document.addEventListener('visibilitychange', onVisible)
    flush()
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', flush)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled])
}

/**
 * Run `fn` when the service worker posts a message of this type: `reminder-push` (a push arrived
 * while the app is in front) or `open-reminders` (a reminder notification was clicked).
 */
export function useServiceWorkerMessage(type: 'reminder-push' | 'open-reminders', fn: () => void) {
  const fnRef = useRef(fn)
  fnRef.current = fn
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined
    if (!sw) return
    const onMessage = (e: MessageEvent) => {
      if ((e.data as { type?: unknown } | null)?.type === type) fnRef.current()
    }
    sw.addEventListener('message', onMessage)
    return () => sw.removeEventListener('message', onMessage)
  }, [type])
}
