/**
 * Shared notebooks in the app: the manager (sync/spaces.ts) while you're unlocked and your
 * identity key is ready, and the board's store for the one you have open.
 *
 * A shared notebook's store has the same shape as your own (useNotes), so the board, search,
 * labels, categories, bookmarks, the editor and the trash work on it unchanged. For a viewer it
 * refuses changes other than their own pin, archive and order, which the server would refuse anyway.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { api } from './api'
import { deleteAttachments, itemBlobIds } from './attachments'
import { setOtherKeys } from './keyring'
import type { IdentityState } from './identity'
import { closedActions, EMPTY_SNAPSHOT, useStoreShape, type EngineActions, type NotesStore } from './notes'
import type { Note, NotePatch } from './noteModel'
import { joinedNotices, markSpacesSeen, seenSpaces } from './spaceNotices'
import { SpacesManager, type SpaceView } from './sync/spaces'
import type { SpaceInvite } from '../../shared/types'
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
    // A notebook someone added you to is announced by useJoinedNotices, once per device.
    void manager
      .refresh()
      .catch(() => {})
      .finally(() => setLoaded(true))
    const onVisible = () => {
      if (document.visibilityState === 'visible') void manager.refresh().then(() => manager.sync()).catch(() => {})
    }
    const onOnline = () => void manager.refresh().then(() => manager.sync()).catch(() => {})
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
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

/**
 * "Alex shared Family with you", with Open: once for each notebook someone else added you to,
 * on this device, whether it appeared while the app was open or since you last opened it.
 * Mount once where the spaces are loaded: `useJoinedNotices(shared.spaces, email, shared.loaded, open)`.
 */
export function useJoinedNotices(spaces: SpaceView[], me: string | null, loaded: boolean, onOpen: (spaceId: string) => void) {
  const open = useRef(onOpen)
  open.current = onOpen
  useEffect(() => {
    if (!me || !loaded) return
    // Notebooks whose key didn't open here yet wait: they're announced once they do.
    const opened = spaces.filter((v) => v.meta)
    for (const n of joinedNotices(opened.map((v) => v.info), me, seenSpaces(me))) {
      const v = opened.find((s) => s.id === n.id)
      if (!v) continue
      toast(t('sp.joinedNotice', { who: n.by, name: spaceName(v) }), {
        id: `joined-${n.id}`,
        duration: 15000,
        action: { label: t('sp.open'), onClick: () => open.current(n.id) },
      })
    }
    markSpacesSeen(me, opened.map((v) => v.id))
  }, [spaces, me, loaded])
}

/** A pending invite whose person has now set up NoteFlare, to a notebook you own and can open. */
export interface ReadyInvite extends SpaceInvite {
  name: string
}

/**
 * Pending invites to your notebooks whose person is now ready to add. Each shows a toast once per
 * app start, "Sam is ready to join Family", with Add now (the key exchange happens here, as for
 * any member). Returns the ready ones (for a badge), `add` and `reload`.
 * Mount once: `useReadyInvites(shared.manager, shared.spaces)`.
 */
export function useReadyInvites(manager: SpacesManager | null, spaces: SpaceView[]) {
  const [invites, setInvites] = useState<SpaceInvite[]>([])
  const owns = spaces.some((v) => v.info.role === 'owner')
  const reload = useCallback(async () => {
    if (!manager || import.meta.env.VITE_DEMO === '1') return setInvites([])
    try {
      setInvites(await api.listMyInvites())
    } catch {
      /* offline: try again later */
    }
  }, [manager])
  // Again whenever the notebooks or their members change (someone was added elsewhere).
  const membersKey = spaces.map((v) => `${v.id}:${v.info.members.length}`).join(',')
  useEffect(() => {
    if (owns) void reload()
  }, [reload, owns, membersKey])
  useEffect(() => {
    if (!owns) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload, owns])

  const ready = useMemo<ReadyInvite[]>(
    () =>
      invites.flatMap((i) => {
        const v = spaces.find((s) => s.id === i.spaceId)
        if (!i.ready || !v?.meta || v.info.role !== 'owner' || v.info.members.some((m) => m.email === i.email)) return []
        return [{ ...i, name: spaceName(v) }]
      }),
    [invites, spaces],
  )

  const add = useCallback(
    async (invite: SpaceInvite) => {
      if (!manager) return false
      try {
        await manager.addMember(invite.spaceId, invite.email, invite.role)
        toast(t('sp.addedToast', { who: invite.email }))
        return true
      } catch {
        toast.error(navigator.onLine ? t('sp.failed') : t('sp.offline'))
        return false
      } finally {
        void reload()
      }
    },
    [manager, reload],
  )

  const announced = useRef(new Set<string>())
  const addRef = useRef(add)
  addRef.current = add
  useEffect(() => {
    for (const r of ready) {
      const id = `${r.spaceId}|${r.email}`
      if (announced.current.has(id)) continue
      announced.current.add(id)
      toast(t('sp.readyToast', { email: r.email, name: r.name }), {
        id: `ready-${id}`,
        duration: 20000,
        action: { label: t('sp.addNow'), onClick: () => void addRef.current(r) },
      })
    }
  }, [ready])

  return { ready, add, reload }
}
