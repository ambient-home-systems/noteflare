/**
 * Earlier versions of a note (docs/PLAN.md section 9): where the dialog gets them from.
 *
 * The server keeps a note's previous ciphertext when a save changed its title or text; here a
 * notebook's versions are listed, fetched and opened with the cipher that notebook already uses
 * (your data key, Protected's, or a shared notebook's key chain). Nothing decrypted is stored:
 * the dialog keeps what it opened in memory while it's open.
 */
import { createContext } from 'react'
import type { NoteRevision, NoteRevisionInfo } from '../../shared/types'
import type { Note } from './noteModel'
import type { NoteCipher } from './sync/engine'

/** A version's title and text. `live`: saved by a live editing session's writer (shown without a name). */
export interface RevisionText {
  title: string
  body: string
  live: boolean
}

export interface RevisionSource {
  list(noteId: string): Promise<NoteRevisionInfo[]>
  /** Fetch and decrypt; throws when it can't be opened. */
  open(noteId: string, version: number): Promise<RevisionText>
  remove(noteId: string, version: number): Promise<void>
  removeAll(noteId: string): Promise<void>
  /** Make sure the note as the server has it is kept, before a restore replaces it. False when it can't be. */
  prepareRestore(noteId: string): Promise<boolean>
  /** Not a viewer: may restore and delete. */
  canChange: boolean
  /** A shared notebook: show who saved each. */
  shared: boolean
}

export const RevisionsContext = createContext<RevisionSource | null>(null)

/** The routes a source uses (`api` in the app; the demo answers the same paths). */
export interface RevisionHttp {
  listRevisions(base: string): Promise<NoteRevisionInfo[]>
  getRevision(base: string, version: number): Promise<NoteRevision>
  keepRevision(base: string, version: number): Promise<NoteRevision>
  deleteRevision(base: string, version: number): Promise<void>
  deleteRevisions(base: string): Promise<void>
}

/** What a source needs of the notebook's store, to save a note before a restore. */
export interface RevisionStore {
  flush(id: string): void
  sync(): Promise<unknown>
  hasLocalWork(id: string): boolean
  current(id: string): Note | undefined
}

export function revisionSource(opts: {
  /** The note's path: /notes/<id>, /protected/<id> or /spaces/<space>/items/<id>. */
  base: (noteId: string) => string
  cipher: NoteCipher
  /** Read when needed: the notebook's store changes from render to render. */
  store: () => RevisionStore
  http: RevisionHttp
  canChange: boolean
  shared: boolean
}): RevisionSource {
  const { base, cipher, http } = opts
  return {
    canChange: opts.canChange,
    shared: opts.shared,
    list: (id) => http.listRevisions(base(id)),
    async open(id, version) {
      const r = await http.getRevision(base(id), version)
      const p = await cipher.decrypt(id, r.ciphertext, r.iv)
      return { title: p.title ?? '', body: p.body ?? '', live: p.format === 'yjs' }
    },
    remove: (id, version) => http.deleteRevision(base(id), version),
    removeAll: (id) => http.deleteRevisions(base(id)),
    // As before a move to Protected: the note must be saved first, and that copy kept.
    async prepareRestore(id) {
      const store = opts.store()
      store.flush(id)
      await store.sync()
      if (store.hasLocalWork(id)) return false
      const cur = store.current(id)
      if (!cur || cur.version < 1) return false
      try {
        await http.keepRevision(base(id), cur.version)
        return true
      } catch {
        return false
      }
    },
  }
}

export interface RevisionDay {
  /** Midnight that day, on this device's clock. */
  day: number
  revisions: NoteRevisionInfo[]
}

/** Versions grouped into days by when they were saved, on this device's clock; newest first. */
export function groupByDay(list: readonly NoteRevisionInfo[]): RevisionDay[] {
  const days: RevisionDay[] = []
  for (const r of [...list].sort((a, b) => b.savedAt - a.savedAt || b.version - a.version)) {
    const d = new Date(r.savedAt)
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const last = days.at(-1)
    if (last?.day === day) last.revisions.push(r)
    else days.push({ day, revisions: [r] })
  }
  return days
}

/** How many whole days `day` is before today (0 today, 1 yesterday), on this device's clock. */
export function daysAgo(day: number, now = Date.now()) {
  const n = new Date(now)
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()
  const d = new Date(day)
  return Math.round((today - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000)
}
