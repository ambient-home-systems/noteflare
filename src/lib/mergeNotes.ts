/**
 * Merge notes (docs/PLAN.md section 17): several notes into one new note. Pure: no UI, no storage.
 * Notebook.tsx shows the dialog, saves the note it returns and moves the originals to the trash, as
 * ordinary edits through the sync engine.
 */
import { isNote } from './kinds'
import { emptyNote, noteSize, type Note } from './noteModel'
import { newReminderToken } from './crypto'

export interface MergeResult {
  /** The new note: a fresh id, not saved yet. */
  note: Note
  /** The notes it was made from, in order: they go to the trash. */
  from: string[]
  /** How many of them had a reminder, and the one kept (the earliest still to come), if any. */
  reminders: number
  keptReminder: number | null
  /** Over the server's size limit: then nothing may happen. */
  tooLarge: boolean
  size: { used: number; max: number }
}

/** What can be merged: two or more notes (not bookmarks, folders or templates), none in the trash. */
export const canMerge = (notes: readonly Note[]) => notes.length >= 2 && notes.every((n) => isNote(n) && !n.trashedAt)

const oneLine = (s: string) => s.trim().replace(/\s+/g, ' ')

/**
 * One part of the merged text: the note's title as a `##` heading when it has one, then its text.
 * `skipTitle`: the first part's heading would only repeat the merged note's own title.
 */
function part(n: Note, skipTitle: boolean): string {
  const title = skipTitle ? '' : oneLine(n.title)
  const body = n.body.replace(/^\s*\n|\s+$/g, '')
  return [title && `## ${title}`, body].filter(Boolean).join('\n\n')
}

/**
 * The merged note, from `notes` in the order the board shows them:
 * - each note's text under a `##` heading with its title (when it has one, and except the first note's
 *   when it's the merged note's title too), a `---` line between them;
 * - the title given (the first note's, unless changed);
 * - labels combined in order; folder and color the first note's; pinned if any was, archived only if all were;
 * - the earliest reminder still to come, or none (it gets a new token, so the originals' never ring twice).
 */
export function mergeNotes(notes: readonly Note[], title: string, now = Date.now()): MergeResult {
  const first = notes[0]
  const archived = notes.length > 0 && notes.every((n) => n.archived)
  const upcoming = notes.map((n) => n.reminder).filter((r): r is number => typeof r === 'number' && r > now)
  const keptReminder = upcoming.length ? Math.min(...upcoming) : null
  const note: Note = {
    ...emptyNote(),
    title: title.trim().slice(0, 300),
    body: notes
      .map((n, i) => part(n, i === 0 && !!oneLine(title) && oneLine(n.title).toLocaleLowerCase() === oneLine(title).toLocaleLowerCase()))
      .filter(Boolean)
      .join('\n\n---\n\n'),
    color: first?.color ?? 'default',
    labels: [...new Set(notes.flatMap((n) => n.labels))],
    pinned: !archived && notes.some((n) => n.pinned),
    archived,
    ...(first?.category && { category: first.category }),
    ...(keptReminder !== null && { reminder: keptReminder, reminderToken: newReminderToken() }),
    createdAt: now,
    updatedAt: now,
    position: now,
  }
  const size = noteSize(note)
  return {
    note,
    from: notes.map((n) => n.id),
    reminders: notes.filter((n) => typeof n.reminder === 'number').length,
    keptReminder,
    tooLarge: size.level === 'over',
    size: { used: size.used, max: size.max },
  }
}

/** What undoing a merge needs from a notebook's store (the sync engine's actions). */
export interface UndoMergeStore {
  update: (id: string, patch: Partial<Note>, opts?: { immediate?: boolean }) => void
  destroy: (id: string) => Promise<void>
  sync: () => Promise<void>
  current: (id: string) => Note | undefined
  hasLocalWork: (id: string) => boolean
}

/**
 * Undo a merge: the originals come out of the trash and the merged note goes. The server deletes for
 * good only a note in its trash (the engine takes a refused delete for "restored elsewhere" and brings
 * the note back), so the merged note is moved to the trash first and deleted once the server has that.
 * One that never reached the server is simply dropped; offline, it waits in the trash like any note.
 */
export async function undoMerge(r: Pick<MergeResult, 'note' | 'from'>, store: UndoMergeStore): Promise<void> {
  for (const id of r.from) store.update(id, { trashedAt: null }, { immediate: true })
  if (!store.current(r.note.id)) return
  store.update(r.note.id, { trashedAt: Date.now(), pinned: false }, { immediate: true })
  // The edit is encrypted and queued on its own time: a few rounds for it to reach the server.
  for (let round = 0; round < 5 && store.hasLocalWork(r.note.id); round++) {
    await new Promise((done) => setTimeout(done, round * 100))
    await store.sync().catch(() => {})
  }
  const made = store.current(r.note.id)
  if (!made?.trashedAt) return // brought back meanwhile (edited elsewhere): leave it
  if (made.version === 0 || !store.hasLocalWork(r.note.id)) await store.destroy(r.note.id)
}
