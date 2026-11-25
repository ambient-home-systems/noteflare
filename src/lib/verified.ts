/**
 * Which members' keys you've checked (under People → Verify now). Kept on this device only, in
 * localStorage, never sent to the server, and cleared with everything else on sign-out. An entry
 * names the member and the fingerprint you compared, so if their key ever changes it reads as not
 * verified again.
 */
import { useCallback, useSyncExternalStore } from 'react'

const KEY = 'noteflare:verifiedKeys'
const EVENT = 'noteflare:verified-keys'

type Store = Pick<Storage, 'getItem' | 'setItem'>
const entry = (me: string, email: string, fingerprint: string) => `${me.toLowerCase()}|${email.toLowerCase()}|${fingerprint.replace(/\s+/g, '').toUpperCase()}`

function read(store: Store): Set<string> {
  try {
    const list: unknown = JSON.parse(store.getItem(KEY) ?? '[]')
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Whether `me` marked this member's key (as this fingerprint) as verified. */
export function isVerified(me: string, email: string, fingerprint: string, store: Store = localStorage): boolean {
  return read(store).has(entry(me, email, fingerprint))
}

/** Mark (or unmark) this member's key, as this fingerprint, as checked by `me`. */
export function setVerified(me: string, email: string, fingerprint: string, on: boolean, store: Store = localStorage) {
  const all = read(store)
  const e = entry(me, email, fingerprint)
  if (on) all.add(e)
  else all.delete(e)
  // Any older entry for this member goes: a changed key starts over.
  const prefix = `${me.toLowerCase()}|${email.toLowerCase()}|`
  for (const x of [...all]) if (x.startsWith(prefix) && x !== e) all.delete(x)
  try {
    store.setItem(KEY, JSON.stringify([...all]))
  } catch {
    /* storage full or blocked: it stays unverified */
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT))
}

const subscribe = (fn: () => void) => {
  window.addEventListener(EVENT, fn)
  window.addEventListener('storage', fn)
  return () => {
    window.removeEventListener(EVENT, fn)
    window.removeEventListener('storage', fn)
  }
}
const snapshot = () => localStorage.getItem(KEY) ?? ''

/** `verified(email, fingerprint)` for `me`, re-rendering when a key is marked here or in another tab. */
export function useVerifiedKeys(me: string) {
  const raw = useSyncExternalStore(subscribe, snapshot, () => '')
  return useCallback((email: string, fingerprint: string) => isVerified(me, email, fingerprint), [me, raw]) // eslint-disable-line react-hooks/exhaustive-deps
}
