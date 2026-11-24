/**
 * Live editing in the note editor, for a note in a shared notebook: keeps the editor's title and
 * body in step with the note's live document (liveDoc.ts) while it's open.
 *
 * - Your typing goes into the live document; others' edits come out of it into the editor, with
 *   your cursor kept where it was.
 * - One app per note, its *writer*, saves the note's text back to the notebook (as `format: yjs`
 *   with a fingerprint, `yhash`), so cards, search, backups and older apps see it. The others save
 *   everything but the text (labels, color…), and never an older copy of it.
 * - An edit that didn't go through the live document (made offline, before it loaded, or by an
 *   older app) reaches the note the ordinary way; the writer merges it in, line by line, against
 *   the text it was made from, and makes a conflict copy if both changed the same lines.
 * - While the live document can't be reached, the editor works as it always did.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { mergeText } from '../../../packages/client/src/merge'
import { api } from '../api'
import type { Note } from '../noteModel'
import { LiveDoc, type CursorAt, type Field, type LiveKeys, type LiveStatus, type Peer } from './liveDoc'
import { roomFor } from './room'
import { shiftIndex, textHash } from './text'

export interface LiveTarget {
  space: string
  keys: () => LiveKeys | null
  /** The note as the notebook has it now (updates as it syncs). */
  current: Note | undefined
  readOnly: boolean
}

/** A note's text saved by its live document (not an edit made elsewhere). */
export const isLiveSave = (n: Pick<Note, 'format' | 'yhash' | 'title' | 'body'>) => n.format === 'yjs' && n.yhash === textHash(n.title, n.body)

/** How long after others' edits the writer saves the text back. */
const SAVE_MS = 700
const TYPING_MS = 2500

export function useLiveNote(opts: {
  target: LiveTarget | null
  draft: Note | null
  bodyRef: RefObject<HTMLTextAreaElement | null>
  titleRef: RefObject<HTMLInputElement | null>
  /** Show a new text in the editor, without saving it. */
  setText: (field: Field, text: string) => void
  save: (note: Note) => void
  /** Keep an edit that couldn't be merged, as a note of its own. */
  conflictCopy: (title: string, body: string) => void
}) {
  const { target, draft } = opts
  const optsRef = useRef(opts)
  optsRef.current = opts
  const draftRef = useRef(draft)
  draftRef.current = draft
  // The editor drops its draft as it closes, before this hook's final save runs: keep the last one.
  const lastDraft = useRef<Note | null>(null)
  if (draft) lastDraft.current = draft
  const currentRef = useRef(target?.current)
  currentRef.current = target?.current

  const [status, setStatus] = useState<LiveStatus | null>(null)
  const [peers, setPeers] = useState<Peer[]>([])
  const [me, setMe] = useState<string | null>(null)
  const [writer, setWriter] = useState(false)
  const [typing, setTyping] = useState<Record<string, number>>({})
  const [cursorRev, setCursorRev] = useState(0)
  const docRef = useRef<LiveDoc | null>(null)
  const pendingSel = useRef<{ el: HTMLInputElement | HTMLTextAreaElement; start: number; end: number } | null>(null)
  /** The note as last seen from the notebook: what an edit made elsewhere is merged against. */
  const lastSeen = useRef<Note | undefined>(undefined)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const noteId = draft?.id
  // Live only for a saved note (the server must have it) in a notebook with its keys at hand.
  const enabled = !!target && !!noteId && !!target.current && target.current.version > 0 && !target.current.trashedAt && !target.current.kind
  const space = target?.space

  /** The writer saves the live document's text back (with everything else the draft has). */
  const saveBack = useCallback(() => {
    const doc = docRef.current
    const d = draftRef.current
    if (!doc?.seeded || !doc.writer || !d) return
    const title = doc.text('title')
    const body = doc.text('body')
    const cur = currentRef.current
    if (cur && cur.title === title && cur.body === body && isLiveSave(cur)) return
    optsRef.current.save({ ...d, title, body, format: 'yjs', yhash: textHash(title, body) })
  }, [])
  const scheduleSave = useCallback(() => {
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(saveBack, SAVE_MS)
  }, [saveBack])

  /** Merge an edit made outside live editing (from `base` to `theirs`) into the live document. */
  const mergeIn = useCallback((base: { title: string; body: string }, theirs: { title: string; body: string }) => {
    const doc = docRef.current
    if (!doc?.seeded) return
    const ours = { title: doc.text('title'), body: doc.text('body') }
    const body = mergeText(base.body, ours.body, theirs.body)
    // A title is one line: theirs if only they changed it, else ours.
    const title = ours.title === base.title ? theirs.title : ours.title
    if (body === null) {
      optsRef.current.conflictCopy(theirs.title, theirs.body)
      return
    }
    for (const [field, value] of [['title', title], ['body', body]] as const) {
      if (value !== ours[field]) {
        doc.edit(field, value)
        optsRef.current.setText(field, value)
      }
    }
  }, [])

  useEffect(() => {
    if (!enabled || !space || !noteId) return
    const t = optsRef.current.target!
    const initial = { title: t.current!.title, body: t.current!.body }
    lastSeen.current = t.current
    const room = roomFor(space)
    let readyOnce = false
    let tookOver = false
    const doc: LiveDoc = new LiveDoc(
      {
        space,
        item: noteId,
        keys: () => optsRef.current.target?.keys() ?? null,
        fetchEntries: (after) => api.liveEntries(space, noteId, after),
        postSnapshot: (upTo, sealed) => api.liveSnapshot(space, noteId, upTo, sealed),
        send: (msg) => room.send(msg),
      },
      initial,
      {
        onStatus: (s) => {
          setStatus(s)
          if ((s === 'live' || s === 'offline') && !readyOnce) {
            readyOnce = true
            ready()
          }
        },
        onPeers: (p, w, meConn) => {
          setPeers(p)
          setMe(meConn)
          setWriter(w)
          if (w) takeOver()
        },
        onRemote: (field, text, delta) => {
          const el = field === 'body' ? optsRef.current.bodyRef.current : optsRef.current.titleRef.current
          if (el && document.activeElement === el) {
            pendingSel.current = { el, start: shiftIndex(el.selectionStart ?? 0, delta), end: shiftIndex(el.selectionEnd ?? 0, delta) }
          }
          optsRef.current.setText(field, text)
          if (doc.writer) scheduleSave()
        },
        onCursor: () => setCursorRev((n) => n + 1),
        onActivity: (user) => {
          setTyping((cur) => ({ ...cur, [user]: Date.now() }))
          setTimeout(() => setTyping((cur) => Object.fromEntries(Object.entries(cur).filter(([, at]) => Date.now() - at < TYPING_MS))), TYPING_MS + 50)
        },
      },
    )
    docRef.current = doc

    /** The document has the note's text: bring in what was typed before it loaded, and edits made elsewhere. */
    function ready() {
      const d = draftRef.current
      for (const field of ['title', 'body'] as const) {
        const ours = doc.text(field)
        const typed = d?.[field] ?? initial[field]
        if (typed !== initial[field] && typed !== ours && !optsRef.current.target?.readOnly) {
          const merged = field === 'body' ? mergeText(initial.body, ours, typed) : ours === initial.title ? typed : ours
          if (merged === null) optsRef.current.conflictCopy(d?.title ?? initial.title, typed)
          const value = merged ?? ours
          doc.edit(field, value)
          optsRef.current.setText(field, value)
        } else if (typed !== ours) optsRef.current.setText(field, ours)
      }
      if (doc.writer) takeOver()
    }

    /** Once this app is the writer of a loaded document: bring in an edit made elsewhere while nobody had it open live, then save the text back. */
    function takeOver() {
      if (tookOver || !doc.seeded || !doc.writer) return
      tookOver = true
      const cur = currentRef.current
      if (cur && cur.format === 'yjs' && !isLiveSave(cur) && (cur.title !== doc.text('title') || cur.body !== doc.text('body'))) {
        // We know what that edit started from only if the live document is still at its last save.
        if (textHash(doc.text('title'), doc.text('body')) === cur.yhash) mergeIn({ title: doc.text('title'), body: doc.text('body') }, cur)
        else optsRef.current.conflictCopy(cur.title, cur.body)
      }
      lastSeen.current = cur
      scheduleSave()
    }

    const leave = room.add(noteId, doc)
    const onHide = () => void (doc as unknown as { flush: () => Promise<void> }).flush()
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      clearTimeout(saveTimer.current)
      docRef.current = null
      const wasWriter = doc.writer
      const seeded = doc.seeded
      const text = seeded ? { title: doc.text('title'), body: doc.text('body') } : null
      const d = lastDraft.current
      void doc.close().then(({ unsent }) => {
        leave()
        if (!text || !d || d.id !== noteId) return
        // The writer saves the final text; an app with edits the server never got saves them the ordinary way
        // (the writer merges them in), so nothing typed is lost.
        if (wasWriter) optsRef.current.save({ ...d, ...text, format: 'yjs', yhash: textHash(text.title, text.body) })
        else if (unsent) optsRef.current.save({ ...d, ...text })
      })
      setStatus(null)
      setPeers([])
      setWriter(false)
      setTyping({})
    }
  }, [enabled, space, noteId, scheduleSave, mergeIn])

  // An edit made elsewhere reached the note while it's open here: the writer merges it in.
  const current = target?.current
  useEffect(() => {
    const doc = docRef.current
    if (!current || !doc?.seeded) return
    const prev = lastSeen.current
    lastSeen.current = current
    if (!doc.writer || !prev || prev.version === current.version || isLiveSave(current)) return
    if (current.title === doc.text('title') && current.body === doc.text('body')) return
    mergeIn({ title: prev.title, body: prev.body }, current)
    scheduleSave()
  }, [current, mergeIn, scheduleSave])

  // After others' edits are shown, put your cursor back where it was.
  useLayoutEffect(() => {
    const p = pendingSel.current
    if (!p) return
    pendingSel.current = null
    try {
      p.el.setSelectionRange(p.start, p.end)
    } catch {
      /* the field went away */
    }
  })

  const active = status === 'live' || status === 'offline'

  /** Your edit of the title or body: into the live document. */
  const edit = useCallback((field: Field, value: string) => {
    const doc = docRef.current
    if (doc?.seeded && !optsRef.current.target?.readOnly) doc.edit(field, value)
  }, [])

  /** What to save for a change made here: the writer saves the text too; others everything but the text. */
  const prepareSave = useCallback((next: Note): Note => {
    const doc = docRef.current
    if (!doc?.seeded) return next
    if (doc.writer) {
      const title = doc.text('title')
      const body = doc.text('body')
      return { ...next, title, body, format: 'yjs', yhash: textHash(title, body) }
    }
    const cur = currentRef.current
    return cur ? { ...next, title: cur.title, body: cur.body, format: cur.format, yhash: cur.yhash } : next
  }, [])

  const select = useCallback((at: CursorAt | null) => docRef.current?.setCursor(at), [])

  const others = useMemo(() => peers.filter((p) => p.conn !== me), [peers, me])
  const cursors = useMemo(() => docRef.current?.remoteCursors() ?? [], [cursorRev, draft?.body, draft?.title]) // eslint-disable-line react-hooks/exhaustive-deps
  const typingUsers = useMemo(() => Object.keys(typing), [typing])

  return { active, status, others, writer, typing: typingUsers, cursors, edit, prepareSave, select }
}
