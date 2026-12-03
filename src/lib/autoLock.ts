/**
 * How long NoteFlare waits without activity before it locks, chosen in Settings and kept per device
 * (localStorage). Protected notes keep their own, shorter lock (src/lib/protected.tsx).
 */
/** 0: only when the app closes (the key lives in memory, so closing or reloading locks, unless "Stay unlocked" keeps it for a reload: src/lib/reloadKey.ts). */
export const AUTO_LOCK_CHOICES = [1, 5, 15, 30, 60, 240, 0] as const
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
    const raw = store?.getItem(AUTO_LOCK_KEY)
    // Number('') and Number(null) are 0, which is a real choice ("only when I close the app").
    const n = raw == null || raw.trim() === '' ? NaN : Number(raw)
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

/** Protected's own, shorter lock after inactivity (LOCK-01), chosen per device: 1, 5 (default) or 15 minutes. */
export const PROTECTED_LOCK_CHOICES = [1, 5, 15] as const
export type ProtectedLockMinutes = (typeof PROTECTED_LOCK_CHOICES)[number]
export const DEFAULT_PROTECTED_LOCK: ProtectedLockMinutes = 5
export const PROTECTED_LOCK_KEY = 'noteflare:protectedLock'

export function readProtectedLock(store: Store | null = defaultStore()): ProtectedLockMinutes {
  try {
    const n = Number(store?.getItem(PROTECTED_LOCK_KEY))
    return (PROTECTED_LOCK_CHOICES as readonly number[]).includes(n) ? (n as ProtectedLockMinutes) : DEFAULT_PROTECTED_LOCK
  } catch {
    return DEFAULT_PROTECTED_LOCK
  }
}

export function saveProtectedLock(minutes: number, store: Store | null = defaultStore()): ProtectedLockMinutes {
  if (!(PROTECTED_LOCK_CHOICES as readonly number[]).includes(minutes)) return readProtectedLock(store)
  try {
    store?.setItem(PROTECTED_LOCK_KEY, String(minutes))
  } catch {
    /* storage blocked */
  }
  return minutes as ProtectedLockMinutes
}
