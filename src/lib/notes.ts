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

export { copyNote, emptyNote, isEmptyNote, toggleTask, type Note, type NotePatch } from './noteModel'
export type { SyncStatus, ImportResult } from './sync/engine'

/** How often to retry while offline or with unsynced changes (the `online` event isn't always reliable). */
const RETRY_MS = 5_000

/**
 * React binding for the offline-first sync engine: notes come from the
 * on-device cache first, edits are queued and pushed when a connection exists.
 */
export function useNotes(dek: CryptoKey, opts: { onSpace?: (space: string | null) => void } = {}) {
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
    })
    return engine
  }, [dek])
  const snap = useSyncExternalStore(engine.subscribe, engine.getSnapshot)
  // Live updates about shared notebooks go to whoever runs them (the latest callback).
  const onSpace = useRef(opts.onSpace)
  onSpace.current = opts.onSpace

  useEffect(() => {
    void engine.start()
    const stopLive = import.meta.env.VITE_DEMO === '1' ? () => {} : startLiveSync(() => void engine.sync(), (space) => onSpace.current?.(space))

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

export type EngineActions = Pick<NoteSync, 'upsert' | 'update' | 'flushDirty' | 'discard' | 'destroy' | 'importMany' | 'sync' | 'retryRejected' | 'discardRejected'>

/** What the board reads and calls: a notebook's items, and the engine's actions. Your own notes, or a shared notebook. */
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
  }
}

export type NotesStore = ReturnType<typeof useNotes>
