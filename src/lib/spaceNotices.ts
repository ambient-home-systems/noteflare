/**
 * "Alex shared Family with you": a one-time notice for each shared notebook someone else added you
 * to. The ids already seen are kept in localStorage, per account, so it shows once on this device
 * (and it goes with everything else on sign-out). Nothing here reaches the server.
 */
import type { SpaceInfo } from '../../shared/types'

/** On a device that has never noted any, only notebooks you joined this recently are announced. */
export const JOINED_RECENTLY_MS = 14 * 24 * 60 * 60 * 1000

type Store = Pick<Storage, 'getItem' | 'setItem'>
const key = (me: string) => `noteflare:seenSpaces:${me.toLowerCase()}`

/** The notebook ids `me` has seen on this device, or null when none were ever noted here. */
export function seenSpaces(me: string, store: Store = localStorage): Set<string> | null {
  try {
    const raw = store.getItem(key(me))
    if (raw === null) return null
    const list: unknown = JSON.parse(raw)
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return null
  }
}

export function markSpacesSeen(me: string, ids: Iterable<string>, store: Store = localStorage) {
  const all = new Set([...(seenSpaces(me, store) ?? []), ...ids])
  try {
    store.setItem(key(me), JSON.stringify([...all]))
  } catch {
    /* storage full or blocked: it may show again */
  }
}

export interface JoinedNotice {
  id: string
  /** Who added you (or the owner, if that isn't known). */
  by: string
}

/**
 * The notebooks to announce: ones someone else owns, not seen here before. With nothing ever
 * noted on this device (`seen` null), only those you were added to in the last JOINED_RECENTLY_MS,
 * so a new device doesn't announce every notebook you've long been in.
 */
export function joinedNotices(spaces: Pick<SpaceInfo, 'id' | 'owner' | 'members'>[], me: string, seen: Set<string> | null, now = Date.now()): JoinedNotice[] {
  const mine = me.toLowerCase()
  const out: JoinedNotice[] = []
  for (const s of spaces) {
    if (s.owner === mine || seen?.has(s.id)) continue
    const membership = s.members.find((m) => m.email === mine)
    if (!seen && !(membership && now - membership.addedAt < JOINED_RECENTLY_MS)) continue
    out.push({ id: s.id, by: membership?.addedBy && membership.addedBy !== mine ? membership.addedBy : s.owner })
  }
  return out
}
