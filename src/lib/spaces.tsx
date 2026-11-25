/**
 * Shared notebooks in the app: the manager (sync/spaces.ts) while you're unlocked and your
 * identity key is ready, and the board's store for the one you have open.
 *
 * A shared notebook's store has the same shape as your own (useNotes), so the board, search,
 * labels, categories, bookmarks, the editor and the trash work on it unchanged. For a viewer it
 * refuses changes other than their own pin, archive and order, which the server would refuse anyway.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { api } from './api'
import { deleteAttachments, itemBlobIds } from './attachments'
import { setOtherKeys } from './keyring'
import type { IdentityState } from './identity'
import { closedActions, EMPTY_SNAPSHOT, useStoreShape, type EngineActions, type NotesStore } from './notes'
import type { Note, NotePatch } from './noteModel'
import { SpacesManager, type SpaceView } from './sync/spaces'
import { t } from '../i18n'

const NO_VIEWS: SpaceView[] = []
const noSubscribe = () => () => {}

/** Your shared notebooks while unlocked. Null manager in the demo, offline at unlock, or before your key is ready. */
export function useSpaces(identity: IdentityState, email: string | null) {
  const ready = identity.status === 'ready' ? identity : null
  const manager = useMemo(() => {
    let current: SpacesManager | null = null
    current =
      ready && email && import.meta.env.VITE_DEMO !== '1'
        ? new SpacesManager({
            me: email,
            identity: { publicKey: ready.publicKey, privateKey: ready.privateKey },
            http: api,
            hooks: {
              onConflict: () => toast(t('store.conflict')),
              onMerged: () => toast(t('store.merged')),
              onRejected: () => toast.error(t('sp.saveFailed')),
              // A shared note deleted for good: its images and files go, unless a note in a shared notebook still uses them.
              onDeletedForever: (blobs) => {
                const used = new Set(
                  (current?.getSnapshot() ?? []).flatMap((v) => [...(v.snapshot?.notes.values() ?? [])]).flatMap(itemBlobIds),
                )
                deleteAttachments(blobs.filter((id) => !used.has(id)))
              },
              onLoadFailed: () => {},
              conflictTitle: (title) => (title ? t('store.conflictCopy', { title }) : t('store.conflictUntitled')),
            },
          })
        : null
    return current
  }, [ready?.publicKey, email]) // eslint-disable-line react-hooks/exhaustive-deps
  // Their attachments open with the spaces' keys (keyring.ts).
  useEffect(() => (manager ? setOtherKeys(() => manager.allKeys()) : undefined), [manager])
  const spaces = useSyncExternalStore(manager?.subscribe ?? noSubscribe, manager?.getSnapshot ?? (() => NO_VIEWS))

  // The list has been asked for once (or the asking failed): only then is a notebook that isn't in it gone.
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    setLoaded(false)
    if (!manager) return
    // After the first load, a notebook that appears is one someone just added you to.
    let known: Set<string> | null = null
    const unsubscribe = manager.subscribe(() => {
      const views = manager.getSnapshot()
      if (known) {
        for (const v of views) {
          if (known.has(v.id) || v.info.owner === email) continue
          const by = v.info.members.find((m) => m.email === email)?.addedBy ?? v.info.owner
          toast(t('sp.addedYou', { who: by, name: spaceName(v) }))
        }
        known = new Set(views.map((v) => v.id))
      }
    })
    void manager
      .refresh()
      .catch(() => {})
      .finally(() => {
        known = new Set(manager.getSnapshot().map((v) => v.id))
        setLoaded(true)
      })
    const onVisible = () => {
      if (document.visibilityState === 'visible') void manager.refresh().then(() => manager.sync()).catch(() => {})
    }
    const onOnline = () => void manager.refresh().then(() => manager.sync()).catch(() => {})
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      unsubscribe()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      manager.stop()
    }
  }, [manager]) // eslint-disable-line react-hooks/exhaustive-deps

  /** What a live update said: notes changed in one space, or the list itself (null). */
  const onLive = useCallback(
    (space: string | null) => {
      if (!manager) return
      if (space) void manager.sync(space).catch(() => {})
      else void manager.refresh().then(() => manager.sync()).catch(() => {})
    },
    [manager],
  )
  return { manager, spaces, onLive, loaded }
}

const FLAG_KEYS = new Set(['pinned', 'archived', 'position'])

/** The board's store for one shared notebook. Same shape as useNotes. */
export function useSpaceStore(manager: SpacesManager | null, spaceId: string | null, readOnly: boolean): NotesStore {
  const views = useSyncExternalStore(manager?.subscribe ?? noSubscribe, manager?.getSnapshot ?? (() => NO_VIEWS))
  const engine = useMemo(() => (spaceId ? (manager?.engine(spaceId) ?? null) : null), [manager, spaceId, views]) // eslint-disable-line react-hooks/exhaustive-deps
  const snap = useSyncExternalStore(engine?.subscribe ?? noSubscribe, engine?.getSnapshot ?? (() => EMPTY_SNAPSHOT))

  const actions = useMemo<EngineActions>(() => {
    const refuse = () => void toast(t('sp.readOnly'))
    if (!engine) return closedActions(refuse)
    if (!readOnly) return engine
    // A viewer keeps their own pin, archive and order; anything else is refused here, before the server would.
    return {
      ...engine,
      upsert: refuse,
      update: (id: string, patch: NotePatch, opts?: { immediate?: boolean }) =>
        Object.keys(patch).every((k) => FLAG_KEYS.has(k)) ? engine.update(id, patch, opts) : refuse(),
      destroy: async () => refuse(),
      importMany: async () => (refuse(), { created: 0, queued: 0, duplicates: 0, failed: 0 }),
    } as EngineActions
  }, [engine, readOnly])

  return useStoreShape(snap, actions)
}

/** The shared notebook the board shows, for the cards and the editor. Null on your own notes. */
export interface SpaceBoard {
  id: string
  name: string
  me: string
  /** You're a viewer: you can read, pin, archive and order for yourself, and copy notes out. */
  readOnly: boolean
}
export const SpaceBoardContext = createContext<SpaceBoard | null>(null)
export const useSpaceBoard = () => useContext(SpaceBoardContext)
export const useReadOnly = () => useContext(SpaceBoardContext)?.readOnly ?? false

/** Where a note can move: the other notebooks you can write to (null is your own). Null where there are none. */
export const NoteMoveContext = createContext<{ targets: { id: string | null; name: string; color?: string }[]; move: (note: Note, target: string | null) => void } | null>(null)
export const useNoteMove = () => useContext(NoteMoveContext)

/** How a member is named on a card: the part of their address before the @. */
export const personName = (email: string) => email.split('@')[0] || email

/** A space's name as shown, or a stand-in when its key didn't open here. */
export const spaceName = (v: SpaceView) => v.meta?.name || t('sp.untitled')
