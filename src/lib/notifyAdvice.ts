import type { NotifyPermission } from './push'

/**
 * What to tell someone about how their reminders will reach them:
 * - `ask`: notifications aren't allowed yet; offer to turn them on.
 * - `blocked`: they're blocked; `blockedIn` says where to allow them.
 * - `install`: iPhone or iPad in the browser, where web pages get no notifications at all; only an app
 *   added to the Home Screen does (iOS 16.4 and later). Say to add it, then turn them on (M-13).
 * - `whileOpen`: allowed, but only the open app can alert (no push on the server or in this browser).
 * - `on`: pushes arrive even when NoteFlare is closed; nothing to say.
 * `whileOpen` is also true for `ask` and `blocked` when, once allowed, alerts would still need the app open.
 */
export interface NotifyAdvice {
  state: 'ask' | 'blocked' | 'install' | 'whileOpen' | 'on'
  whileOpen: boolean
  /** Where to allow blocked notifications: the browser's site settings, or iOS's Settings app (an installed app has no address bar). */
  blockedIn: 'browser' | 'iosSettings'
}

export function notifyAdvice(o: {
  permission: NotifyPermission
  /** The server can send pushes; null while unknown (assumed yes, so the "while open" line doesn't flash). */
  serverPush: boolean | null
  browserPush: boolean
  ios: boolean
  standalone: boolean
}): NotifyAdvice {
  const push = o.browserPush && o.serverPush !== false
  const blockedIn = o.ios && o.standalone ? 'iosSettings' : 'browser'
  const of = (state: NotifyAdvice['state'], whileOpen: boolean): NotifyAdvice => ({ state, whileOpen, blockedIn })
  if (o.permission === 'unsupported') return o.ios && !o.standalone ? of('install', false) : of('whileOpen', true)
  if (o.permission === 'denied') return of('blocked', !push)
  if (o.permission === 'default') return of('ask', !push)
  return push ? of('on', false) : of('whileOpen', true)
}
