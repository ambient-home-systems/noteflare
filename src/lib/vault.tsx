import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_MAX_UPLOAD_BYTES, type PasskeyRecord, type VaultRecord } from '../../shared/types'
import { api, ApiError, NOT_ALLOWED_EVENT, notAllowedEmail } from './api'
import { createLocalStore, localStore } from './sync/localStore'
import { blobCache } from './blobCache'
import { announceOfflineReady, keepOfflineCopy } from './pwa'
import { watchIdle } from './idleLock'
import { offerPasskey, startOnboarding } from './onboarding'
import { AUTO_LOCK_KEY, autoLockMs, readAutoLock, saveAutoLock, type AutoLockMinutes } from './autoLock'
import { createVault, newPasskeySalt, newRecoveryCode as wrapForNewCode, rewrapVault, unlockWithPasskey as unwrapWithPasskey, unlockWithPassphrase, unlockWithRecovery, wrapDekForPasskey, WrongSecretError } from './crypto'
import { createPasskey, getPasskeySecret, passkeysSupported } from './passkeys'
import { setShareOrigin } from './share'
import { setIosShortcutUrl } from './bookmarks'
import { deleteSpaceStores } from './sync/spaces'

/** The on-device database of protected notes (protected.tsx). */
export const PROTECTED_DB = 'noteflare-protected'

const SIGN_OUT_CHANNEL = 'noteflare:sign-out'

/**
 * Remove everything NoteFlare keeps on this device: the encrypted notes, the
 * unsynced changes, the wrapped keys and the encrypted images (IndexedDB), settings (localStorage),
 * the saved app (Cache Storage and the service worker). Other open tabs are told
 * to sign out. Each step is best-effort so sign-out always finishes.
 */
async function wipeDevice() {
  // Shared notebooks have a database each on this device, and protected notes one of their own; they go too.
  const steps: Promise<unknown>[] = [localStore.destroy(), blobCache.destroy(), deleteSpaceStores(), createLocalStore(PROTECTED_DB).destroy()]
  try {
    const channel = new BroadcastChannel(SIGN_OUT_CHANNEL)
    channel.postMessage('sign-out')
    channel.close()
  } catch {
    /* no BroadcastChannel */
  }
  try {
    localStorage.clear()
    sessionStorage.clear()
  } catch {
    /* storage blocked */
  }
  if ('caches' in self) steps.push(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))))
  // The browser's HTTP cache can't be emptied from script; this response asks the browser to do it
  // (Clear-Site-Data). It matters for attachments downloaded before they stopped being cached.
  if (import.meta.env.VITE_DEMO !== '1') steps.push(fetch('/api/signout', { method: 'POST', credentials: 'same-origin' }))
  if ('serviceWorker' in navigator)
    steps.push(navigator.serviceWorker.getRegistrations().then((regs) => Promise.all(regs.map((r) => r.unregister()))))
  await Promise.allSettled(steps)
}

type Status = 'loading' | 'unauthorized' | 'not-allowed' | 'access-missing' | 'access-setup' | 'error' | 'offline-empty' | 'setup' | 'locked' | 'unlocked'

interface VaultState {
  status: Status
  email: string | null
  /** An administrator of this deployment (ALLOWED_EMAILS): manages Settings → People. */
  admin: boolean
  /** Someone manages who may use NoteFlare (ALLOWED_EMAILS is set); without, everyone Access lets in may. */
  peopleManaged: boolean
  /** Started without reaching the server; running from the copy on this device. */
  offline: boolean
  /** This deployment can store encrypted attachments. Unknown (false) while offline. */
  attachments: boolean
  /** Largest file this deployment takes (MAX_UPLOAD_MB), before encryption. */
  maxUploadBytes: number
  dek: CryptoKey | null
  /** Create a vault and return the recovery code for the user to store. */
  setup(passphrase: string): Promise<string>
  /** Call once the user confirms they saved the recovery code. */
  finishSetup(): void
  unlock(passphrase: string): Promise<void>
  /** This browser can unlock with a passkey (WebAuthn PRF). */
  passkeySupport: boolean
  /** Passkeys that can unlock this vault. */
  passkeys: PasskeyRecord[]
  unlockWithPasskey(): Promise<void>
  /** Create a passkey on this device; the passphrase proves it's the owner and unwraps the key to copy. */
  addPasskey(passphrase: string, name: string): Promise<void>
  removePasskey(id: string): Promise<void>
  recover(code: string, newPassphrase: string): Promise<void>
  changePassphrase(current: string, next: string): Promise<void>
  /**
   * Replace the recovery code: the passphrase proves it's you, a new code wraps the data key and is
   * saved over the old one, which stops working. Returns the new code for the person to store.
   */
  newRecoveryCode(passphrase: string): Promise<string>
  /**
   * Prove it's you again while unlocked (to open protected notes): your passphrase, or with no
   * argument one of your passkeys. Resolves when it matches; throws WrongSecretError (or the
   * passkey errors) when it doesn't. Changes nothing.
   */
  verify(passphrase?: string): Promise<void>
  lock(): void
  /** Minutes without activity before the notebook locks, on this device (Settings → Security). */
  autoLock: AutoLockMinutes
  setAutoLock(minutes: AutoLockMinutes): void
  /** Sign out of Cloudflare Access and remove everything NoteFlare stored on this device. */
  signOut(): Promise<void>
}

const VaultContext = createContext<VaultState | null>(null)

export function VaultProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [email, setEmail] = useState<string | null>(null)
  const [admin, setAdmin] = useState(false)
  const [peopleManaged, setPeopleManaged] = useState(false)
  const [offline, setOffline] = useState(false)
  const [attachments, setAttachments] = useState(false)
  const [maxUploadBytes, setMaxUploadBytes] = useState(DEFAULT_MAX_UPLOAD_BYTES)
  const [dek, setDek] = useState<CryptoKey | null>(null)
  const [passkeySupport, setPasskeySupport] = useState(false)
  const [passkeys, setPasskeys] = useState<PasskeyRecord[]>([])
  const record = useRef<VaultRecord | null>(null)

  /** Keep the vault record (and its passkeys) in memory and on this device for offline unlock. */
  const keepRecord = useCallback(async (next: VaultRecord) => {
    record.current = next
    setPasskeys(next.passkeys ?? [])
    await localStore.setVault(next)
  }, [])

  useEffect(() => {
    if (import.meta.env.VITE_DEMO !== '1') void passkeysSupported().then(setPasskeySupport) // passkeys need the server
  }, [])
  const pendingDek = useRef<CryptoKey | null>(null)

  useEffect(() => {
    ;(async () => {
      const cached = await localStore.getMeta()
      try {
        const me = await api.me()
        // Another account signed in on this browser: its cache must not mix with ours.
        if (cached?.email && cached.email !== me.email) await Promise.all([localStore.clear(), blobCache.clear()])
        await localStore.setMeta({ email: me.email, hasVault: me.hasVault })
        setEmail(me.email)
        setAdmin(!!me.admin)
        setPeopleManaged(!!me.peopleManaged)
        setAttachments(!!me.attachments)
        if (Number.isSafeInteger(me.maxUploadBytes) && me.maxUploadBytes > 0) setMaxUploadBytes(me.maxUploadBytes)
        setShareOrigin(me.shareOrigin)
        setIosShortcutUrl(me.iosShortcutUrl)
        if (!me.hasVault) return setStatus('setup')
        await keepRecord(await api.getVault())
        // The demo opens unlocked; its passphrase is shown in the banner for Lock / unlock.
        if (import.meta.env.VITE_DEMO === '1' && record.current) {
          const { DEMO_PASSPHRASE } = await import('./demo')
          setDek(await unlockWithPassphrase(record.current, DEMO_PASSPHRASE))
          return setStatus('unlocked')
        }
        setStatus('locked')
      } catch (e) {
        if (e instanceof ApiError) {
          // Signed in, but not on this NoteFlare's list: a calm screen, not a "sign in again" loop.
          const refused = e.status === 403 ? notAllowedEmail(e.body) : null
          if (refused) {
            setEmail(refused)
            return setStatus('not-allowed')
          }
          if (e.status !== 401) return setStatus('error')
          const { reason, setup } = (e.body as { reason?: string; setup?: boolean } | null) ?? {}
          if (reason !== 'access_not_set_up') return setStatus('unauthorized')
          return setStatus(setup ? 'access-setup' : 'access-missing')
        }
        // No connection: unlock from the wrapped keys kept on this device.
        const vault = await localStore.getVault()
        if (cached?.email && vault) {
          record.current = vault
          setPasskeys(vault.passkeys ?? [])
          setEmail(cached.email)
          setOffline(true)
          setStatus('locked')
        } else {
          setStatus('offline-empty')
        }
      }
    })()
  }, [keepRecord])

  // Removed from the list while the app is open: every request now says so. Drop the key and say why.
  useEffect(() => {
    const onRefused = (e: Event) => {
      setDek(null)
      pendingDek.current = null
      setEmail((e as CustomEvent<string>).detail)
      setStatus('not-allowed')
    }
    window.addEventListener(NOT_ALLOWED_EVENT, onRefused)
    return () => window.removeEventListener(NOT_ALLOWED_EVENT, onRefused)
  }, [])

  const lock = useCallback(() => {
    setDek(null)
    pendingDek.current = null
    setStatus((s) => (s === 'unlocked' ? 'locked' : s))
  }, [])

  // Auto-lock when idle, after the time chosen on this device; a change in another tab applies here too.
  const [autoLock, setAutoLockState] = useState(readAutoLock)
  const setAutoLock = useCallback((minutes: AutoLockMinutes) => setAutoLockState(saveAutoLock(minutes)), [])
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === AUTO_LOCK_KEY && setAutoLockState(readAutoLock())
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  useEffect(() => {
    // 0: "Only when I close the app": no idle lock (closing or reloading still locks).
    if (status !== 'unlocked' || autoLock === 0) return
    return watchIdle(autoLockMs(autoLock), lock)
  }, [status, lock, autoLock])
  // "Now opens offline" waits for the first unlock instead of showing over the passphrase screen.
  useEffect(() => {
    if (status === 'unlocked') announceOfflineReady()
  }, [status])

  const setup = useCallback(async (passphrase: string) => {
    const created = await createVault(passphrase)
    const { version } = await api.putVault(created.record)
    record.current = { ...created.record, version }
    await localStore.setVault(record.current)
    await localStore.setMeta({ hasVault: true })
    startOnboarding() // a new setup: the board offers a short "Get started" list
    offerPasskey() // and, where passkeys work, a card to set one up
    keepOfflineCopy()
    pendingDek.current = created.dek
    return created.recoveryCode
  }, [])

  const finishSetup = useCallback(() => {
    if (!pendingDek.current) return
    const key = pendingDek.current
    pendingDek.current = null
    // No View Transition here: with a board of notes it crashed Chromium's tab (UX-01). The cards'
    // own CSS reveal plays instead.
    setDek(key)
    setStatus('unlocked')
  }, [])

  const unlock = useCallback(async (passphrase: string) => {
    if (!record.current) record.current = await api.getVault()
    const key = await unlockWithPassphrase(record.current, passphrase)
    keepOfflineCopy()
    // No View Transition here: with a board of notes it crashed Chromium's tab (UX-01). The cards'
    // own CSS reveal plays instead.
    setDek(key)
    setStatus('unlocked')
  }, [])

  const unlockWithPasskey = useCallback(async () => {
    const list = record.current?.passkeys ?? []
    const { id, prf } = await getPasskeySecret(list)
    const pk = list.find((p) => p.id === id)
    if (!pk) throw new WrongSecretError()
    const key = await unwrapWithPasskey(pk.wrappedDek, prf, id)
    keepOfflineCopy()
    // No View Transition here: with a board of notes it crashed Chromium's tab (UX-01). The cards'
    // own CSS reveal plays instead.
    setDek(key)
    setStatus('unlocked')
  }, [])

  const verify = useCallback(async (passphrase?: string) => {
    if (passphrase === undefined) {
      const list = record.current?.passkeys ?? []
      const { id, prf } = await getPasskeySecret(list)
      const pk = list.find((p) => p.id === id)
      if (!pk) throw new WrongSecretError()
      await unwrapWithPasskey(pk.wrappedDek, prf, id)
      return
    }
    // The copy on this device works offline; it's the one this session unlocked with.
    const rec = record.current ?? (await localStore.getVault()) ?? (await api.getVault())
    await unlockWithPassphrase(rec, passphrase)
  }, [])

  const addPasskey = useCallback(
    async (passphrase: string, name: string) => {
      const latest = await api.getVault()
      // Check the passphrase before creating anything on the device.
      const copy = await unlockWithPassphrase(latest, passphrase, true)
      const salt = newPasskeySalt()
      const { id, prf } = await createPasskey(email ?? 'NoteFlare', salt)
      const wrappedDek = await wrapDekForPasskey(copy, prf, id)
      // Prove the new copy unwraps before saving it.
      await unwrapWithPasskey(wrappedDek, prf, id)
      const added = await api.addPasskey({ id, name, salt, wrappedDek })
      await keepRecord({ ...latest, passkeys: [...(latest.passkeys ?? []).filter((p) => p.id !== id), added] })
    },
    [email, keepRecord],
  )

  const removePasskey = useCallback(
    async (id: string) => {
      await api.removePasskey(id).catch((e) => {
        if (!(e instanceof ApiError && e.status === 404)) throw e // already gone: fine
      })
      const cur = record.current ?? (await api.getVault())
      await keepRecord({ ...cur, passkeys: (cur.passkeys ?? []).filter((p) => p.id !== id) })
    },
    [keepRecord],
  )

  const saveRewrap = useCallback(
    async (secret: { passphrase: string } | { recoveryCode: string }, next: string) => {
      record.current = await api.getVault() // always start from the latest copy before overwriting
      const res = await rewrapVault(record.current, secret, next)
      const { version } = await api.putVault(res.record)
      // The data key is unchanged, so every passkey keeps working.
      await keepRecord({ ...res.record, version })
      return res.dek
    },
    [keepRecord],
  )

  const recover = useCallback(
    async (code: string, newPassphrase: string) => {
      if (!record.current) record.current = await api.getVault()
      await unlockWithRecovery(record.current, code) // check the code first
      const key = await saveRewrap({ recoveryCode: code }, newPassphrase)
      setDek(key)
      setStatus('unlocked')
    },
    [saveRewrap],
  )

  const changePassphrase = useCallback(
    async (current: string, next: string) => {
      setDek(await saveRewrap({ passphrase: current }, next))
    },
    [saveRewrap],
  )

  const newRecoveryCode = useCallback(
    async (passphrase: string) => {
      const latest = await api.getVault() // always start from the latest copy before overwriting
      const res = await wrapForNewCode(latest, passphrase)
      // Prove the new code opens the vault before the old one is replaced.
      await unlockWithRecovery(res.record, res.recoveryCode)
      const { version } = await api.putVault(res.record)
      await keepRecord({ ...res.record, version })
      return res.recoveryCode
    },
    [keepRecord],
  )

  // Another tab signed out: drop the key and leave too.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(SIGN_OUT_CHANNEL)
    channel.onmessage = () => {
      setDek(null)
      pendingDek.current = null
      record.current = null
      location.replace('/cdn-cgi/access/logout')
    }
    return () => channel.close()
  }, [])

  const signOut = useCallback(async () => {
    setDek(null)
    pendingDek.current = null
    record.current = null
    await wipeDevice()
    location.replace('/cdn-cgi/access/logout')
  }, [])

  return (
    <VaultContext.Provider
      value={{ status, email, admin, peopleManaged, offline, attachments, maxUploadBytes, dek, setup, finishSetup, unlock, passkeySupport, passkeys, unlockWithPasskey, addPasskey, removePasskey, recover, changePassphrase, newRecoveryCode, verify, lock, autoLock, setAutoLock, signOut }}
    >
      {children}
    </VaultContext.Provider>
  )
}

export function useVault() {
  const ctx = useContext(VaultContext)
  if (!ctx) throw new Error('useVault must be used inside <VaultProvider>')
  return ctx
}
