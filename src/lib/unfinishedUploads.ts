/**
 * Uploads that were cut off (the tab closed or reloaded) and can still be finished: kept on this
 * device until then, so the note can offer to finish them when you pick the same file again.
 * Nothing here names the file without the key: see UploadProgress. Signing out clears it with
 * the rest of the device's storage.
 */
import type { UploadProgress } from './files'

const KEY = 'noteflare:unfinishedUploads'
/** The server drops an upload not finished within a day; stop offering one a little before. */
export const KEEP_UNFINISHED_MS = 20 * 60 * 60 * 1000

export interface UnfinishedUpload {
  /** The note it was being added to. */
  noteId: string
  /** The shared notebook it goes to, if any. */
  space?: string
  startedAt: number
  progress: UploadProgress
}

const valid = (u: unknown): u is UnfinishedUpload => {
  const x = u as UnfinishedUpload | null
  return !!x && typeof x.noteId === 'string' && typeof x.startedAt === 'number' && typeof x.progress?.id === 'string' && Array.isArray(x.progress.parts)
}

function read(now = Date.now()): UnfinishedUpload[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list.filter(valid).filter((u) => now - u.startedAt < KEEP_UNFINISHED_MS) : []
  } catch {
    return []
  }
}

function write(list: UnfinishedUpload[]) {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
    else localStorage.removeItem(KEY)
  } catch {
    /* storage full or blocked: the upload just can't be finished after a reload */
  }
}

/** The unfinished uploads of one note, oldest first. */
export const unfinishedFor = (noteId: string, now = Date.now()) => read(now).filter((u) => u.noteId === noteId)

/** Keep (or update) where an upload has got to. */
export function rememberUpload(u: UnfinishedUpload) {
  write([...read().filter((x) => x.progress.id !== u.progress.id), u])
}

/** The upload finished, was cancelled or failed: nothing left to finish. */
export function forgetUpload(id: string) {
  const list = read()
  const rest = list.filter((x) => x.progress.id !== id)
  if (rest.length !== list.length) write(rest)
}
