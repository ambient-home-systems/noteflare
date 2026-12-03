import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_MAX_UPLOAD_BYTES, SIGNIN_PRF_SALT, type PasskeyRecord, type SignInStatus, type VaultRecord } from '../../shared/types'
import { api, ApiError, apiErrorCode, NOT_ALLOWED_EVENT, notAllowedEmail, secondFactorMethods, type AppMe } from './api'
import { createLocalStore, localStore } from './sync/localStore'
import { blobCache } from './blobCache'
import { announceOfflineReady, keepOfflineCopy } from './pwa'
import { watchIdle } from './idleLock'
import { offerPasskey, startOnboarding } from './onboarding'
import { AUTO_LOCK_KEY, autoLockMs, readAutoLock, saveAutoLock, type AutoLockMinutes } from './autoLock'
import { forgetAllKeptKeys, forgetKeptKey, keepForReload, markTabLeft, readStayUnlocked, reloadWindowMs, saveStayUnlocked, STAY_UNLOCKED_KEY, takeKeptKey } from './reloadKey'
import {
  createVault,
  derivePassphraseKeys,
  newPasskeySalt,
  newRecoveryCode as wrapForNewCode,
  recoveryAuthKey,
  rewrapVault,
  unlockWithKeys,
  unlockWithPasskey as unwrapWithPasskey,
  unlockWithPassphrase,
  unlockWithPassphraseKeys,
  unlockWithRecovery,
  wrapDekForPasskey,
  WrongSecretError,
  type PassphraseKeys,
} from './crypto'
import { createPasskey, createSignInPasskey, forgetPasskeyHere, getPasskeySecret, passkeysSupported, signInPasskey } from './passkeys'
import { setShareOrigin } from './share'
import { setIosShortcutUrl } from './deployConfig'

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
  const steps: Promise<unknown>[] = [localStore.destroy(), blobCache.destroy(), forgetAllKeptKeys(), import('./sync/spaces').then((m) => m.deleteSpaceStores()), createLocalStore(PROTECTED_DB).destroy()]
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

type Status =
  | 'loading'
  | 'unauthorized'
  | 'not-allowed'
  | 'access-missing'
  | 'error'
  | 'offline-empty'
  | 'setup'
  | 'locked'
  | 'unlocked'
  /** Built-in sign-in, and this browser isn't signed in: one passphrase both signs in and unlocks. */
  | 'signed-out'
  /** Built-in sign-in: an administrator with the setup code (the first one, or one locked out). */
  | 'setup-code'
  /** Built-in sign-in: opened from a link (/join#…), to join or to sign in once. */
  | 'joining'

/** What a link (/join#…) is for: someone new joining, or someone with a vault signing in once. Null: it doesn't work (used, expired, or not a link). */
export type JoinInfo = { email: string; hasVault: boolean } | null

/** What signIn answers when the server wants a second proof on this browser: the ways it takes (`totp`), maybe none. */
export interface NeedsSecondFactor {
  methods: string[]
}

/** Sign-in was refused; `code` is the server's reason (`invalid_credentials`, `invalid_code`, `too_many_attempts`…). */
export class SignInError extends Error {
  constructor(
    readonly code: string,
    /** For `too_many_attempts`: seconds until another try. */
    readonly retryAfter?: number,
  ) {
    super(code)
  }
}

function signInError(e: unknown): unknown {
  const code = apiErrorCode(e)
  if (!code || !(e instanceof ApiError) || ![401, 429].includes(e.status)) return e
  const wait = (e.body as { retryAfter?: unknown } | null)?.retryAfter
  return new SignInError(code, typeof wait === 'number' ? wait : undefined)
}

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
  /** Reloading this tab keeps it unlocked, until the auto-lock time (src/lib/reloadKey.ts). Per device, off by default. */
  stayUnlocked: boolean
  setStayUnlocked(on: boolean): void
  /** Sign out (of NoteFlare, or of Cloudflare Access) and remove everything NoteFlare stored on this device. */
  signOut(): Promise<void>
  /** How this deployment signs people in: Cloudflare Access, or NoteFlare itself (built-in). */
  login: 'access' | 'builtin'
  /**
   * Built-in sign-in with the passphrase: one Argon2id run signs in and unlocks. Resolves with the
   * second proofs the server asks for on a browser the account hasn't used (call again with `code`),
   * or null once signed in and unlocked. Refusals throw SignInError.
   */
  signIn(email: string, passphrase: string, code?: string): Promise<NeedsSecondFactor | null>
  /** Built-in sign-in with the recovery code, then a new passphrase, as Forgot passphrase does. */
  signInWithRecovery(email: string, code: string, newPassphrase: string): Promise<void>
  /**
   * Built-in sign-in with a passkey: one touch signs in and, with the passkey's PRF output, unlocks.
   * Resolves true when unlocked; false when signed in but still locked (the authenticator gave no PRF
   * output): the unlock screen then asks for the passphrase. Refusals throw SignInError.
   */
  signInWithPasskey(): Promise<boolean>
  /** Replace a passkey that only unlocks with one that also signs in (same name), then remove the old one. */
  upgradePasskey(passphrase: string, id: string): Promise<void>
  /** The session ended while the app was open: lock and show the sign-in screen (built-in), or reload (Access). */
  sessionExpired(): void
  /** Which ways to sign in this account has set up (null until known, or in the demo). */
  signInStatus: SignInStatus | null
  /** Read signInStatus again from the server. */
  refreshSignInStatus(): Promise<void>
  /** The passphrase's sign-in key, proving it's you for a change on the server; WrongSecretError if it doesn't unlock. */
  passphraseKey(passphrase: string): Promise<string>
  /** Built-in: nobody has a vault yet (the setup-code screen is the first administrator's). */
  firstRun: boolean
  /** Built-in, first run: ALLOWED_EMAILS names nobody, so nobody can be let in. */
  noAdmins: boolean
  /** Show the setup-code screen (an administrator who is locked out), or go back to signing in. */
  showSetupCode(show: boolean): void
  /**
   * The setup code, for an address in ALLOWED_EMAILS. Resolves 'new' when that address has no vault
   * yet (call bootstrapNew), or 'signed-in' (signed in, locked: the unlock screen follows).
   */
  bootstrap(email: string, code: string): Promise<'new' | 'signed-in'>
  /** The first administrator: create the vault with this passphrase; returns the recovery code (then finishSetup). */
  bootstrapNew(email: string, code: string, passphrase: string): Promise<string>
  /** The link this page was opened with (status 'joining'). */
  joinInfo: JoinInfo
  /** Join with a new passphrase; returns the recovery code (then finishSetup). */
  joinNew(passphrase: string): Promise<string>
  /** A sign-in link: signed in once, then the unlock screen. */
  joinExisting(): Promise<void>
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
  const [login, setLogin] = useState<'access' | 'builtin'>('access')
  const loginRef = useRef<'access' | 'builtin'>('access')
  const [signInStatus, setSignInStatus] = useState<SignInStatus | null>(null)
  const [firstRun, setFirstRun] = useState(false)
  const [noAdmins, setNoAdmins] = useState(false)
  const [joinInfo, setJoinInfo] = useState<JoinInfo>(null)
  /** The token from /join#…, held in memory only: it's gone from the address bar at once. */
  const joinToken = useRef<string | null>(null)
  const record = useRef<VaultRecord | null>(null)

  const setLoginMode = useCallback((mode: 'access' | 'builtin') => {
    loginRef.current = mode
    setLogin(mode)
  }, [])

  /** Keep the vault record (and its passkeys) in memory and on this device for offline unlock. */
  const keepRecord = useCallback(async (next: VaultRecord) => {
    record.current = next
    setPasskeys(next.passkeys ?? [])
    if (next.signIn) setSignInStatus(next.signIn)
    await localStore.setVault(next)
  }, [])

  /** What /api/me says about this person and deployment. */
  const applyMe = useCallback(
    async (me: AppMe) => {
      const cached = await localStore.getMeta()
      // Another account signed in on this browser: its cache must not mix with ours.
      if (cached?.email && cached.email !== me.email) await Promise.all([localStore.clear(), blobCache.clear()])
      setLoginMode(me.login === 'builtin' ? 'builtin' : 'access')
      await localStore.setMeta({ email: me.email, hasVault: me.hasVault, login: me.login === 'builtin' ? 'builtin' : undefined })
      setEmail(me.email)
      setAdmin(!!me.admin)
      setPeopleManaged(!!me.peopleManaged)
      setAttachments(!!me.attachments)
      if (Number.isSafeInteger(me.maxUploadBytes) && me.maxUploadBytes > 0) setMaxUploadBytes(me.maxUploadBytes)
      setShareOrigin(me.shareOrigin)
      setIosShortcutUrl(me.iosShortcutUrl)
    },
    [setLoginMode],
  )

  useEffect(() => {
    if (import.meta.env.VITE_DEMO !== '1') void passkeysSupported().then(setPasskeySupport) // passkeys need the server
  }, [])
  const pendingDek = useRef<CryptoKey | null>(null)

  /** "Stay unlocked when reloading": the key this tab kept before it reloaded, if still in time. */
  const reopenAfterReload = useCallback(async () => {
    if (import.meta.env.VITE_DEMO === '1' || !readStayUnlocked()) return false
    const key = await takeKeptKey(reloadWindowMs(readAutoLock()))
    if (!key) return false
    setDek(key)
    setStatus('unlocked')
    return true
  }, [])

  useEffect(() => {
    ;(async () => {
      const cached = await localStore.getMeta()
      if (cached?.login === 'builtin') setLoginMode('builtin')
      // Opened from a link (built-in sign-in): the token is after #, so it never reached the server.
      // Take it out of the address (and history) at once, then ask what it's for.
      const link = import.meta.env.VITE_DEMO !== '1' && location.pathname === '/join' ? /^#([A-Za-z0-9_-]{43})$/.exec(location.hash) : null
      if (location.pathname === '/join' && import.meta.env.VITE_DEMO !== '1') {
        history.replaceState(null, '', '/join')
        setLoginMode('builtin')
        joinToken.current = link?.[1] ?? null
        const info = joinToken.current ? await api.inviteCheck(joinToken.current).catch(() => null) : null
        setJoinInfo(info)
        if (info) setEmail(info.email)
        return setStatus('joining')
      }
      try {
        const me = await api.me()
        await applyMe(me)
        if (!me.hasVault) return setStatus('setup')
        await keepRecord(await api.getVault())
        // The demo opens unlocked; its passphrase is shown in the banner for Lock / unlock.
        if (import.meta.env.VITE_DEMO === '1' && record.current) {
          const { DEMO_PASSPHRASE } = await import('./demo')
          setDek(await unlockWithPassphrase(record.current, DEMO_PASSPHRASE))
          return setStatus('unlocked')
        }
        if (await reopenAfterReload()) return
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
          const { reason, login: mode } = (e.body as { reason?: string; login?: string } | null) ?? {}
          // Built-in sign-in: the address this browser used last, ready for the passphrase.
          if (mode === 'builtin') {
            setLoginMode('builtin')
            await localStore.setMeta({ login: 'builtin' })
            setEmail(cached?.email || null)
            const b = e.body as { firstRun?: boolean; noAdmins?: boolean } | null
            // Nobody has a vault yet: the first administrator comes in with the setup code.
            if (b?.firstRun) {
              setFirstRun(true)
              setNoAdmins(!!b.noAdmins)
              return setStatus('setup-code')
            }
            return setStatus('signed-out')
          }
          if (reason !== 'access_not_set_up') return setStatus('unauthorized')
          // AUTH_MODE "access" with no Access application yet: point to the guide.
          return setStatus('access-missing')
        }
        // No connection: unlock from the wrapped keys kept on this device.
        const vault = await localStore.getVault()
        if (cached?.email && vault) {
          record.current = vault
          setPasskeys(vault.passkeys ?? [])
          setEmail(cached.email)
          setOffline(true)
          if (await reopenAfterReload()) return
          setStatus('locked')
        } else {
          setStatus('offline-empty')
        }
      }
    })()
  }, [keepRecord, applyMe, setLoginMode, reopenAfterReload])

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
  // Stay unlocked when reloading (src/lib/reloadKey.ts): kept while unlocked, forgotten once locked or
  // signed out, or when the choice is turned off. "loading" is left alone: that's a reload finding it.
  const [stayUnlocked, setStayUnlockedState] = useState(readStayUnlocked)
  const setStayUnlocked = useCallback((on: boolean) => setStayUnlockedState(saveStayUnlocked(on)), [])
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === STAY_UNLOCKED_KEY && setStayUnlockedState(readStayUnlocked())
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  useEffect(() => {
    if (status === 'loading') return
    if (status === 'unlocked' && dek && stayUnlocked && !import.meta.env.VITE_DEMO) {
      void keepForReload(dek).catch(() => {})
      window.addEventListener('pagehide', markTabLeft)
      return () => window.removeEventListener('pagehide', markTabLeft)
    }
    void forgetKeptKey()
  }, [status, dek, stayUnlocked])
  // "Now opens offline" waits for the first unlock instead of showing over the passphrase screen.
  useEffect(() => {
    if (status === 'unlocked') announceOfflineReady()
  }, [status])

  const setup = useCallback(async (passphrase: string) => {
    const created = await createVault(passphrase)
    const { version } = await api.putVault(created.record, { authKey: created.authKey, recoveryAuthKey: created.recoveryAuthKey })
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

  /**
   * An account made before sign-in keys, or a browser not yet trusted for it: save the passphrase's
   * sign-in key (and trust this browser), unasked. In both modes: that's how accounts get ready for
   * built-in sign-in while still behind Access. Best effort; it never stands in the way of unlocking.
   */
  const saveSignInKey = useCallback(
    (authKey: string) => {
      const rec = record.current
      if (import.meta.env.VITE_DEMO === '1' || offline || !rec?.signIn || (rec.signIn.passphrase && rec.signIn.device)) return
      void api
        .saveVerifier({ authKey, currentAuthKey: authKey })
        .then((status) => keepRecord({ ...rec, signIn: status }))
        .catch(() => {})
    },
    [offline, keepRecord],
  )

  const unlock = useCallback(async (passphrase: string) => {
    if (!record.current) record.current = await api.getVault()
    const { dek: key, authKey } = await unlockWithPassphraseKeys(record.current, passphrase)
    saveSignInKey(authKey)
    keepOfflineCopy()
    // No View Transition here: with a board of notes it crashed Chromium's tab (UX-01). The cards'
    // own CSS reveal plays instead.
    setDek(key)
    setStatus('unlocked')
  }, [saveSignInKey])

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
      const { dek: copy, authKey } = await unlockWithPassphraseKeys(latest, passphrase, true)
      // A passkey that also signs in: the server's challenge, verified when it's saved, with the one
      // PRF input every sign-in passkey shares. A server not ready for it (migration 0020 not applied)
      // gets one that only unlocks, as before.
      const options = await api.passkeyOptions().catch((e) => {
        if (e instanceof ApiError && (e.status === 503 || e.status === 404)) return null
        throw e
      })
      let added: PasskeyRecord
      if (options) {
        const { id, prf, registration } = await createSignInPasskey(options, SIGNIN_PRF_SALT)
        const wrappedDek = await wrapDekForPasskey(copy, prf, id)
        await unwrapWithPasskey(wrappedDek, prf, id) // prove the new copy unwraps before saving it
        // The passphrase's sign-in key proves it's the owner adding a way in, not just a session.
        added = await api.addPasskey({ id, name, salt: SIGNIN_PRF_SALT, wrappedDek, registration, currentAuthKey: authKey })
      } else {
        const salt = newPasskeySalt()
        const { id, prf } = await createPasskey(email ?? 'NoteFlare', salt)
        const wrappedDek = await wrapDekForPasskey(copy, prf, id)
        await unwrapWithPasskey(wrappedDek, prf, id)
        added = await api.addPasskey({ id, name, salt, wrappedDek })
      }
      await keepRecord({ ...latest, passkeys: [...(latest.passkeys ?? []).filter((p) => p.id !== added.id), added] })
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
      const { version } = await api.putVault(res.record, { ...res.proof, authKey: res.authKey })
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
      const { version } = await api.putVault(res.record, { currentAuthKey: res.authKey, recoveryAuthKey: res.recoveryAuthKey })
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
      location.replace(loginRef.current === 'builtin' ? '/' : '/cdn-cgi/access/logout')
    }
    return () => channel.close()
  }, [])

  const signOut = useCallback(async () => {
    setDek(null)
    pendingDek.current = null
    record.current = null
    const builtin = loginRef.current === 'builtin'
    // Built-in: end this session on the server first (best effort: offline, it ends on its own).
    if (builtin && import.meta.env.VITE_DEMO !== '1') await api.endSession().catch(() => {})
    await wipeDevice()
    location.replace(builtin ? '/' : '/cdn-cgi/access/logout')
  }, [])

  // ---------------------------------------------------------------- built-in sign-in

  /** Keys derived for a sign-in still waiting for its second proof, so the code needs no second Argon2id run. */
  const pending = useRef<{ email: string; passphrase: string; keys: PassphraseKeys } | null>(null)

  /** Signed in: who it is, this browser's copy of the vault, and the deployment's settings. */
  const enterSession = useCallback(
    async (rec: VaultRecord) => {
      await applyMe(await api.me())
      await keepRecord(rec)
      await localStore.setMeta({ hasVault: true })
      setOffline(false)
      keepOfflineCopy()
    },
    [applyMe, keepRecord],
  )

  const signIn = useCallback(
    async (emailIn: string, passphrase: string, code?: string): Promise<NeedsSecondFactor | null> => {
      const address = emailIn.trim().toLowerCase()
      let held = pending.current?.email === address && pending.current.passphrase === passphrase ? pending.current : null
      // This browser's copy of the vault, when it is this address's, has the KDF settings: no need to ask.
      const cached = await localStore.getMeta()
      const local = cached?.email === address ? await localStore.getVault() : null
      const derive = async (kdfFromServer: boolean) => {
        const kdf = kdfFromServer || !local ? (await api.prelogin(address)).kdf : local.kdf
        // derivePassphraseKeys checks the settings against the safe bounds before deriving.
        held = { email: address, passphrase, keys: await derivePassphraseKeys(passphrase, kdf) }
        pending.current = held
        return held
      }
      if (!held) held = await derive(false)
      let rec: VaultRecord
      try {
        try {
          rec = await api.login(address, held.keys.authKey, code)
        } catch (e) {
          // The copy here may be older than a passphrase change made elsewhere: ask the server once.
          if (!local || apiErrorCode(e) !== 'invalid_credentials' || held.keys.kdf.salt !== local.kdf.salt) throw e
          const fresh = await derive(true)
          if (fresh.keys.kdf.salt === local.kdf.salt) throw e
          rec = await api.login(address, fresh.keys.authKey, code)
        }
      } catch (e) {
        const methods = secondFactorMethods(e)
        if (methods) return { methods }
        throw signInError(e)
      }
      const keys = held.keys
      pending.current = null
      const key = (await unlockWithKeys(rec, keys)) ?? (await unlockWithPassphrase(rec, passphrase))
      await enterSession(rec)
      setDek(key)
      setStatus('unlocked')
      return null
    },
    [enterSession],
  )

  const signInWithRecovery = useCallback(
    async (emailIn: string, code: string, newPassphrase: string) => {
      const address = emailIn.trim().toLowerCase()
      let rec: VaultRecord
      try {
        rec = await api.recover(address, await recoveryAuthKey(code))
      } catch (e) {
        throw signInError(e)
      }
      await unlockWithRecovery(rec, code) // the code opens this record before anything changes
      await enterSession(rec)
      const key = await saveRewrap({ recoveryCode: code }, newPassphrase)
      setDek(key)
      setStatus('unlocked')
    },
    [enterSession, saveRewrap],
  )

  const signInWithPasskey = useCallback(async () => {
    const options = await api.passkeySignInOptions()
    const { id, assertion, prf } = await signInPasskey(options, SIGNIN_PRF_SALT)
    let rec: VaultRecord
    try {
      rec = await api.passkeySignIn(assertion)
    } catch (e) {
      throw signInError(e)
    }
    await enterSession(rec)
    const pk = rec.passkeys?.find((p) => p.id === id)
    if (prf && pk) {
      try {
        const key = await unwrapWithPasskey(pk.wrappedDek, prf, id)
        setDek(key)
        setStatus('unlocked')
        return true
      } catch {
        /* this passkey's copy doesn't open: signed in, the passphrase unlocks */
      }
    }
    setStatus('locked')
    return false
  }, [enterSession])

  const upgradePasskey = useCallback(
    async (passphrase: string, id: string) => {
      const old = record.current?.passkeys?.find((p) => p.id === id)
      await addPasskey(passphrase, old?.name ?? 'Passkey')
      await removePasskey(id)
      await forgetPasskeyHere(id)
    },
    [addPasskey, removePasskey],
  )

  /** Created in this browser by the first administrator or someone joining: kept until the recovery code is saved. */
  const startNewAccount = useCallback((dek: CryptoKey) => {
    startOnboarding()
    offerPasskey()
    pendingDek.current = dek
  }, [])

  const showSetupCode = useCallback((show: boolean) => setStatus(show ? 'setup-code' : 'signed-out'), [])

  const bootstrap = useCallback(
    async (emailIn: string, code: string): Promise<'new' | 'signed-in'> => {
      let rec: VaultRecord
      try {
        rec = await api.bootstrap(emailIn.trim().toLowerCase(), code.trim())
      } catch (e) {
        if (apiErrorCode(e) === 'vault_required') return 'new'
        throw signInError(e)
      }
      await enterSession(rec)
      setStatus('locked')
      return 'signed-in'
    },
    [enterSession],
  )

  const bootstrapNew = useCallback(
    async (emailIn: string, code: string, passphrase: string) => {
      const created = await createVault(passphrase)
      let rec: VaultRecord
      try {
        rec = await api.bootstrap(emailIn.trim().toLowerCase(), code.trim(), { vault: created.record, authKey: created.authKey, recoveryAuthKey: created.recoveryAuthKey })
      } catch (e) {
        throw signInError(e)
      }
      await enterSession(rec)
      setFirstRun(false)
      startNewAccount(created.dek)
      return created.recoveryCode
    },
    [enterSession, startNewAccount],
  )

  const joinNew = useCallback(
    async (passphrase: string) => {
      if (!joinToken.current) throw new SignInError('invalid_link')
      const created = await createVault(passphrase)
      let rec: VaultRecord
      try {
        rec = await api.inviteRedeem(joinToken.current, { vault: created.record, authKey: created.authKey, recoveryAuthKey: created.recoveryAuthKey })
      } catch (e) {
        throw apiErrorCode(e) === 'invalid_link' ? new SignInError('invalid_link') : e
      }
      joinToken.current = null
      history.replaceState(null, '', '/')
      await enterSession(rec)
      startNewAccount(created.dek)
      return created.recoveryCode
    },
    [enterSession, startNewAccount],
  )

  const joinExisting = useCallback(async () => {
    if (!joinToken.current) throw new SignInError('invalid_link')
    let rec: VaultRecord
    try {
      rec = await api.inviteRedeem(joinToken.current)
    } catch (e) {
      throw apiErrorCode(e) === 'invalid_link' ? new SignInError('invalid_link') : e
    }
    joinToken.current = null
    history.replaceState(null, '', '/')
    await enterSession(rec)
    setStatus('locked')
  }, [enterSession])

  const sessionExpired = useCallback(() => {
    if (loginRef.current !== 'builtin') return location.assign('/') // Access signs in again on the way back
    setDek(null)
    pendingDek.current = null
    setStatus('signed-out')
  }, [])

  const refreshSignInStatus = useCallback(async () => {
    if (import.meta.env.VITE_DEMO === '1') return
    await keepRecord(await api.getVault())
  }, [keepRecord])

  const passphraseKey = useCallback(async (passphrase: string) => {
    const rec = record.current ?? (await api.getVault())
    return (await unlockWithPassphraseKeys(rec, passphrase)).authKey
  }, [])

  return (
    <VaultContext.Provider
      value={{
        status,
        email,
        admin,
        peopleManaged,
        offline,
        attachments,
        maxUploadBytes,
        dek,
        setup,
        finishSetup,
        unlock,
        passkeySupport,
        passkeys,
        unlockWithPasskey,
        addPasskey,
        removePasskey,
        recover,
        changePassphrase,
        newRecoveryCode,
        verify,
        lock,
        autoLock,
        setAutoLock,
        stayUnlocked,
        setStayUnlocked,
        signOut,
        login,
        signIn,
        signInWithRecovery,
        signInWithPasskey,
        upgradePasskey,
        sessionExpired,
        signInStatus,
        refreshSignInStatus,
        passphraseKey,
        firstRun,
        noAdmins,
        showSetupCode,
        bootstrap,
        bootstrapNew,
        joinInfo,
        joinNew,
        joinExisting,
      }}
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
