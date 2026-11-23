/**
 * Your identity key (packages/client/src/keys.ts), set up once per account: the first unlock
 * that reaches the server makes the key pair, wraps its private half with your data key and
 * publishes it. Later unlocks fetch it and open it. The private key stays in memory, like the
 * data key, and goes when the notebook locks. Shared notebooks need it; nothing else does.
 */
import { createContext, useContext, useEffect, useState } from 'react'
import { api, ApiError } from './api'
import { createIdentity, fingerprint, openIdentity } from './crypto'

export type IdentityState =
  | { status: 'loading' }
  | { status: 'ready'; publicKey: string; fingerprint: string; privateKey: CryptoKey }
  /** Offline, the demo, or the server refused: shared notebooks wait. */
  | { status: 'unavailable'; reason: 'offline' | 'demo' | 'failed' }

export interface IdentityDeps {
  getMyKey: typeof api.getMyKey
  putMyKey: typeof api.putMyKey
}

/** Open your identity key, making and publishing it the first time. Exported for tests. */
export async function loadIdentity(dek: CryptoKey, deps: IdentityDeps = { getMyKey: api.getMyKey, putMyKey: api.putMyKey }): Promise<IdentityState> {
  try {
    let mine = await deps.getMyKey().catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 404) return null
      throw err
    })
    let privateKey: CryptoKey
    if (!mine) {
      const made = await createIdentity(dek)
      try {
        mine = await deps.putMyKey({ publicKey: made.publicKey, wrappedPrivate: made.wrappedPrivate })
        privateKey = made.privateKey
      } catch (err) {
        // Another device published one first: use that.
        if (!(err instanceof ApiError && err.status === 409)) throw err
        mine = await deps.getMyKey()
        privateKey = await openIdentity(dek, mine.wrappedPrivate)
      }
    } else {
      privateKey = await openIdentity(dek, mine.wrappedPrivate)
    }
    return { status: 'ready', publicKey: mine.publicKey, fingerprint: await fingerprint(mine.publicKey), privateKey }
  } catch (err) {
    return { status: 'unavailable', reason: err instanceof TypeError ? 'offline' : 'failed' }
  }
}

/** Your identity while the notebook is unlocked. */
export function useIdentitySetup(dek: CryptoKey | null): IdentityState {
  const [state, setState] = useState<IdentityState>({ status: 'loading' })
  useEffect(() => {
    if (!dek) return setState({ status: 'loading' })
    if (import.meta.env.VITE_DEMO === '1') return setState({ status: 'unavailable', reason: 'demo' })
    let live = true
    const load = () => void loadIdentity(dek).then((s) => live && setState(s))
    load()
    // Unlocked offline: set it up once the connection is back.
    const retry = () => setState((s) => (s.status === 'unavailable' && s.reason === 'offline' ? (load(), { status: 'loading' }) : s))
    window.addEventListener('online', retry)
    return () => {
      live = false
      window.removeEventListener('online', retry)
    }
  }, [dek])
  return state
}

export const IdentityContext = createContext<IdentityState>({ status: 'loading' })
export const useIdentity = () => useContext(IdentityContext)
