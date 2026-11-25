import { MAX_NOTE_CIPHERTEXT, type EncryptedNote } from '../../shared/types'
import type { MergeSide } from '../../packages/client/src/merge'
import { noteCiphertextLength, notePayload, type NotePayload } from './crypto'

export interface Note extends NotePayload {
  id: string
  pinned: boolean
  archived: boolean
  trashedAt: number | null
  position: number
  /** Server version (0 = never saved). */
  version: number
  createdAt: number
  updatedAt: number
  /** In a shared notebook: who last changed it. */
  updatedBy?: string
}

export type NotePatch = Partial<Omit<Note, 'id' | 'version' | 'createdAt' | 'updatedAt' | 'updatedBy'>>

/** A new note with the same content (new id, not pinned, not trashed, first in its section, same category). */
export function copyNote(n: Note): Note {
  return {
    ...emptyNote(),
    title: n.title,
    body: n.body,
    color: n.color,
    labels: [...n.labels],
    archived: n.archived,
    ...(n.category && { category: n.category }),
    ...(n.extra && { extra: n.extra }),
  }
}

export function emptyNote(): Note {
  const now = Date.now()
  return {
    id: crypto.randomUUID(),
    title: '',
    body: '',
    color: 'default',
    labels: [],
    pinned: false,
    archived: false,
    trashedAt: null,
    position: now,
    version: 0,
    createdAt: now,
    updatedAt: now,
  }
}

export function isEmptyNote(n: Pick<Note, 'title' | 'body'>) {
  return !n.title.trim() && !n.body.trim()
}

/** The part of a note that is encrypted. */
export function toPayload(n: Note): NotePayload {
  return notePayload(n)
}

/** A note as one side of a three-way merge: everything it says, and where it is. */
export function mergeSide(n: Note): MergeSide {
  return { ...toPayload(n), pinned: n.pinned, archived: n.archived, trashedAt: n.trashedAt, position: n.position }
}

/**
 * How much of the server's size limit a note uses, in bytes of text (title, body, labels),
 * worked out without encrypting. `near` from 80 %; `over` can't be saved.
 */
export function noteSize(n: Note): { used: number; max: number; level: 'ok' | 'near' | 'over' } {
  const textBytes = (b64: number) => (b64 / 4) * 3 - 16
  const used = textBytes(noteCiphertextLength(toPayload(n)))
  const max = textBytes(MAX_NOTE_CIPHERTEXT)
  return { used, max, level: used > max ? 'over' : used >= max * 0.8 ? 'near' : 'ok' }
}

/** True when what the note says changed (not its pin, place or trash state). */
export function contentChanged(a: NotePayload, b: NotePayload) {
  return (
    a.title !== b.title ||
    a.body !== b.body ||
    a.color !== b.color ||
    a.labels.join('\u0000') !== b.labels.join('\u0000') ||
    a.reminder !== b.reminder ||
    a.category !== b.category ||
    a.icon !== b.icon ||
    a.parentId !== b.parentId ||
    a.order !== b.order ||
    JSON.stringify(a.bookmark) !== JSON.stringify(b.bookmark)
  )
}

/** True when two notes would look identical to the user. */
export function sameContent(a: Note, b: Note) {
  return (
    a.title === b.title &&
    a.body === b.body &&
    a.color === b.color &&
    a.labels.join('\u0000') === b.labels.join('\u0000') &&
    a.reminder === b.reminder &&
    a.reminderToken === b.reminderToken &&
    a.kind === b.kind &&
    a.category === b.category &&
    a.icon === b.icon &&
    a.parentId === b.parentId &&
    a.order === b.order &&
    JSON.stringify(a.bookmark) === JSON.stringify(b.bookmark) &&
    JSON.stringify(a.extra) === JSON.stringify(b.extra) &&
    a.pinned === b.pinned &&
    a.archived === b.archived &&
    !!a.trashedAt === !!b.trashedAt
  )
}

/** Cache row for a note whose ciphertext has just been produced locally. */
export function localRow(n: Note, ciphertext: string, iv: string): EncryptedNote {
  return {
    id: n.id,
    ciphertext,
    iv,
    pinned: n.pinned,
    archived: n.archived,
    trashedAt: n.trashedAt,
    position: n.position,
    version: n.version,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  }
}

/** Toggle the `index`-th task checkbox in Markdown (ignoring fenced code). */
export function toggleTask(body: string, index: number): string {
  const lines = body.split('\n')
  let fence: string | null = null
  let seen = 0
  for (let i = 0; i < lines.length; i++) {
    const fenceMatch = lines[i].match(/^\s{0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0]
      else if (fenceMatch[1][0] === fence) fence = null
      continue
    }
    if (fence) continue
    const m = lines[i].match(/^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/)
    if (!m) continue
    if (seen++ === index) {
      const mark = m[2] === ' ' ? 'x' : ' '
      lines[i] = `${m[1]}[${mark}]${lines[i].slice(m[0].length)}`
      return lines.join('\n')
    }
  }
  return body
}
