import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { api } from './api'
import { localStore } from './sync/localStore'
import { NoteSync, type Snapshot } from './sync/engine'
import { startLiveSync } from './sync/live'
import { deleteAttachments, itemBlobIds } from './attachments'
import { buildCategories, isNote } from './categories'
import { isBookmark } from './kinds'
import { t } from '../i18n'
import { noteHref } from './noteLinks'

export { copyNote, emptyNote, isEmptyNote, toggleTask, type Note, type NotePatch } from './noteModel'
export type { SyncStatus, ImportResult } from './sync/engine'

/** How often to retry while offline or with unsynced changes (the `online` event isn't always reliable). */
const RETRY_MS = 5_000

/**
 * React binding for the offline-first sync engine: notes come from the
 * on-device cache first, edits are queued and pushed when a connection exists.
 */
export function useNotes(dek: CryptoKey, opts: { onSpace?: (space: string | null) => void; onProtected?: () => void } = {}) {
  const engine = useMemo(() => {
    const engine: NoteSync = new NoteSync(dek, api, localStore, {
      onConflict: () => toast(t('store.conflict')),
      onMerged: () => toast(t('store.merged')),
      onRejected: () => toast.error(t('store.saveFailed')),
      // The server deleted the note: free its attachments, unless a note here uses them by now (a copy, say).
      onDeletedForever: (blobs) => {
        // A bookmark's icon can be shared by bookmarks of the same site.
        const used = new Set([...engine.getSnapshot().notes.values()].flatMap(itemBlobIds))
        deleteAttachments(blobs.filter((id) => !used.has(id)))
      },
      onLoadFailed: () => toast.error(t('store.loadFailed')),
      conflictTitle: (title) => (title ? t('store.conflictCopy', { title }) : t('store.conflictUntitled')),
      noteHref: (id) => noteHref({ notebook: null, id }),
    })
    return engine
  }, [dek])
  const snap = useSyncExternalStore(engine.subscribe, engine.getSnapshot)
  // Live updates about shared notebooks go to whoever runs them (the latest callback).
  const onSpace = useRef(opts.onSpace)
  onSpace.current = opts.onSpace
  const onProtected = useRef(opts.onProtected)
  onProtected.current = opts.onProtected

  useEffect(() => {
    void engine.start()
    const stopLive = import.meta.env.VITE_DEMO === '1' ? () => {} : startLiveSync(
            () => void engine.sync(),
            (space) => onSpace.current?.(space),
            () => onProtected.current?.(),
          )

    const onOnline = () => void engine.sync({ reconcile: true })
    const onOffline = () => engine.markOffline()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void engine.sync({ reconcile: true })
      // Phones may kill a backgrounded app without warning: queue edits now.
      else engine.flushDirty()
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!engine.hasUnqueuedEdits()) return
      engine.flushDirty()
      e.preventDefault()
    }
    const timer = setInterval(() => {
      if (navigator.onLine !== false) engine.retry() // skip while the browser knows it has no network
    }, RETRY_MS)

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      stopLive()
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('visibilitychange', onVisibility)
      engine.stop()
    }
  }, [engine])

  return useStoreShape(snap, engine)
}

export type EngineActions = Pick<
  NoteSync,
  'upsert' | 'update' | 'flushDirty' | 'discard' | 'destroy' | 'importMany' | 'sync' | 'retryRejected' | 'discardRejected' | 'getSnapshot' | 'hasLocalWork'
>

/** What the board reads and calls: a notebook's items, and the engine's actions. Your own notes, protected notes, or a shared notebook. */
export function useStoreShape(snap: Snapshot, engine: EngineActions) {
  // The engine holds every item; the board shows notes, and categories organize them.
  const items = useMemo(() => [...snap.notes.values()], [snap.notes])
  const notes = useMemo(() => items.filter(isNote), [items])
  const bookmarks = useMemo(() => items.filter(isBookmark), [items])
  const categories = useMemo(() => buildCategories(items), [items])
  return {
    notes,
    bookmarks,
    /** Everything: notes, bookmarks, categories, and kinds a newer version added (kept, never shown). */
    items,
    categories,
    /** Any item by id. */
    byId: snap.notes,
    loading: snap.loading,
    /** The notes on this device still being decrypted after the first ones: how many of how many, or null. */
    decrypting: snap.decrypting ?? null,
    status: snap.status,
    upsert: engine.upsert,
    update: engine.update,
    flush: engine.flushDirty,
    discard: engine.discard,
    destroy: engine.destroy,
    importMany: engine.importMany,
    sync: engine.sync,
    retryRejected: engine.retryRejected,
    discardRejected: engine.discardRejected,
    /** An item as the engine has it now (after an await, where `byId` from the render may be old). */
    current: (id: string) => engine.getSnapshot().notes.get(id),
    hasLocalWork: engine.hasLocalWork,
  }
}

export type NotesStore = ReturnType<typeof useNotes>

/** A notebook with nothing loaded (closed, or not open yet). */
export const EMPTY_SNAPSHOT: Snapshot = {
  notes: new Map(),
  loading: false,
  status: { online: true, authExpired: false, syncing: false, pending: 0, rejected: [], lastSyncedAt: null },
}

/** The actions of a notebook that isn't open: an edit calls `refuse`, the rest do nothing. */
export function closedActions(refuse: () => void): EngineActions {
  const none = async () => {}
  return {
    upsert: refuse,
    update: refuse,
    flushDirty: () => {},
    discard: () => {},
    destroy: none,
    importMany: async () => ({ created: 0, queued: 0, duplicates: 0, failed: 0 }),
    sync: none,
    retryRejected: none,
    discardRejected: none,
    getSnapshot: () => EMPTY_SNAPSHOT,
    hasLocalWork: () => false,
  } as unknown as EngineActions
}
