/**
 * "Stay unlocked when reloading", chosen per device and off by default: the data key survives a reload
 * or an app update in the same tab, until the auto-lock time runs out.
 *
 * The key stays non-extractable: no script can read its bytes. It is kept as a CryptoKey in this
 * browser's IndexedDB under a random id, and only this tab's sessionStorage holds that id (and when the
 * tab was last open), so a new tab or window still asks to unlock. Locking, signing out or turning the
 * choice off deletes both. A tab's entry is deleted when the tab unlocks again or locks; one left by a
 * tab that was closed is deleted by the next start after it expires.
 */

export const STAY_UNLOCKED_KEY = 'noteflare:stayUnlocked'
const TAB_KEY = 'noteflare:reloadKey'
const DB_NAME = 'noteflare-reload'
const STORE = 'keys'
/** "Only when I close the app" (no idle lock): a reload still has to happen within this. */
const NO_IDLE_LOCK_WINDOW_MS = 15 * 60_000
/** Entries kept longer ago than this (well past the longest lock, 4 hours) were left by closed tabs. */
const STALE_MS = 24 * 60 * 60_000

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const local = (): Store | null => {
  try {
    return localStorage
  } catch {
    return null
  }
}
const session = (): Store | null => {
  try {
    return sessionStorage
  } catch {
    return null
  }
}

export function readStayUnlocked(store: Store | null = local()): boolean {
  try {
    return store?.getItem(STAY_UNLOCKED_KEY) === '1'
  } catch {
    return false
  }
}

export function saveStayUnlocked(on: boolean, store: Store | null = local()): boolean {
  try {
    if (on) store?.setItem(STAY_UNLOCKED_KEY, '1')
    else store?.removeItem(STAY_UNLOCKED_KEY)
  } catch {
    /* storage blocked: it applies until the app closes */
  }
  return on
}

/** How long after the tab was last open a reload may still find the key. */
export const reloadWindowMs = (autoLockMinutes: number) => (autoLockMinutes > 0 ? autoLockMinutes * 60_000 : NO_IDLE_LOCK_WINDOW_MS)

interface TabEntry {
  id: string
  at: number
}

function readTab(): TabEntry | null {
  try {
    const v = JSON.parse(session()?.getItem(TAB_KEY) ?? 'null') as TabEntry | null
    return v && typeof v.id === 'string' && typeof v.at === 'number' ? v : null
  } catch {
    return null
  }
}

function writeTab(entry: TabEntry) {
  try {
    session()?.setItem(TAB_KEY, JSON.stringify(entry))
  } catch {
    /* storage blocked */
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb()
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = run(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req ? req.result : undefined)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

/** Keeping and forgetting run one after another, so a lock right after unlocking can't leave a key kept. */
let queue: Promise<unknown> = Promise.resolve()
const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
  const next = queue.then(run, run)
  queue = next.catch(() => {})
  return next
}

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

/** Keep the key for a reload of this tab. It must be non-extractable: this refuses one that isn't. */
export function keepForReload(dek: CryptoKey): Promise<void> {
  return inTurn(() => keep(dek))
}

async function keep(dek: CryptoKey): Promise<void> {
  if (dek.extractable) throw new Error('only a non-extractable key is kept')
  const id = randomId()
  const at = Date.now()
  const previous = readTab()
  await withStore('readwrite', (s) => {
    if (previous) s.delete(previous.id)
    s.put({ dek, at }, id)
  })
  writeTab({ id, at })
}

/** The tab is going away (reload, update, close): note when, which the next load measures from. */
export function markTabLeft(): void {
  const tab = readTab()
  if (tab) writeTab({ ...tab, at: Date.now() })
}

/**
 * The key this tab kept before reloading, if it was open within `windowMs`; null otherwise. The
 * entry is used once: the caller keeps the key again (under a new id) once it is unlocked.
 */
export function takeKeptKey(windowMs: number): Promise<CryptoKey | null> {
  return inTurn(() => take(windowMs))
}

async function take(windowMs: number): Promise<CryptoKey | null> {
  const tab = readTab()
  try {
    session()?.removeItem(TAB_KEY)
  } catch {
    /* storage blocked */
  }
  try {
    const now = Date.now()
    const found = await withStore<{ dek: CryptoKey; at: number } | undefined>('readwrite', (s) => {
      if (!tab) return
      const req = s.get(tab.id)
      s.delete(tab.id)
      return req
    })
    await dropStale(now)
    if (!tab || !found || !(found.dek instanceof CryptoKey) || now - tab.at > windowMs || now < tab.at) return null
    return found.dek
  } catch {
    return null
  }
}

/** Delete this tab's kept key (locking, signing out, or the choice turned off). */
export function forgetKeptKey(): Promise<void> {
  return inTurn(forget)
}

async function forget(): Promise<void> {
  const tab = readTab()
  try {
    session()?.removeItem(TAB_KEY)
  } catch {
    /* storage blocked */
  }
  if (!tab) return
  try {
    await withStore('readwrite', (s) => {
      s.delete(tab.id)
    })
  } catch {
    /* no IndexedDB */
  }
}

/** Every tab's kept key: signing out. */
export function forgetAllKeptKeys(): Promise<void> {
  return inTurn(forgetAll)
}

async function forgetAll(): Promise<void> {
  try {
    session()?.removeItem(TAB_KEY)
  } catch {
    /* storage blocked */
  }
  try {
    await withStore('readwrite', (s) => {
      s.clear()
    })
  } catch {
    /* no IndexedDB */
  }
}

async function dropStale(now: number) {
  await withStore('readwrite', (s) => {
    const req = s.openCursor()
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) return
      const v = cursor.value as { at?: number }
      if (typeof v?.at !== 'number' || now - v.at > STALE_MS) cursor.delete()
      cursor.continue()
    }
  })
}
