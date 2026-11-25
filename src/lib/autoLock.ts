/**
 * How long NoteFlare waits without activity before it locks, chosen in Settings and kept per device
 * (localStorage). Protected notes keep their own, shorter lock (src/lib/protected.tsx).
 */
export const AUTO_LOCK_CHOICES = [1, 5, 15, 30, 60, 240] as const
export type AutoLockMinutes = (typeof AUTO_LOCK_CHOICES)[number]
export const DEFAULT_AUTO_LOCK: AutoLockMinutes = 15
export const AUTO_LOCK_KEY = 'noteflare:autoLock'

type Store = Pick<Storage, 'getItem' | 'setItem'>

const defaultStore = (): Store | null => {
  try {
    return localStorage
  } catch {
    return null
  }
}

/** The stored choice, or the default when there's none, it can't be read, or it isn't one of the choices. */
export function readAutoLock(store: Store | null = defaultStore()): AutoLockMinutes {
  try {
    const n = Number(store?.getItem(AUTO_LOCK_KEY))
    return (AUTO_LOCK_CHOICES as readonly number[]).includes(n) ? (n as AutoLockMinutes) : DEFAULT_AUTO_LOCK
  } catch {
    return DEFAULT_AUTO_LOCK
  }
}

/** Keep the choice on this device. Only the listed choices are kept; anything else is ignored. */
export function saveAutoLock(minutes: number, store: Store | null = defaultStore()): AutoLockMinutes {
  if (!(AUTO_LOCK_CHOICES as readonly number[]).includes(minutes)) return readAutoLock(store)
  try {
    store?.setItem(AUTO_LOCK_KEY, String(minutes))
  } catch {
    /* storage blocked: it applies until the app closes */
  }
  return minutes as AutoLockMinutes
}

export const autoLockMs = (minutes: AutoLockMinutes) => minutes * 60_000
