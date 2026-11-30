/**
 * The note editor follows its note: a change made elsewhere while it's open (on another device,
 * through the API or a Shortcut, or a merge the sync engine made) shows up in the editor, merged
 * with what you have there, instead of being saved over by your next keystroke.
 *
 * Live editing (src/lib/live) keeps the text in step while another app has the note open too;
 * then only the other fields (labels, color, category, reminder…) are followed here.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { mergeNotes } from '../../packages/client/src/merge'
import { shiftIndex, textDelta } from './live/text'
import { mergeSide, sameContent, type Note } from './noteModel'

export interface Follow {
  /** What the editor shows from now on. */
  next: Note
  /** The editor has changes the notebook doesn't: save `next`. */
  save: boolean
  /** Your text and theirs changed the same lines: theirs is shown, yours goes to a copy. */
  conflict: boolean
}

/** A save made outside live editing carries no live stamp (an old one would no longer fit its text). */
const plain = (n: Note): Note => (n.format === 'yjs' ? { ...n, format: undefined, yhash: undefined } : n)

/**
 * How the editor's draft follows a change made elsewhere: `base` is the note as the editor last
 * saw it in the notebook, `draft` what the editor has, `current` the note now. With `keepText` (a
 * live session has the text) the title and body stay as the draft has them. Null: nothing to do.
 */
export function followChange(base: Note, draft: Note, current: Note, keepText = false): Follow | null {
  // In step (our own save coming back), or nothing new from elsewhere (only its version moved on).
  if (sameContent(current, draft) || sameContent(current, base)) return null
  const text = (n: Note): Note => (keepText ? { ...n, title: draft.title, body: draft.body } : n)
  const theirs = text(current)
  const meta = { updatedAt: current.updatedAt, updatedBy: current.updatedBy }
  const merged = mergeNotes(mergeSide(text(base)), mergeSide(plain(draft)), mergeSide(theirs))
  if (!merged) return { next: { ...draft, ...current, version: draft.version }, save: false, conflict: true }
  const next: Note = { ...draft, ...merged, ...meta }
  if (sameContent(next, draft)) return null
  return { next, save: !sameContent(next, theirs), conflict: false }
}

export function useFollowNote(opts: {
  /** The note as the notebook has it now. */
  current: Note | undefined
  draft: Note | null
  /** A live session has the note's text in step already. */
  liveText: boolean
  bodyRef: RefObject<HTMLTextAreaElement | null>
  titleRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>
  /** Show this in the editor. */
  show: (next: Note) => void
  save: (next: Note) => void
  conflictCopy?: (title: string, body: string) => void
}) {
  const optsRef = useRef(opts)
  optsRef.current = opts
  const lastSeen = useRef<Note | undefined>(undefined)
  const pendingSel = useRef<{ el: HTMLInputElement | HTMLTextAreaElement; start: number; end: number }[]>([])
  const { current } = opts

  useEffect(() => {
    const { draft, liveText, show, save, conflictCopy, bodyRef, titleRef } = optsRef.current
    const base = lastSeen.current
    lastSeen.current = current
    if (!current || !draft || !base || base.id !== current.id || draft.id !== current.id) return
    const change = followChange(base, draft, current, liveText)
    if (!change) return
    // Keep your cursor where it was in the text that changed.
    for (const field of ['title', 'body'] as const) {
      const el = field === 'body' ? bodyRef.current : titleRef.current
      if (!el || document.activeElement !== el || change.next[field] === draft[field]) continue
      const delta = textDelta(draft[field], change.next[field])
      pendingSel.current.push({ el, start: shiftIndex(el.selectionStart ?? 0, delta), end: shiftIndex(el.selectionEnd ?? 0, delta) })
    }
    show(change.next)
    if (change.conflict) conflictCopy?.(draft.title, draft.body)
    else if (change.save) save(change.next)
  }, [current])

  useLayoutEffect(() => {
    for (const p of pendingSel.current.splice(0)) {
      try {
        p.el.setSelectionRange(p.start, p.end)
      } catch {
        /* the field went away */
      }
    }
  })
}
