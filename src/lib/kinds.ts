/**
 * What an item in the notes table is. The kind is inside the ciphertext: the server can't tell
 * them apart. A note has no kind; the app hides kinds it doesn't know, so a newer version can add some.
 */
import type { NotePayload } from './crypto'

export const CATEGORY_KIND = 'category'
export const BOOKMARK_KIND = 'bookmark'
/** A template: a title, text, color and labels to start a note from (docs/PLAN.md section 16). */
export const TEMPLATE_KIND = 'template'

export const isNote = (n: Pick<NotePayload, 'kind'>) => n.kind === undefined
export const isCategory = (n: Pick<NotePayload, 'kind'>) => n.kind === CATEGORY_KIND
export const isBookmark = (n: Pick<NotePayload, 'kind'>) => n.kind === BOOKMARK_KIND
export const isTemplate = (n: Pick<NotePayload, 'kind'>) => n.kind === TEMPLATE_KIND
/** Notes and bookmarks: what sits in a category and shows on the board or in the bookmark list. */
export const isFiled = (n: Pick<NotePayload, 'kind'>) => isNote(n) || isBookmark(n)
