/**
 * Protected notes: your own notes, kept apart. They have their own table on the server
 * (`/api/protected`, never served to API tokens) and their own database on this device, and are
 * encrypted with your data key under the additional data `protected:<id>`, so a row can't pass
 * for one of your notes or the other way round.
 *
 * The board shows them only after you prove it's you again (your passphrase or a passkey,
 * vault.verify). Until then nothing is fetched or decrypted. They lock again when you leave
 * Protected, after five minutes without activity, after a minute in the background, and with
 * the app. What this guards against: someone using your unlocked app. Not someone who can run
 * code in it: the key that opens them is the one already in memory.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { readProtectedLock } from './autoLock'
import { toast } from 'sonner'
import { api } from './api'
import { decryptPayload, encryptNote, encryptPayload } from './crypto'
import { deleteAttachments, itemBlobIds } from './attachments'
import { closedActions, EMPTY_SNAPSHOT, useStoreShape, type NotesStore } from './notes'
import { toPayload, type Note } from './noteModel'
import { NoteSync, type NoteCipher, type SyncApi } from './sync/engine'
import { createLocalStore } from './sync/localStore'
import type { ParsedNote } from './importMarkdown'
import { watchIdle } from './idleLock'
import { PROTECTED_DB } from './vault'
import type { EncryptedNote } from '../../shared/types'
import { t } from '../i18n'
import { noteHref } from './noteLinks'

/** The board's notebook id for Protected (shared notebooks have UUIDs). */
export const PROTECTED = 'protected'
/** Protected locks after this long without activity... */
/** The default; the choice per device is in src/lib/autoLock.ts (readProtectedLock). */
export const PROTECTED_IDLE_MS = 5 * 60_000
/** ...or after this long in the background (a file picker or a share sheet takes less). */
export const PROTECTED_HIDDEN_MS = 60_000
const RETRY_MS = 5_000

const aad = (id: string) => `protected:${id}`

export const protectedCipher = (dek: CryptoKey): NoteCipher => ({
  encrypt: (id, payload) => encryptPayload(dek, aad(id), payload),
  decrypt: (id, ciphertext, iv) => decryptPayload(dek, aad(id), ciphertext, iv),
})

export const protectedApi: SyncApi = {
  listNotes: (since, page) => api.listProtected(since, page),
  noteIndex: () => api.protectedIndex(),
  getNote: (id) => api.getProtected(id),
  putNote: (id, body) => api.putProtected(id, body),
  deleteNote: (id) => api.deleteProtected(id),
  createNotes: (notes) => api.createProtected(notes),
}

/**
 * Move a note between your notes and Protected. The server does it in one step (it can't end up
 * on both sides, or neither); `note` must be the copy the server has (no unsent changes).
 */
export async function moveOnServer(dek: CryptoKey, note: Note, to: 'protected' | 'notes'): Promise<EncryptedNote> {
  const payload = toPayload(note)
  const { ciphertext, iv } = to === 'protected' ? await encryptPayload(dek, aad(note.id), payload) : await encryptNote(dek, note.id, payload)
  return api.moveNote({ id: note.id, to, baseVersion: note.version, ciphertext, iv })
}

/** Protected notes for a backup, still encrypted: from the server, or this device's copy when offline. */
export async function protectedBackupRows(): Promise<EncryptedNote[]> {
  const rows = await api.listProtected(0).catch(() => createLocalStore(PROTECTED_DB).allNotes())
  return rows.filter((r) => !r.trashedAt)
}

/** Decrypt a backup's protected notes for restoring them into Protected. */
export async function decryptProtectedRows(rows: EncryptedNote[], dek: CryptoKey): Promise<{ notes: ParsedNote[]; failed: number }> {
  const notes: ParsedNote[] = []
  let failed = 0
  for (const row of rows) {
    if (row.trashedAt) continue
    try {
      const payload = await decryptPayload(dek, aad(row.id), row.ciphertext, row.iv)
      notes.push({ ...payload, pinned: !!row.pinned, archived: !!row.archived, modifiedAt: Number.isFinite(row.position) ? row.position : Date.now(), sourcePath: row.id })
    } catch {
      failed++
    }
  }
  return { notes, failed }
}

/** Changes made in Protected that haven't reached the server, counted from this device's copy (while it's locked). */
export async function lockedProtectedPending(): Promise<number> {
  return (await createLocalStore(PROTECTED_DB).allOutbox().catch(() => [])).length
}

/**
 * Protected while unlocked: closed until `open()` (after vault.verify), with the board's store for
 * it. `otherNotes` are your own notes, so deleting a protected note forever keeps attachments a
 * note there still uses.
 */
export function useProtected(dek: CryptoKey, otherNotes: () => Note[]) {
  const store = useMemo(() => createLocalStore(PROTECTED_DB), [])
  const [engine, setEngine] = useState<NoteSync | null>(null)
  const others = useRef(otherNotes)
  others.current = otherNotes

  const open = useCallback(
    () =>
      setEngine(
        (cur) =>
          cur ??
          new NoteSync(protectedCipher(dek), protectedApi, store, {
            onConflict: () => toast(t('store.conflict')),
            onMerged: () => toast(t('store.merged')),
            onRejected: () => toast.error(t('store.saveFailed')),
            onDeletedForever: (blobs) => {
              const used = new Set([...others.current(), ...(engineRef.current?.getSnapshot().notes.values() ?? [])].flatMap(itemBlobIds))
              deleteAttachments(blobs.filter((id) => !used.has(id)))
            },
            onLoadFailed: () => toast.error(t('store.loadFailed')),
            conflictTitle: (title) => (title ? t('store.conflictCopy', { title }) : t('store.conflictUntitled')),
            noteHref: (id) => noteHref({ notebook: PROTECTED, id }),
          }),
      ),
    [dek, store],
  )
  const engineRef = useRef(engine)
  engineRef.current = engine
  const lock = useCallback(() => setEngine(null), [])
  // A new key (lock, then unlock) closes it.
  useEffect(() => () => setEngine(null), [dek])

  useEffect(() => {
    if (!engine) return
    void engine.start()
    const timer = setInterval(() => navigator.onLine !== false && engine.retry(), RETRY_MS)
    const onOnline = () => void engine.sync({ reconcile: true })
    const onOffline = () => engine.markOffline()
    // Locks after a while without activity (time asleep or in the background counts)...
    const stopIdle = watchIdle(readProtectedLock() * 60_000, () => {
      setEngine(null)
      toast(t('pr.lockedIdle'))
    })
    // ...and when you come back after a minute away.
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
        engine.flushDirty()
      } else if (hiddenAt && Date.now() - hiddenAt > PROTECTED_HIDDEN_MS) setEngine(null)
      else void engine.sync({ reconcile: true })
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      stopIdle()
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisibility)
      // Edits made just before locking are queued (on this device, encrypted) and sent now if possible.
      engine.stop()
      void engine.flush().catch(() => {})
    }
  }, [engine])

  const snap = useSyncExternalStore(engine?.subscribe ?? noSubscribe, engine?.getSnapshot ?? (() => EMPTY_SNAPSHOT))
  const actions = useMemo(() => engine ?? closedActions(() => toast(t('pr.locked'))), [engine])
  const shape: NotesStore = useStoreShape(snap, actions)
  return {
    isOpen: !!engine,
    open,
    lock,
    store: shape,
    /** A live update said protected notes changed. */
    onLive: useCallback(() => void engineRef.current?.sync(), []),
  }
}

const noSubscribe = () => () => {}

/** The board is showing Protected (for the cards and the editor: no reminders or public links there). */
export const ProtectedBoardContext = createContext(false)
export const useInProtected = () => useContext(ProtectedBoardContext)
