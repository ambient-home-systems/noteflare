import { useCallback, useContext, useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { Bold, Camera, Code, CloudUpload, FileText, Globe, Heading2, Italic, LayoutTemplate, Printer, Share2, Link2, List, ListChecks, ListOrdered, Maximize2, Minimize2, Paperclip, Quote, TableOfContents } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Segmented } from '@/components/ui/segmented'
import { Tooltip } from '@/components/ui/tooltip'
import { continueList, formatEdit, formatShortcut, indentLines, insertNoteLink, insertTable, noteLinkQuery, noteLinkTrigger, replaceAllMatches, replaceMatch, sourceOffset, tableCellJump, toggleChecklist, type Edit, type FormatAction } from '@/lib/editing'
import { backlinks, HERE, inCode, linkCandidates, noteHref, noteLinkMarkdown, NoteLinksContext, parseNoteHref } from '@/lib/noteLinks'
import { searchText } from '@/lib/search'
import { isNote, isTemplate } from '@/lib/kinds'
import { CHIPS, noteFromTemplate, templateName } from '@/lib/templates'
import { isEmptyNote, toggleTask, type Note, type NotePatch } from '@/lib/notes'
import { contentChanged, noteSize } from '@/lib/noteModel'
import { noteDates } from '@/lib/crypto'
import { prefersReducedMotion, supportsViewTransitions, VT_CLASS } from '@/lib/motion'
import { hasOutline as headingsMakeOutline, markedRow, outlineRows, parseOutline, type Heading } from '@/lib/outline'
import { dateLocale, useI18n } from '@/i18n'
import { personName, useSpaceBoard } from '@/lib/spaces'
import { useInProtected } from '@/lib/protected'
import { NoteMarkdown } from './NoteMarkdown'
import { NoteLinkPicker, pickerRowId } from './NoteLinkPicker'
import { drawnHeading, NoteOutline, useSectionInView } from './NoteOutline'
import { cardName } from './NoteCard'
import { NoteActions, PinButton, type ExportKind } from './NoteActions'
import { shareNotes } from '@/lib/shareNotes'
import { ReminderMenu } from './ReminderMenu'
import { LabelMenu } from './LabelMenu'
import { CategoryIcon } from './CategoryIcon'
import { RemovableChip } from './RemovableChip'
import { categoryPath, type Categories } from '@/lib/categories'
import { loadAssets, noteFileName, noteHtml, noteMarkdown, noteMarkdownFile, noteNeeds, webPage } from '@/lib/exportNote'
import { downloadFile } from '@/lib/exportNotes'
import { discardPrint, preparePrint, printNeedsGesture, printNote, printPrepared, printUnavailable } from '@/lib/printNote'
import { ImagePlaceholder } from './ImagePlaceholder'
import { AttachmentStrip } from './AttachmentStrip'
import { caretPosition, LiveCarets, personColor } from './LiveCarets'
import { useFollowNote } from '@/lib/followNote'
import { useLiveNote, type LiveTarget } from '@/lib/live/useLiveNote'
import type { LiveStatus, Peer } from '@/lib/live/liveDoc'
import { colorVar } from './noteColors'
import { AttachmentError, formatBytes, uploadAttachment, useAttachments } from '@/lib/attachments'
import { api, isQuotaError } from '@/lib/api'
import { ResumeMismatchError, unfinishedHeader, UploadGate } from '@/lib/files'
import { forgetUpload, rememberUpload, unfinishedFor, type UnfinishedUpload } from '@/lib/unfinishedUploads'
import { cn } from '@/lib/utils'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { PHONE_QUERY } from '@/lib/phone'
import { useAutoGrow } from '@/hooks/useAutoGrow'
import { isMac } from '@/lib/platform'
import { editFontNow, readEditorWide, saveEditorWide, subscribeEditFont } from '@/lib/desktopPrefs'
import { FindBar, FindMarks, useFind } from './FindBar'

interface Props {
  note: Note | null
  /** View-transition name shared with the card/button that opened the editor, so it grows out of it. */
  transitionName?: string
  allLabels: string[]
  categories: Categories
  /** Make a category with this name; returns its id. */
  onCreateCategory: (name: string) => string
  /** 'saving' while a change is being encrypted/pushed; 'local' when offline and saved only on this device. */
  saveState: 'saving' | 'local' | 'idle'
  onSave: (note: Note) => void
  onClose: (note: Note) => void
  onDeleteForever: (id: string) => void
  /** A new note from the "Take a note…" bar: start a checklist, or open the file picker. */
  startWith?: 'checklist' | 'attach'
  onCopy: (note: Note) => void
  /** The note as the notebook has it now: a change made elsewhere while it's open shows up here (src/lib/followNote.ts). */
  current?: Note
  /** Keep text that couldn't be merged, as a note of its own. */
  conflictCopy?: (title: string, body: string) => void
  /** Edited live with the other apps that have the note open: others in a shared notebook, or your other devices (see src/lib/live). */
  live?: Omit<LiveTarget, 'current'> | null
  /** Always holds the newest draft, so the notebook can keep it if the editor fails (EditorBoundary). */
  draftSink?: { current: Note | null }
  /** Links to other notes: where this note lives, what can be linked to, and how to make a note to link. Absent: no picker. */
  links?: {
    /** The router's notation: null (My notes), 'protected', or a shared notebook's id. */
    notebook: string | null
    /** This notebook's notes. */
    notes: readonly Note[]
    /** Make and save a note with this title (in this folder) to link to; absent for a viewer. */
    create?: (title: string, category?: string) => Note
  }
  /** The board's search when this note was opened from it: the note opens with it in the find bar. */
  findQuery?: string
  /** This notebook's templates: a new, empty note offers them as chips under its text (docs/PLAN.md section 16). */
  templates?: readonly Note[]
  /** Opens the Templates dialog ("All templates…"); absent where templates can't be used (a viewer). */
  onAllTemplates?: () => void
  /** Save as template, in More; absent where templates can't be made. */
  onSaveTemplate?: (note: Note) => void
  /** A note just made from a template: where its `{{cursor}}` was, so the caret starts there. */
  caretAt?: number
}

/** "Linked from" shows this many before "Show all". */
const BACKLINKS_SHOWN = 5

/** Find in note: the bar, what's typed in it, and the replace row. */
interface FindState {
  open: boolean
  query: string
  replacement: string
  replacing: boolean
  /** Opened with a search carried in from the board: closed again quietly if the text has none of it. */
  seeded: boolean
}
const startFind = (q?: string): FindState => ({ open: !!q, query: q ?? '', replacement: '', replacing: false, seeded: !!q })

/** Nothing folded in Contents: one Set for every note, so the rows' memo holds. */
const NO_FOLDS: ReadonlySet<string> = new Set()

/**
 * Existing notes with text open in reading mode, as their card shows them (the card grows into the
 * editor, and checkboxes and links work straight away); new and empty ones open for typing. A click
 * on the text switches to editing there.
 */
const opensInPreview = (note: Note | null) => !!note?.body && note.version > 0

export function NoteEditor({ note, transitionName, allLabels, categories, onCreateCategory, saveState, onSave, onClose, onDeleteForever, onCopy, startWith, current, conflictCopy, live: liveTarget, draftSink, links, findQuery, templates, onAllTemplates, onSaveTemplate, caretAt }: Props) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<Note | null>(note)
  const [previewState, setPreview] = useState(() => opensInPreview(note))
  // A viewer in a shared notebook reads; nothing in the editor changes the note.
  const space = useSpaceBoard()
  const inProtected = useInProtected()
  const readOnly = !!space?.readOnly
  // In the trash a note only reads, like a viewer's: Restore it to edit (UX-25).
  const locked = readOnly || !!draft?.trashedAt
  const preview = previewState || locked
  // Take the opened note during render, not in an effect: the dialog must be in the
  // DOM when the view transition captures the new state, or the backdrop isn't its
  // own layer and the header and cards show through it while the editor opens.
  const [draftId, setDraftId] = useState(note?.id)
  // The `[[` picker: where its `[[` starts, the row highlighted, and the caret (the query runs from the brackets to it).
  const [picker, setPicker] = useState<{ from: number; active: number; caret: number } | null>(null)
  const [allBacklinks, setAllBacklinks] = useState(false)
  // Contents: the column on wide screens stays as you left it from note to note, until NoteFlare locks.
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [outlineSheet, setOutlineSheet] = useState(false)
  // What's folded, per note id, as hashes (never the headings' words); in memory until NoteFlare locks.
  const [folds, setFolds] = useState<ReadonlyMap<string, ReadonlySet<string>>>(() => new Map())
  // Find in note (docs/PLAN.md section 12). In memory only: never stored, never in the address.
  const [find, setFind] = useState<FindState>(() => startFind(findQuery))
  // Aa stays as set from note to note, until NoteFlare locks.
  const [findExact, setFindExact] = useState(false)
  if (note?.id !== draftId) {
    setDraftId(note?.id)
    setDraft(note)
    setPreview(opensInPreview(note))
    setPicker(null)
    setAllBacklinks(false)
    setOutlineSheet(false)
    // Every note starts with its own bar, so nothing typed in a Protected note's shows outside it.
    setFind(startFind(findQuery))
  }
  const linking = useContext(NoteLinksContext)
  const pickerId = useId()
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const titleRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  // The reading-mode wrapper around NoteMarkdown, where Contents finds the drawn headings.
  const textRef = useRef<HTMLDivElement>(null)
  const findBar = useRef<HTMLDivElement>(null)
  const findInput = useRef<HTMLInputElement>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  // The heading picked in the sheet, gone to once the sheet has closed and let go of focus.
  const pickedHeading = useRef<Heading | null>(null)
  const outlineId = useId()
  // Contents is a column beside the text from here up; below, a dialog of its own.
  const wide = useMediaQuery('(min-width: 1024px)')
  // Phones: the toolbar keeps the everyday buttons and puts the rest in a ⋯ menu, so nothing is cut off.
  const narrow = useMediaQuery(PHONE_QUERY)
  const coarse = useMediaQuery('(pointer: coarse)')
  // Expanded: most of a desktop screen, the text in a readable column. Kept on this device; phones are full-screen already.
  const [wideChoice, setWideChoice] = useState(readEditorWide)
  const expanded = wideChoice && !narrow
  const toggleExpanded = () => setWideChoice((wide) => saveEditorWide(!wide))
  // Proportional or monospace (Settings → General); an open note follows a change there at once.
  const editFont = useSyncExternalStore(subscribeEditFont, editFontNow)
  const fileInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const attachments = useAttachments()
  const [uploads, setUploads] = useState<{ key: string; name: string; preview?: string; progress: number; controller: AbortController; gate: UploadGate; paused: boolean }[]>([])
  const running = useRef(new Set<AbortController>())
  /** Server ids of the uploads running here, so they aren't also offered as unfinished. */
  const activeIds = useRef(new Set<string>())
  // Uploads of this note cut off by a reload: finished by picking the same file again.
  const [unfinished, setUnfinished] = useState<{ record: UnfinishedUpload; name: string; sent: number }[]>([])
  const [unfinishedSeq, setUnfinishedSeq] = useState(0)
  const refreshUnfinished = () => setUnfinishedSeq((n) => n + 1)
  const resumeInput = useRef<HTMLInputElement>(null)
  const resumeTarget = useRef<UnfinishedUpload | null>(null)
  // Closing the note (or switching to another) cancels what is still uploading.
  useEffect(
    () => () => {
      for (const c of running.current) c.abort()
    },
    [draftId],
  )
  // The newest draft, for work that finishes after an await (uploads).
  const draftRef = useRef<Note | null>(note)
  draftRef.current = draft
  if (draftSink) draftSink.current = draft

  // Grow with the text where CSS field-sizing isn't there (M-06); the title only where it wraps.
  useAutoGrow(bodyRef)
  useAutoGrow(titleRef, narrow)

  const live = useLiveNote({
    target: liveTarget ? { ...liveTarget, current } : null,
    draft,
    bodyRef,
    titleRef,
    setText: (field, text) => {
      const prev = draftRef.current
      if (!prev || prev[field] === text) return
      const next = { ...prev, [field]: text }
      draftRef.current = next
      setDraft(next)
    },
    save: (n) => onSave(n),
    conflictCopy: (title, body) => conflictCopy?.(title, body),
  })
  // A change made elsewhere while the note is open: merged into what's here, not saved over.
  useFollowNote({
    current,
    draft,
    liveText: live.active,
    bodyRef,
    titleRef,
    show: (next) => {
      draftRef.current = next
      setDraft(next)
    },
    save: (next) => onSave(live.prepareSave(next)),
    conflictCopy,
  })

  useEffect(() => {
    const key = attachments?.space?.key ?? attachments?.dek
    if (!draftId || !key) return setUnfinished([])
    let live = true
    const records = unfinishedFor(draftId).filter((r) => !activeIds.current.has(r.progress.id) && r.space === attachments?.space?.id)
    void Promise.all(
      records.map(async (record) => {
        try {
          const header = await unfinishedHeader(key, record.progress)
          const sent = Math.min(1, (record.progress.parts.length * record.progress.partSize) / record.progress.size)
          return { record, name: header.name || t('att.unnamed'), sent }
        } catch {
          return null // another key: not for this notebook
        }
      }),
    ).then((list) => live && setUnfinished(list.filter((x) => x !== null)))
    return () => {
      live = false
    }
  }, [draftId, attachments?.dek, attachments?.space, unfinishedSeq]) // eslint-disable-line react-hooks/exhaustive-deps

  const focusBody = (atEnd = true) =>
    requestAnimationFrame(() => {
      const el = bodyRef.current
      if (!el) return
      el.focus()
      if (atEnd) el.setSelectionRange(el.value.length, el.value.length)
    })
  /** The caret at `at` in the text (where a template's `{{cursor}}` was), scrolled into view. */
  const caretTo = (at: number) =>
    requestAnimationFrame(() => {
      const el = bodyRef.current
      const scroller = scrollRef.current
      if (!el) return
      el.focus({ preventScroll: true })
      el.setSelectionRange(at, at)
      if (scroller) {
        const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop + caretPosition(el, at).top
        if (top < scroller.scrollTop || top > scroller.scrollTop + scroller.clientHeight - 40) scroller.scrollTop = Math.max(0, top - 40)
      }
    })
  // A note made from a template in the Templates dialog: the caret starts where its {{cursor}} was.
  useEffect(() => {
    if (caretAt !== undefined) caretTo(caretAt)
  }, [draftId]) // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * A key typed while the note is open to read starts editing with it: the character goes at the end of
   * the text, and typing carries on there. Keys meant for a field, a button, a menu or another dialog
   * keep theirs.
   */
  const typeRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => {})
  typeRef.current = (e) => {
    if (!draft || !preview || locked) return
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.key.length !== 1) return
    const el = e.target as HTMLElement
    if (el.closest('input, textarea, select, button, a, summary, [contenteditable], [role=menu], [role=listbox], [role=radio], [role=tab], [role=alertdialog]')) return
    if (el.closest('[role=dialog]') && !el.closest('[data-note-editor]')) return
    e.preventDefault()
    const body = (draftRef.current ?? draft).body + e.key
    flushSync(() => setPreview(false))
    change({ body })
    const ta = bodyRef.current
    if (!ta) return
    ta.focus()
    requestAnimationFrame(() => ta.setSelectionRange(ta.value.length, ta.value.length))
  }
  useEffect(() => {
    if (!preview || locked || !draftId) return
    const onKey = (e: globalThis.KeyboardEvent) => typeRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview, locked, draftId])

  const edit = (mode: 'edit' | 'preview') => {
    if (locked) return
    setPreview(mode === 'preview')
    if (mode === 'edit') focusBody()
  }

  /**
   * A click on the text in reading mode: start editing with the caret where the click was, the
   * clicked line kept where it was on screen. Links, checkboxes, pictures, files and diagrams keep
   * their own click, and a drag that selected text stays a selection. A drawn formula starts editing
   * at its source. The textarea is rendered and focused within the click, so phones open the keyboard.
   */
  const editAt = (e: MouseEvent<HTMLDivElement>) => {
    if (locked || e.button !== 0) return
    const target = e.target as HTMLElement
    const formula = target.closest<HTMLElement>('[data-tex]')
    if (!formula && target.closest('a, input, button, label, summary, img, video, audio, [data-media], [data-drawn]')) return
    if (!window.getSelection()?.isCollapsed) return
    const body = draft?.body ?? ''
    // A formula: its source in the text (the first with that TeX), the caret after it.
    const tex = formula?.dataset.tex
    const at = tex ? (body.indexOf(tex) >= 0 ? body.indexOf(tex) + tex.length : null) : previewOffset(e.currentTarget, e.clientX, e.clientY, body)
    startEditing(at, e.clientY)
  }

  /**
   * The empty space under a note open to read: a tap there starts editing at the end. A note mostly
   * drawn (a diagram, formulas) has little text to tap, and on phones there's no Edit switch.
   */
  const editBelow = (e: MouseEvent<HTMLDivElement>) => {
    if (!preview || locked || e.button !== 0 || e.target !== e.currentTarget) return
    if (!window.getSelection()?.isCollapsed) return
    startEditing(null, e.clientY)
  }

  /** Switch to editing within this click, the caret at `at` (or the end), the line at `clientY` kept where it was. */
  const startEditing = (at: number | null, clientY: number) => {
    const scroller = scrollRef.current
    const fromTop = scroller ? clientY - scroller.getBoundingClientRect().top : 0
    flushSync(() => setPreview(false))
    const el = bodyRef.current
    if (!el) return
    const caret = at ?? el.value.length
    el.focus({ preventScroll: true })
    el.setSelectionRange(caret, caret)
    if (scroller) {
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      scroller.scrollTop = top + caretPosition(el, caret).top - fromTop
    }
  }

  const checklist = () => {
    const el = bodyRef.current
    if (preview || !el) {
      setPreview(false)
      requestAnimationFrame(() => {
        const t = bodyRef.current
        if (!t) return
        t.focus()
        t.setSelectionRange(t.value.length, t.value.length)
        // Start a new checklist item below existing text rather than converting the last line.
        const v = t.value
        if (v && !v.endsWith('\n')) applyTo(t, { from: v.length, to: v.length, text: '\n', selStart: v.length + 1, selEnd: v.length + 1 })
        applyTo(t, toggleChecklist(t.value, t.selectionStart, t.selectionEnd))
      })
      return
    }
    applyTo(el, toggleChecklist(el.value, el.selectionStart, el.selectionEnd))
  }

  // The "Take a note…" bar's New checklist and Attach, once, when the new note opens.
  const started = useRef<string | null>(null)
  useEffect(() => {
    if (!startWith || !draftId || started.current === draftId || note?.version !== 0) return
    started.current = draftId
    const timer = window.setTimeout(() => (startWith === 'attach' ? fileInput.current?.click() : checklist()), 50)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per new note
  }, [draftId, startWith])

  /** A format bar button: Markdown around the selection, as one native edit (Ctrl+Z undoes it). */
  const format = (action: FormatAction) => {
    const el = bodyRef.current
    if (!el) return
    applyTo(el, formatEdit(el.value, el.selectionStart, el.selectionEnd, action, t('fmt.linkText')))
  }

  /** A table of `cols` × `rows` (header included) at the cursor; in reading mode, at the end of the note. */
  const addTable = (cols: number, rows: number) => {
    const put = (el: HTMLTextAreaElement) =>
      applyTo(el, insertTable(el.value, el.selectionStart, el.selectionEnd, cols, rows, (n) => t('ed.tableColumn', { n })))
    const el = bodyRef.current
    if (preview || !el) {
      setPreview(false)
      requestAnimationFrame(() => {
        const ta = bodyRef.current
        if (!ta) return
        ta.focus()
        ta.setSelectionRange(ta.value.length, ta.value.length)
        put(ta)
      })
      return
    }
    put(el)
  }

  const onBodyKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    if (e.nativeEvent.isComposing) return
    // The `[[` picker has ↑ ↓ Enter and Tab while it's open (Esc is its own: it closes as the top layer).
    if (pickerOpen && picker && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (!pickerRows) return
        const step = e.key === 'ArrowDown' ? 1 : -1
        return setPicker({ ...picker, active: (picker.active + step + pickerRows) % pickerRows })
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && pickerRows) {
        e.preventDefault()
        const n = candidates[picker.active]
        return n ? pickNote(n) : createAndLink()
      }
    }
    const mod = e.metaKey || e.ctrlKey
    // Ctrl/⌘+Enter (save and close) and Ctrl/⌘+Shift+Enter (expand) are the editor's, wherever focus is in it (below).
    if (mod && e.key === 'Enter') return
    // Ctrl/⌘+B, I, K, E, Shift+7, Shift+8, Shift+L: the format bar's buttons (ED-02).
    const action = formatShortcut(e)
    if (action) {
      e.preventDefault()
      return applyTo(el, formatEdit(el.value, el.selectionStart, el.selectionEnd, action, t('fmt.linkText')))
    }
    if (e.key === 'Enter' && !e.shiftKey && !mod && !e.altKey) {
      const ed = continueList(el.value, el.selectionStart, el.selectionEnd)
      if (ed) (e.preventDefault(), applyTo(el, ed))
      return
    }
    if (e.key === 'Tab' && !mod && !e.altKey && !el.value.slice(el.selectionStart, el.selectionEnd).includes('\n')) {
      // In a table: the next (Shift: previous) cell, or a new row after the last one.
      const jump = tableCellJump(el.value, el.selectionStart, e.shiftKey)
      if (jump) return (e.preventDefault(), applyTo(el, jump))
    }
    if (e.key === 'Tab' && !mod && !e.altKey) {
      // Indent only inside lists or multi-line selections, so Tab still moves focus elsewhere.
      const { value, selectionStart: a, selectionEnd: b } = el
      const multi = value.slice(a, b).includes('\n')
      const ls = value.lastIndexOf('\n', a - 1) + 1
      const inList = /^\s*([-*+]|\d+[.)])\s/.test(value.slice(ls))
      if (multi || inList) (e.preventDefault(), applyTo(el, indentLines(value, a, b, e.shiftKey)))
    }
  }

  // Measured a beat behind typing: a long note is re-serialized to see how close it is to the limit.
  const measured = useDeferredValue(draft)
  const size = useMemo(() => (measured ? noteSize(measured) : null), [measured])

  // ------------------------------------------------------------ Contents (docs/PLAN.md section 11)

  const outline = useMemo(() => parseOutline(measured?.body ?? ''), [measured?.body])
  const folded = (draftId && folds.get(draftId)) || NO_FOLDS
  const outlineList = useMemo(() => outlineRows(outline, folded), [outline, folded])
  const hasOutline = headingsMakeOutline(outline)
  const column = hasOutline && outlineOpen && wide
  const sheet = hasOutline && outlineSheet && !wide
  const section = useSectionInView({ enabled: !!draft && preview && (column || sheet), scroller: scrollRef, text: textRef, headings: outline })
  const marked = markedRow(outlineList, section.active)?.key ?? null

  // One function for the note's life, so the drawn note isn't rebuilt each time the editor renders
  // (its links and checkboxes would be new nodes, and the find bar's marks would point at nothing).
  const toggleRef = useRef<(i: number) => void>(() => {})
  toggleRef.current = (i) => change({ body: toggleTask((draftRef.current ?? draft)?.body ?? '', i) })
  const onToggleTask = useCallback((i: number) => toggleRef.current(i), [])

  // ------------------------------------------------------------ find in note (docs/PLAN.md section 12)

  const canReplace = !locked
  const replaceRow = find.open && canReplace && !preview && (narrow || find.replacing)
  const finder = useFind({ open: find.open, query: find.query, exact: findExact, preview, body: draft?.body ?? '', noteId: draftId, bodyRef, textRef, scrollRef })

  // A search carried in: shown with its first match in view, or not at all when the text has none of it. Nothing takes focus.
  useEffect(() => {
    if (!find.seeded || !finder.ready) return
    setFind((f) => (f.seeded ? { ...f, open: finder.count > 0, seeded: false } : f))
  }, [find.seeded, finder.ready, finder.count])

  /** Opens the bar (with the replace row), starting from what's selected on one line, and puts focus in it. */
  const openFind = (replace = false) => {
    let selected = ''
    const el = bodyRef.current
    if (!preview && el && document.activeElement === el) selected = el.value.slice(el.selectionStart, el.selectionEnd)
    else if (preview) {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.anchorNode && textRef.current?.contains(sel.anchorNode)) selected = sel.toString()
    }
    const query = selected && !selected.includes('\n') && selected.length <= 200 ? selected : find.query
    flushSync(() => {
      if (replace && preview && canReplace) setPreview(false)
      setFind((f) => ({ ...f, open: true, seeded: false, query, replacing: f.replacing || replace }))
    })
    const field = replace && query && replaceInput.current ? replaceInput.current : findInput.current
    field?.focus()
    field?.select()
  }

  /** Closes the bar. Editing, the text gets focus with the current match selected; reading, the note keeps the keyboard. */
  const closeFind = () => {
    const el = bodyRef.current
    if (!preview && el) {
      const now = finder.currentNow()
      const m = now.matches[now.index]
      el.focus({ preventScroll: true })
      if (m) el.setSelectionRange(m.start, m.end)
    } else findBar.current?.closest<HTMLElement>('[data-note-editor]')?.focus({ preventScroll: true })
    setFind((f) => ({ ...f, open: false, seeded: false }))
  }

  /**
   * Ctrl/⌘+F opens the bar; Ctrl+H (⌘⌥F on a Mac, where ⌘H hides the app) opens it to replace. A second
   * Ctrl/⌘+F with focus in the bar is the browser's own find. Menus and other dialogs keep their keys.
   */
  const findKeyRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => {})
  findKeyRef.current = (e) => {
    if (e.defaultPrevented || e.isComposing) return
    // Ctrl/⌘+Enter saves and closes from anywhere in the note, not only from its text: a toolbar button, the
    // find bar, or nothing focused at all. Ctrl/⌘+Shift+Enter expands or shrinks it (desktop only). Its menus,
    // the `[[` list and dialogs opened from it keep their keys.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'Enter') {
      const target = e.target instanceof Element ? e.target : document.activeElement
      if (target?.closest('[role=menu], [role=listbox]')) return
      if (target?.closest('[role=dialog], [role=alertdialog]') && !target.closest('[data-note-editor]')) return
      if (e.shiftKey) {
        if (narrow) return
        e.preventDefault()
        return toggleExpanded()
      }
      e.preventDefault()
      const note = draftRef.current
      if (note) onClose(note)
      return
    }
    // Ctrl/⌘+P prints the open note, not the page around it (docs/PLAN.md section 18).
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p' && draftRef.current && isNote(draftRef.current)) {
      const target = e.target instanceof Element ? e.target : document.activeElement
      if (target?.closest('[role=dialog], [role=alertdialog]') && !target.closest('[data-note-editor]')) return
      e.preventDefault()
      void runExport('print')
      return
    }
    const isFind = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f'
    const isReplace = canReplace && (isMac ? e.metaKey && e.altKey && !e.ctrlKey && e.code === 'KeyF' : e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.key.toLowerCase() === 'h')
    if (!isFind && !isReplace) return
    const el = e.target instanceof Element ? e.target : document.activeElement
    if (el?.closest('[role=menu]')) return
    if (el?.closest('[role=dialog], [role=alertdialog]') && !el.closest('[data-note-editor]')) return
    if (isFind && findBar.current?.contains(el)) return
    e.preventDefault()
    openFind(isReplace)
  }
  useEffect(() => {
    if (!draftId) return
    const onKey = (e: globalThis.KeyboardEvent) => findKeyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [draftId])

  /**
   * Print, Download and Copy as (docs/PLAN.md section 18), from what's in the editor now. Viewers too,
   * and Protected notes while Protected is open: they can already read them.
   */
  const printWords = () => ({ picture: t('exp.picture'), diagram: t('diagram.name') })
  /** Print and export opened: on WebKit, draw the note for printing now, so the tap on Print can print at once. */
  const getPrintReady = () => {
    const note = draftRef.current
    if (note && printNeedsGesture()) void preparePrint(note, attachments?.dek ?? null, printWords()).catch(() => {})
  }
  /**
   * Print. WebKit (every browser on iPhone and iPad, and Safari) ignores print() unless it's called
   * during the tap, so there it prints the note drawn ahead, or, when that isn't ready (or the text
   * changed), draws it and offers a Print button whose tap prints.
   */
  const printNow = (note: Note, told: (missing: number, leftOut: number) => string | undefined) => {
    const dek = attachments?.dek ?? null
    // The Home Screen app on iPhone and iPad can't print at all: say so, and offer the note as a web page.
    if (printUnavailable()) {
      setPrintAsk({ note, unavailable: true })
      void webPageFile(note).then((file) => setPrintAsk((ask) => (ask && ask.note === note ? { ...ask, file } : ask)), () => {})
      return
    }
    if (!printNeedsGesture()) {
      const id = toast.loading(t('exp.preparing'))
      return void printNote(note, dek, printWords())
        .then((r) => {
          const said = told(r.missing, r.leftOut)
          if (said) toast(said)
        })
        .catch(() => toast.error(t('exp.failed')))
        .finally(() => toast.dismiss(id))
    }
    // Synchronously, in the tap: print what's ready.
    if (printPrepared(note)) return
    // Not ready: draw it, then ask once more. That tap prints. (A dialog, not a toast: on a phone the
    // editor covers the toasts.)
    const id = toast.loading(t('exp.preparing'))
    preparePrint(note, dek, printWords()).then(
      (ready) => {
        toast.dismiss(id)
        setPrintAsk({ note, said: told(ready.missing, ready.leftOut) })
      },
      () => toast.error(t('exp.failed'), { id }),
    )
  }
  /** The note drawn for printing after a tap that came too early: the next tap on Print prints it. */
  const [printAsk, setPrintAsk] = useState<{ note: Note; said?: string; unavailable?: boolean; file?: File } | null>(null)
  /** The note as one web page, as a file (Download web page's), to share where printing isn't available. */
  const webPageFile = async (note: Note) => {
    const r = await loadAssets(note, attachments?.dek ?? null, { math: 'mathml', words: printWords() })
    const html = webPage(note, r.assets, { lang: document.documentElement.lang || 'en', leftOut: r.leftOut.length ? t('exp.leftOut', { names: r.leftOut.join(', ') }) : undefined })
    return new File([html], `${noteFileName(note)}.html`, { type: 'text/html' })
  }
  /** Share it (from the tap: iOS needs that too); where sharing files isn't possible, download it. */
  const shareWebPage = (file: File) => {
    if (navigator.canShare?.({ files: [file] })) return void navigator.share({ files: [file], title: file.name }).catch(() => {})
    downloadFile(file.name, file, 'text/html')
  }
  const printButton = useRef<HTMLButtonElement>(null)
  // The note drawn for printing goes with the note: closing it, switching to another, NoteFlare locking.
  useEffect(
    () => () => {
      discardPrint()
      setPrintAsk(null)
    },
    [draftId],
  )

  const runExport = async (kind: ExportKind) => {
    const note = draftRef.current
    if (!note) return
    const dek = attachments?.dek ?? null
    const words = printWords()
    const told = (missing: number, leftOut: number) =>
      [missing && t('exp.missing', { n: missing }), leftOut && t('exp.leftOutCount', { n: leftOut })].filter(Boolean).join(' · ') || undefined
    // Before any await: on WebKit the print must happen within this tap.
    if (kind === 'print') return printNow(note, told)
    // The share sheet too opens only within the tap (M-12): the note's text, as Copy as Markdown gives it.
    if (kind === 'share') {
      if ((await shareNotes([note])) === 'failed') toast.error(t('exp.shareFailed'))
      return
    }
    try {
      if (kind === 'copyMarkdown') {
        await navigator.clipboard.writeText(noteMarkdown(note))
        return void toast(t('exp.copied'))
      }
      if (kind === 'copyHtml') {
        // Mail and documents take the formatting; pictures stay out (their addresses mean nothing there).
        const pictures = noteNeeds(note.body).pictures.length
        const html = noteHtml(note, { words })
        await navigator.clipboard.write([
          new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([noteMarkdown(note)], { type: 'text/plain' }) }),
        ])
        return void toast(t('exp.copied'), { description: pictures ? t('exp.noPictures', { n: pictures }) : undefined })
      }
      if (kind === 'markdown') {
        const f = await noteMarkdownFile(note, dek, categoryPath(note.category, categories))
        downloadFile(f.name, f.data, f.type)
        return void toast(t('exp.downloaded'), { description: told(f.missing, f.leftOut) })
      }
      const r = await loadAssets(note, dek, { math: 'mathml', words })
      const html = webPage(note, r.assets, { lang: document.documentElement.lang || 'en', leftOut: r.leftOut.length ? t('exp.leftOut', { names: r.leftOut.join(', ') }) : undefined })
      downloadFile(`${noteFileName(note)}.html`, html, 'text/html')
      toast(t('exp.downloaded'), { description: told(r.missing, r.leftOut.length) })
    } catch {
      toast.error(kind.startsWith('copy') ? t('exp.copyFailed') : t('exp.failed'))
    }
  }

  /** Replace the current match, found again in the text as it is now, and go on to the next. */
  const replaceOne = () => {
    const el = bodyRef.current
    if (!el || !canReplace) return
    const now = finder.currentNow()
    const m = now.matches[now.index]
    if (!m || now.words) return
    const back = document.activeElement as HTMLElement | null
    applyTo(el, replaceMatch(m, find.replacement))
    // Not the same match again when the new text holds the old.
    finder.continueFrom(m.start + find.replacement.length)
    back?.focus()
  }
  /** Every match replaced as one edit: one Undo takes it back. */
  const replaceAll = () => {
    const el = bodyRef.current
    if (!el || !canReplace) return
    const now = finder.currentNow()
    if (now.words) return
    const edit = replaceAllMatches(el.value, now.matches, find.replacement)
    if (!edit) return
    const back = document.activeElement as HTMLElement | null
    applyTo(el, edit)
    finder.continueFrom(edit.selStart)
    back?.focus()
    toast(t('find.replaced', { n: now.matches.length }))
  }

  // ------------------------------------------------------------ links to notes

  const linkQuery = picker && links && draft && !preview && !locked ? noteLinkQuery(draft.body, picker.from, picker.caret) : null
  const candidates = useMemo(
    () => (linkQuery === null || !links || !draft ? [] : linkCandidates(links.notes, linkQuery, draft.id, (n) => cardName(n, ''))),
    [linkQuery, links, draft?.id], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const createTitle = useMemo(() => {
    const title = linkQuery?.trim()
    if (!title || !links?.create) return null
    const folded = searchText(title).trim()
    const taken = links.notes.some((n) => isNote(n) && !n.trashedAt && searchText(cardName(n, '')).trim() === folded)
    return taken ? null : title
  }, [linkQuery, links])
  const pickerRows = candidates.length + (createTitle ? 1 : 0)
  const pickerOpen = linkQuery !== null
  const backs = useMemo(
    () => (links && draft && draft.version > 0 ? backlinks(links.notes, links.notebook, draft.id) : []),
    [links, draft?.id, draft?.version], // eslint-disable-line react-hooks/exhaustive-deps
  )

  /** The caret moved or the text changed: the picker follows, or closes when what's before the caret isn't `[[…` any more. */
  const followPicker = (el: HTMLTextAreaElement) => {
    if (!picker) return
    const caret = el.selectionStart
    if (el.selectionEnd !== caret || noteLinkQuery(el.value, picker.from, caret) === null) return setPicker(null)
    if (caret !== picker.caret) setPicker({ ...picker, caret, active: 0 })
  }

  /**
   * A tap on the list of notes is under way. On iPhone and iPad a tap can take focus from the text
   * before its click arrives; the list mustn't close on that blur, or the pick lands nowhere.
   */
  const picking = useRef(false)
  const pickStart = () => {
    picking.current = true
    window.setTimeout(() => (picking.current = false), 800)
  }
  /** Put a link to `n` in place of the `[[…` typed so far (and `]]` right after, if typed too). */
  const pickNote = (n: Note) => {
    const el = bodyRef.current
    if (!el || !picker || !links) return
    picking.current = false
    // Where the `[[…` ends: the caret, or, when the tap took focus from the text, where it was.
    const caret = document.activeElement === el ? el.selectionStart : picker.caret
    const to = el.value.slice(caret, caret + 2) === ']]' ? caret + 2 : caret
    setPicker(null)
    applyTo(el, insertNoteLink(el.value, picker.from, to, noteHref({ notebook: links.notebook, id: n.id }), cardName(n, t('card.untitled'))))
  }
  const createAndLink = () => {
    if (!createTitle || !links?.create || !draft) return
    pickNote(links.create(createTitle, draft.category))
  }

  /** The format bar's Link to note…: `[[` (and the selected words, as what to look for) at the caret, and the picker open. */
  const linkToNote = () => {
    const el = bodyRef.current
    if (!el) return
    const { value, selectionStart: a, selectionEnd: b } = el
    const selection = value.slice(a, b)
    const text = '[[' + (selection.includes('\n') ? '' : selection)
    applyTo(el, { from: a, to: b, text, selStart: a + text.length, selEnd: a + text.length })
    setPicker({ from: a, active: 0, caret: a + text.length })
  }

  /**
   * A NoteFlare note's address pasted into the text: a link with the note's title (or the selected
   * words). Inside a link's `](` it goes in as the address, written the way links are kept.
   */
  const pasteNoteLink = (el: HTMLTextAreaElement, pasted: string): boolean => {
    const text = pasted.trim()
    if (!text || /\s/.test(text)) return false
    const ref = parseNoteHref(text, HERE)
    const { value, selectionStart: a, selectionEnd: b } = el
    if (!ref || inCode(value, a)) return false
    const href = noteHref(ref)
    if (value.slice(a - 2, a) === '](') {
      applyTo(el, { from: a, to: b, text: href, selStart: a + href.length, selEnd: a + href.length })
      return true
    }
    // Only a note that can be read now: never a closed Protected's, nor one from a notebook you're not in.
    const target = linking?.find(ref)
    if (!target) return false
    const selection = value.slice(a, b)
    const title = selection.trim() && !selection.includes('\n') ? selection : cardName(target, t('card.untitled'))
    const md = noteLinkMarkdown(title, href)
    applyTo(el, { from: a, to: b, text: md, selStart: a + md.length, selEnd: a + md.length })
    return true
  }

  if (!draft) return null
  const isNew = draft.version === 0
  const morph = !!transitionName && supportsViewTransitions()

  const change = (patch: NotePatch, closeAfter = false) => {
    const prev = draftRef.current ?? draft
    const next = { ...prev, ...patch, updatedAt: Date.now() }
    if (contentChanged(prev, next)) delete next.importedUpdatedAt
    draftRef.current = next
    if (draftSink) draftSink.current = next
    setDraft(next)
    // Live: the text goes through the note's live document; what's saved depends on who saves the text back.
    if (patch.title !== undefined) live.edit('title', next.title)
    if (patch.body !== undefined) live.edit('body', next.body)
    if (!isNew || !isEmptyNote(next)) onSave(live.prepareSave(next))
    if (closeAfter) onClose(live.prepareSave(next))
  }
  const template = isTemplate(draft)
  // A new, empty note offers the notebook's templates; they go once something is typed.
  const offerTemplates = !locked && isNew && !template && isEmptyNote(draft) && (!!templates?.length || !!onAllTemplates)
  /** Fill this empty note from a template, and put the caret where its {{cursor}} was (else at the end). */
  const startFrom = (tpl: Note) => {
    const { note: filled, caret } = noteFromTemplate(draft, tpl, new Date(), dateLocale())
    change({ title: filled.title, body: filled.body, color: filled.color, labels: filled.labels })
    caretTo(caret ?? filled.body.length)
  }
  /** Where your cursor is in a field, for the others with the note open. */
  const selected = (field: 'title' | 'body', el: HTMLInputElement | HTMLTextAreaElement) =>
    live.active && live.select({ field, anchor: el.selectionStart ?? 0, head: el.selectionEnd ?? 0 })

  const canAttach = !!attachments?.enabled && !locked

  /** Contents: go to a heading. Reading, scroll to it; editing, put the caret at the end of its line. */
  const goToHeading = (h: Heading, focusIt: boolean) => {
    const scroller = scrollRef.current
    if (!scroller) return
    if (preview) {
      const node = drawnHeading(textRef.current, outline, h)
      if (!node) return
      section.hold(h.index)
      const top = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8
      scroller.scrollTo({ top, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      if (focusIt) {
        node.tabIndex = -1
        node.focus({ preventScroll: true })
      }
      return
    }
    const el = bodyRef.current
    if (!el) return
    // Offsets as the text is at this moment, not as it was a render ago.
    const now = parseOutline(el.value)[h.index]
    const target = now && now.level === h.level ? now : h
    const caret = Math.min(target.end, el.value.length)
    el.focus({ preventScroll: true })
    el.setSelectionRange(caret, caret)
    const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    scroller.scrollTop = top + caretPosition(el, Math.min(target.offset, el.value.length)).top - 8
  }
  const toggleFold = (key: string) =>
    setFolds((all) => {
      const next = new Map(all)
      const set = new Set(next.get(draft.id))
      if (!set.delete(key)) set.add(key)
      next.set(draft.id, set)
      return next
    })

  /** Encrypt and upload files, then put their Markdown at the cursor (or at the end, in reading mode). */
  /** Upload files into the note; `resume` finishes an upload a reload cut off, from the same file. */
  const addFiles = async (files: File[], resume?: UnfinishedUpload) => {
    if (!attachments || !files.length) return
    const entries = files.map((file) => ({
      file,
      key: crypto.randomUUID(),
      name: file.name,
      preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
      progress: 0,
      controller: new AbortController(),
      gate: new UploadGate(),
      paused: false,
    }))
    for (const e of entries) running.current.add(e.controller)
    setUploads((list) => [...list, ...entries.map(({ file: _file, ...tile }) => tile)])
    const noteId = draftRef.current?.id
    for (const { file, key, preview, controller, gate } of entries) {
      let fileId: string | undefined = resume?.progress.id
      let keepRecord = false
      const startedAt = resume?.startedAt ?? Date.now()
      try {
        if (controller.signal.aborted) continue
        if (fileId) activeIds.current.add(fileId)
        const markdown = await uploadAttachment(attachments.dek, file, {
          space: attachments.space,
          maxBytes: attachments.maxBytes,
          signal: controller.signal,
          gate,
          resume: resume?.progress,
          // Where it has got to, kept so a reload doesn't lose it.
          onSaved: (progress) => {
            fileId = progress.id
            activeIds.current.add(progress.id)
            if (noteId) rememberUpload({ noteId, space: attachments.space?.id, startedAt, progress })
          },
          onProgress: (progress) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, progress } : u))),
        })
        const el = bodyRef.current
        if (el) {
          const at = el.selectionStart
          const before = at > 0 && el.value[at - 1] !== '\n' ? '\n' : ''
          const text = `${before}${markdown}\n`
          applyTo(el, { from: at, to: el.selectionEnd, text, selStart: at + text.length, selEnd: at + text.length })
        } else {
          const body = draftRef.current?.body ?? ''
          change({ body: body.trim() ? `${body.replace(/\s+$/, '')}\n\n${markdown}\n` : `${markdown}\n` })
        }
        toast.success(t('att.added'))
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') continue
        if (err instanceof ResumeMismatchError) {
          keepRecord = true
          toast.error(t('att.notSameFile'))
          continue
        }
        toast.error(
          err instanceof AttachmentError
            ? t('att.tooLarge', { max: formatBytes(attachments.maxBytes) })
            : isQuotaError(err)
              ? t('att.quota', { limit: formatBytes(err.body.limit) })
              : t('att.failed'),
        )
      } finally {
        running.current.delete(controller)
        setUploads((list) => list.filter((u) => u.key !== key))
        if (preview) URL.revokeObjectURL(preview)
        if (fileId) {
          activeIds.current.delete(fileId)
          if (!keepRecord) forgetUpload(fileId)
        }
        if (resume) refreshUnfinished()
      }
    }
  }
  const togglePause = (key: string) =>
    setUploads((list) =>
      list.map((u) => {
        if (u.key !== key) return u
        if (u.paused) u.gate.resume()
        else u.gate.pause()
        return { ...u, paused: !u.paused }
      }),
    )
  /** Give up on an upload a reload cut off: what reached the server is deleted. */
  const discardUnfinished = (record: UnfinishedUpload) => {
    forgetUpload(record.progress.id)
    void api.deleteFile(record.progress.id).catch(() => {})
    refreshUnfinished()
  }
  const imagesOf = (list: FileList | null | undefined) => Array.from(list ?? []).filter((f) => f.type.startsWith('image/'))

  const edited = new Date(noteDates(draft).updatedAt).toLocaleString(dateLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    day: 'numeric',
    month: 'short',
  })

  const by = space && draft.updatedBy && draft.updatedBy !== space.me ? personName(draft.updatedBy) : null
  const editedText = by ? t('sp.editedByAt', { name: by, time: edited }) : t('ed.edited', { time: edited })
  const status = readOnly
    ? `${t('sp.viewOnly')} · ${editedText}`
    : saveState === 'local' ? t('ed.savedLocally') : saveState === 'saving' ? t('ed.saving') : isNew ? '' : editedText

  return (
    <Dialog open onOpenChange={(open) => !open && onClose(draft)}>
      <DialogContent
        showClose={false}
        aria-describedby={undefined}
        className={cn(
          'paper max-w-2xl gap-0 rounded-surface border-0 p-0 shadow-overlay phone:top-[var(--vvt,0px)] phone:flex phone:h-[var(--vvh,100dvh)] phone:max-h-none phone:w-full phone:max-w-none phone:translate-y-0 phone:flex-col phone:overflow-hidden phone:rounded-none phone:p-0 phone:pt-[env(safe-area-inset-top)]',
          // Phones: pinned to the left edge, not centred with a -50% shift, which can land on half a pixel
          // and show the backdrop down the edge (M-18). Clear of the notch on its side (M-03).
          'phone:left-0 phone:translate-x-0 phone:pr-[env(safe-area-inset-right)] phone:pl-[env(safe-area-inset-left)]',
          // Contents as a column: the dialog grows by its width, so the text keeps its own.
          column && !expanded && 'lg:max-w-[56rem]',
          // Expanded: a fixed size, whatever the length of the note; the text scrolls between the header and the toolbars.
          expanded && 'desk:flex desk:h-[calc(100dvh-4rem)] desk:w-[min(calc(100vw-4rem),80rem)] desk:max-w-none desk:flex-col',
        )}
        overlayStyle={morph ? { viewTransitionName: 'editor-backdrop' } : undefined}
        style={{
          background: colorVar(draft.color),
          ...(morph
            ? {
                viewTransitionName: transitionName,
                viewTransitionClass: VT_CLASS.editor,
                // The view transition already morphs the dialog; drop the default zoom so they don't stack.
                animation: 'none',
              }
            : null),
        }}
        data-note-editor=""
        onEscapeKeyDown={(e) => {
          // The find bar is the top layer only while focus is in it; otherwise Esc closes the note, as always.
          if (find.open && findBar.current?.contains(document.activeElement)) {
            e.preventDefault()
            closeFind()
          }
        }}
        onOpenAutoFocus={(e) => {
          // A new note starts at its title; an existing one opens to read, with nothing focused.
          e.preventDefault()
          // A new note with its title given (from a search, or shared to the app) goes straight to the text;
          // one made from a template, to where the template put the caret (the effect above).
          if (caretAt !== undefined) return
          if (isNew) (draft.title && !draft.body ? bodyRef.current : titleRef.current)?.focus()
        }}
      >
        <DialogTitle className="sr-only">{draft.title || t('ed.srTitle')}</DialogTitle>
        <DialogDescription className="sr-only">{t('ed.srDescription')}</DialogDescription>

        <div className="flex items-start gap-2 px-5 pt-4 phone:keyboard:pt-1">
          {/* The whole title, wrapping onto more lines on phones (M-17); one line, as before, on wider screens. */}
          <textarea
            ref={titleRef}
            rows={1}
            value={draft.title}
            readOnly={locked}
            // A title is one line: line breaks pasted in become spaces.
            onChange={(e) => change({ title: e.target.value.replace(/\r?\n/g, ' ') })}
            onSelect={(e) => selected('title', e.currentTarget)}
            onKeyDown={(e) => {
              // Ctrl/⌘+Enter is the editor's own (save and close, or expand with Shift).
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return
              e.preventDefault()
              edit('edit')
            }}
            placeholder={t('ed.title')}
            maxLength={300}
            enterKeyHint="next"
            className={cn(
              'field-sizing-content min-w-0 flex-1 resize-none bg-transparent py-1 text-lg font-semibold phone:min-h-11 phone:py-2.5 phone:leading-snug outline-none placeholder:text-muted-foreground [overflow-wrap:anywhere]',
              'desk:h-9 desk:[field-sizing:fixed] desk:overflow-hidden desk:whitespace-pre',
              // Typing in the text with the keyboard up: the title's first line only, for room (M-01).
              'phone:keyboard:not-focus:max-h-11 phone:keyboard:not-focus:overflow-hidden',
            )}
          />
          <PinButton note={draft} onChange={(p) => change(p)} />
          {/* Desktop: the note can take most of the screen. The button's name stays; whether it's pressed says which. */}
          <Tooltip label={expanded ? t('ed.shrink') : t('ed.expand')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="phone:hidden"
              aria-label={t('ed.expand')}
              aria-pressed={expanded}
              aria-keyshortcuts="Control+Shift+Enter Meta+Shift+Enter"
              onClick={toggleExpanded}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </Button>
          </Tooltip>
          {/* Phones: Done sits at the top, where the thumb and the eye already are. */}
          {/* Editing a saved note, Done goes back to reading it (no Edit/Preview switch on phones); reading, it closes. */}
          <Button variant="ghost" size="sm" className="-mr-2 font-semibold desk:hidden" onClick={() => (narrow && !preview && !locked && !isNew && draft.body ? setPreview(true) : onClose(draft))}>
            {t('ed.done')}
          </Button>
        </div>

        {draft.trashedAt && (
          <p role="status" className="mx-5 mb-2 rounded-lg bg-muted px-3 py-2 text-sm">
            {t('ed.inTrash')}
          </p>
        )}
        {template && !draft.trashedAt && (
          <div role="note" className="mx-5 mb-2 flex gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
            <LayoutTemplate aria-hidden className="mt-0.5 size-4 shrink-0" />
            <p>
              {t('tpl.banner')} <span className="text-muted-foreground">{t('tpl.placeholders')}</span>
            </p>
          </div>
        )}
        {/* When it was saved, and the switch between reading and editing, right above the text it switches. */}
        {(status || !locked || hasOutline) && (
          // Hidden while typing on a phone: the keyboard leaves little room for the text (M-01).
          <div className="flex min-h-8 items-center gap-3 px-5 pb-1 phone:keyboard:hidden">
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground" aria-live="polite">
              {status}
            </p>
            {hasOutline && (
              <Button
                variant="ghost"
                size="sm"
                className="-my-1 shrink-0 gap-1.5 px-2 text-muted-foreground hover:text-foreground phone:h-11"
                {...(wide ? { 'aria-expanded': column, 'aria-controls': column ? outlineId : undefined } : { 'aria-haspopup': 'dialog' as const })}
                onClick={() => (wide ? setOutlineOpen((open) => !open) : setOutlineSheet(true))}
              >
                <TableOfContents />
                <span>{t('outline.contents')}</span>
              </Button>
            )}
            {!locked && (
              <Segmented
                // Phones: tap the text to edit, Done to read again (MOB-01).
                className="shrink-0 phone:hidden"
                label={t('ed.mode')}
                value={preview ? 'preview' : 'edit'}
                onChange={edit}
                options={[
                  { value: 'edit', label: t('ed.edit') },
                  { value: 'preview', label: t('ed.preview') },
                ]}
              />
            )}
          </div>
        )}
        {(live.status || live.others.length > 0) && <LivePresence status={live.status} others={live.others} self={live.self} typing={live.typing} />}
        {find.open && (
          <FindBar
            barRef={findBar}
            inputRef={findInput}
            replaceRef={replaceInput}
            query={find.query}
            onQuery={(query) => setFind((f) => ({ ...f, query, seeded: false }))}
            exact={findExact}
            onExact={setFindExact}
            count={finder.count}
            index={finder.index}
            words={finder.words}
            onNext={finder.next}
            onPrev={finder.prev}
            onClose={closeFind}
            canReplace={canReplace}
            replaceRow={replaceRow}
            onToggleReplace={() => (replaceRow ? setFind((f) => ({ ...f, replacing: false })) : openFind(true))}
            replacement={find.replacement}
            onReplacement={(replacement) => setFind((f) => ({ ...f, replacement }))}
            onReplace={replaceOne}
            onReplaceAll={replaceAll}
          />
        )}

        {/* Always here, so the scrolling box and the textarea are never remounted when Contents opens. Phones: not a box at all. */}
        <div className={cn('min-w-0 phone:contents desk:flex desk:min-h-0', expanded && 'desk:flex-1')}>
        {column && (
          <NoteOutline
            id={outlineId}
            rows={outlineList}
            marked={marked}
            onPick={(h) => goToHeading(h, false)}
            onToggle={toggleFold}
            className={cn('w-56 shrink-0 overflow-y-auto overscroll-contain border-r border-foreground/10 py-2 pr-2 pl-3', !expanded && 'desk:max-h-[60vh]')}
          />
        )}
        <div
          ref={scrollRef}
          className={cn('min-h-40 min-w-0 overflow-y-auto overscroll-contain px-5 py-2 phone:min-h-0 phone:flex-1 desk:flex-1', !expanded && 'desk:max-h-[60vh]', preview && !locked && 'cursor-text')}
          onClick={editBelow}
          onDragOver={(e) => {
            if (canAttach && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault()
          }}
          onDrop={(e) => {
            // A dropped folder has no type and no bytes to read.
            const files = Array.from(e.dataTransfer.files).filter((f) => f.type || f.size)
            if (!canAttach || !files.length) return
            e.preventDefault()
            void addFiles(files)
          }}
        >
          {/* Expanded, the text keeps to a column a line can be read across; otherwise this box changes nothing. */}
          <div className={cn(expanded && 'mx-auto max-w-[46rem]')}>
          {preview ? (
            <div
              key="preview"
              ref={textRef}
              className={cn('min-h-36 animate-in fade-in-0 duration-200', !locked && 'cursor-text')}
              onClick={editAt}
            >
              {draft.body ? (
                <NoteMarkdown source={draft.body} onToggleTask={locked ? undefined : onToggleTask} />
              ) : (
                <p className="text-muted-foreground">{t('ed.noContent')}</p>
              )}
            </div>
          ) : (
            <div key="edit" className="relative isolate">
            <textarea
              ref={bodyRef}
              onKeyDown={onBodyKey}
              onPaste={(e) => {
                const images = imagesOf(e.clipboardData.files)
                if (canAttach && images.length) {
                  e.preventDefault()
                  return void addFiles(images)
                }
                if (pasteNoteLink(e.currentTarget, e.clipboardData.getData('text/plain'))) e.preventDefault()
              }}
              onBlur={() => !picking.current && setPicker(null)}
              {...(pickerOpen && {
                'aria-expanded': true,
                'aria-controls': pickerId,
                'aria-autocomplete': 'list' as const,
                ...(picker && picker.active < pickerRows && { 'aria-activedescendant': pickerRowId(pickerId, picker.active) }),
              })}
              aria-keyshortcuts="Control+Enter Meta+Enter Control+Shift+Enter Meta+Shift+Enter Control+Shift+L Meta+Shift+L Control+B Meta+B Control+I Meta+I Control+K Meta+K Control+F Meta+F"
              value={draft.body}
              onChange={(e) => {
                const el = e.currentTarget
                change({ body: el.value })
                if (!links) return
                const at = noteLinkTrigger(el.value, el.selectionStart, (e.nativeEvent as InputEvent).data ?? null)
                if (at !== null) setPicker({ from: at, active: 0, caret: el.selectionStart })
                else followPicker(el)
              }}
              onSelect={(e) => {
                selected('body', e.currentTarget)
                followPicker(e.currentTarget)
              }}
              placeholder={t('ed.body')}
              spellCheck
              className={cn(
                'field-sizing-content min-h-36 w-full resize-none bg-transparent outline-none placeholder:font-sans placeholder:text-muted-foreground animate-in fade-in-0 duration-200',
                // The UI font at 16px reads like Preview; monospace (Settings → General) lines up tables and code.
                // Touch screens always edit in the UI font, at the 16px that keeps iOS from zooming in.
                editFont === 'mono' ? 'font-mono text-[0.875rem] [@media(pointer:coarse)]:font-sans' : 'font-sans text-base',
                // After the size, which would otherwise reset it.
                'leading-[1.7]',
              )}
            />
            {find.open && <FindMarks textarea={bodyRef} matches={finder.matches} current={finder.index} body={draft.body} />}
            {live.active && <LiveCarets textarea={bodyRef} cursors={live.cursors} self={live.self} />}
            {pickerOpen && picker && bodyRef.current && (
              <NoteLinkPicker
                textarea={bodyRef.current}
                from={picker.from}
                container={bodyRef.current.closest<HTMLElement>('[data-note-editor]')}
                confine={narrow}
                notes={candidates}
                query={linkQuery ?? ''}
                active={picker.active}
                id={pickerId}
                folderOf={(n) => (n.category ? (categories.byId.get(n.category)?.title ?? null) : null)}
                onPick={pickNote}
                createTitle={createTitle}
                onCreate={createAndLink}
                onActive={(active) => setPicker({ ...picker, active })}
                onDismiss={() => setPicker(null)}
                onPickStart={pickStart}
              />
            )}
            <AttachmentStrip body={draft.body} onChange={(body) => change({ body })} readOnly={locked} />
            {offerTemplates && (
              <div role="group" aria-label={t('tpl.startFrom')} className="flex flex-wrap items-center gap-1.5 pt-2 pb-1 [@media(pointer:coarse)]:gap-y-3.5">
                <LayoutTemplate aria-hidden className="mr-0.5 size-4 text-muted-foreground" />
                {templates!.slice(0, CHIPS).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="touch-hit relative max-w-48 rounded-full border border-foreground/15 px-2.5 py-1 text-xs font-medium hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none phone:py-1.5"
                    onClick={() => startFrom(tpl)}
                  >
                    <span className="block truncate">{templateName(tpl) || t('tpl.untitled')}</span>
                  </button>
                ))}
                {onAllTemplates && (
                  <button
                    type="button"
                    className="touch-hit relative rounded-full px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none phone:py-1.5"
                    onClick={onAllTemplates}
                  >
                    {t('tpl.all')}
                  </button>
                )}
              </div>
            )}
            </div>
          )}
          {backs.length > 0 && links && (
            <LinkedFrom
              notes={allBacklinks ? backs : backs.slice(0, BACKLINKS_SHOWN)}
              total={backs.length}
              onShowAll={() => setAllBacklinks(true)}
              onOpen={(n) => linking?.open({ notebook: links.notebook, id: n.id })}
            />
          )}
          </div>
        </div>
        </div>

        {draft.reminder && !draft.trashedAt && !inProtected && (
          <div className="flex flex-wrap gap-1.5 px-5 pb-2 phone:keyboard:hidden">
            <ReminderMenu note={draft} onChange={change} variant="chip" />
          </div>
        )}

        {(draft.labels.length > 0 || (draft.category && categories.byId.has(draft.category))) && (
          <ul className="flex flex-wrap gap-1.5 px-5 pb-2 phone:keyboard:hidden touch-only:gap-y-3">
            {draft.category && categories.byId.has(draft.category) && (() => {
              const c = categories.byId.get(draft.category)!
              return (
                <li className="max-w-full">
                  <RemovableChip removeLabel={t('cat.removeFrom', { name: c.title })} title={c.title} disabled={locked} onRemove={() => change({ category: undefined })} className="pl-0.5 font-medium touch-only:pl-1.5">
                    <CategoryIcon icon={c.icon} color={c.color} className="size-4 shrink-0 rounded-full [&_svg]:size-2.5" />
                    <span className="truncate">{c.title}</span>
                  </RemovableChip>
                </li>
              )
            })()}
            {draft.labels.map((l) => (
              <li key={l} className="max-w-full">
                <RemovableChip removeLabel={t('ed.removeLabel', { l })} title={l} disabled={locked} onRemove={() => change({ labels: draft.labels.filter((x) => x !== l) })}>
                  <span className="truncate">{l}</span>
                </RemovableChip>
              </li>
            ))}
          </ul>
        )}

        {uploads.length > 0 && (
          <div className="flex flex-wrap gap-2 px-5 pb-2">
            {uploads.map((u) => (
              <ImagePlaceholder
                key={u.key}
                state="uploading"
                alt={u.name}
                preview={u.preview}
                progress={u.progress}
                paused={u.paused}
                onPauseToggle={() => togglePause(u.key)}
                onCancel={() => u.controller.abort()}
              />
            ))}
          </div>
        )}

        {unfinished.length > 0 && !locked && (
          <ul className="grid gap-2 px-5 pb-2">
            {unfinished.map(({ record, name, sent }) => (
              <li key={record.progress.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed px-3 py-2 text-sm">
                <CloudUpload className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t('att.unfinished', { name, done: Math.round(sent * 100) })}</span>
                <span className="flex gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      resumeTarget.current = record
                      resumeInput.current?.click()
                    }}
                  >
                    {t('att.finishUpload')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => discardUnfinished(record)}>
                    {t('att.discardUpload')}
                  </Button>
                </span>
              </li>
            ))}
            <input
              ref={resumeInput}
              type="file"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                const record = resumeTarget.current
                e.target.value = ''
                if (!file || !record) return
                setUnfinished((list) => list.filter((u) => u.record.progress.id !== record.progress.id))
                void addFiles([file], record)
              }}
            />
          </ul>
        )}

        {size && size.level !== 'ok' && (
          <p
            role={size.level === 'over' ? 'alert' : undefined}
            className={cn('px-5 pb-1 text-xs', size.level === 'over' ? 'font-medium text-destructive' : 'text-muted-foreground')}
          >
            {t(size.level === 'over' ? 'ed.tooLong' : 'ed.long', { used: formatBytes(size.used), max: formatBytes(size.max) })}
          </p>
        )}

        {/* Editing: Bold, Italic, Heading, lists, Quote, Link and Code, so nobody needs to know Markdown (ED-02). */}
        {/* Phones, typing with the keyboard up: the two bars become one row that scrolls sideways, so the
            text keeps the room (M-01). The page itself still never scrolls sideways. */}
        <div
          className={cn(
            'phone:keyboard:flex phone:keyboard:items-center phone:keyboard:overflow-x-auto phone:keyboard:overscroll-x-contain phone:keyboard:border-t phone:keyboard:border-foreground/10 phone:keyboard:px-3 phone:keyboard:py-1 phone:keyboard:[scrollbar-width:none]',
            // The right edge fades, so the row reads as one that goes on.
            'phone:keyboard:[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)]',
          )}
        >
        {!preview && !locked && !draft.trashedAt && !(narrow && find.open) && (
          <>
            <FormatBar onFormat={format} narrow={narrow} onLinkToNote={links ? linkToNote : undefined} />
            <span aria-hidden className="hidden phone:keyboard:mx-1 phone:keyboard:block phone:keyboard:h-6 phone:keyboard:w-px phone:keyboard:shrink-0 phone:keyboard:bg-foreground/15" />
          </>
        )}

        <div
          // One row on every screen: the everyday buttons, More, and Close at the end (Done, at the top, on phones).
          className={cn(
            'flex items-center gap-0.5 px-3 pb-3 phone:border-t phone:border-foreground/10 phone:pt-2 phone:pb-[calc(0.75rem+env(safe-area-inset-bottom))] keyboard:pb-2 phone:keyboard:pb-0',
            // Phones: the buttons spread across the bar, like the app bar they sit in.
            narrow && !draft.trashedAt && 'justify-between',
            // Typing: part of the one sideways row (above).
            'phone:keyboard:shrink-0 phone:keyboard:justify-start phone:keyboard:border-t-0 phone:keyboard:p-0',
          )}
        >
          {/* The everyday actions: Checklist, Attach, Labels, Color; everything else is in More (src/lib/noteActions.ts). */}
          {!locked && (
            <Tooltip label={t('ed.checklist')}>
              <Button variant="ghost" size="icon-sm" aria-label={t('ed.checklist')} aria-keyshortcuts="Control+Shift+L" onClick={checklist}>
                <ListChecks />
              </Button>
            </Tooltip>
          )}
          {canAttach && (
            <>
              {coarse ? (
                // Touch screens: pick files, or take a photo with the camera (MOB-01).
                <DropdownMenu>
                  <Tooltip label={t('ed.attach')}>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={t('ed.attach')}>
                        <Paperclip />
                      </Button>
                    </DropdownMenuTrigger>
                  </Tooltip>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
                      <Paperclip /> {t('ed.attachFiles')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => cameraInput.current?.click()}>
                      <Camera /> {t('ed.takePhoto')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <Tooltip label={t('ed.attach')}>
                  <Button variant="ghost" size="icon-sm" aria-label={t('ed.attach')} onClick={() => fileInput.current?.click()}>
                    <Paperclip />
                  </Button>
                </Tooltip>
              )}
              <input
                ref={fileInput}
                type="file"
                hidden
                multiple
                accept="image/*,video/*,*/*"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? [])
                  e.target.value = ''
                  void addFiles(files)
                }}
              />
              <input
                ref={cameraInput}
                type="file"
                hidden
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? [])
                  e.target.value = ''
                  void addFiles(files)
                }}
              />
            </>
          )}
          {!locked && <LabelMenu value={draft.labels} allLabels={allLabels} onChange={(labels) => change({ labels })} text="wide" />}
          <NoteActions
            note={draft}
            variant="editor"
            categories={categories}
            onCreateCategory={onCreateCategory}
            onInsertTable={addTable}
            onFind={() => openFind()}
            onChange={(p) => change(p, 'trashedAt' in p || 'archived' in p)}
            onDeleteForever={() => onDeleteForever(draft.id)}
            onCopy={() => onCopy(draft)}
            onCopyText={(text) => onCopy({ ...draft, ...text })}
            saved={draft.version > 0 || (current?.version ?? 0) > 0}
            onSaveTemplate={onSaveTemplate && !isEmptyNote(draft) ? () => onSaveTemplate(draft) : undefined}
            onExport={isEmptyNote(draft) ? undefined : (kind) => void runExport(kind)}
            onExportPanel={getPrintReady}
          />
          {/* How to start editing, said where you look for the buttons (not in a tooltip). Phones have no room. */}
          {preview && !locked && (
            <span className="ml-auto truncate pl-2 text-xs text-muted-foreground phone:hidden">{coarse ? t('ed.tapHint') : t('ed.clickHint')}</span>
          )}
          {/* Phones close with Done, at the top. */}
          <Button variant="ghost" size="sm" className={cn('shrink-0 phone:hidden', !(preview && !locked) && 'ml-auto')} onClick={() => onClose(draft)}>
            {t('common.close')}
          </Button>
        </div>
        {/* Room at the end of the sideways row, so its last button scrolls clear of the fade. */}
        <span aria-hidden className="hidden phone:keyboard:block phone:keyboard:w-8 phone:keyboard:shrink-0" />
        </div>

        {/* WebKit: the note is drawn for printing; this tap is the one that may print. */}
        <Dialog open={!!printAsk} onOpenChange={(o) => !o && setPrintAsk(null)}>
          <DialogContent
            className="max-w-sm gap-3"
            onKeyDown={(e) => e.stopPropagation()}
            onOpenAutoFocus={(e) => {
              e.preventDefault()
              printButton.current?.focus()
            }}
          >
            <DialogTitle>{printAsk?.unavailable ? t('exp.noPrintTitle') : t('exp.readyToPrint')}</DialogTitle>
            <DialogDescription>{printAsk?.unavailable ? t('exp.noPrintBody') : (printAsk?.said ?? t('exp.readyToPrintBody'))}</DialogDescription>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setPrintAsk(null)}>
                {t('common.cancel')}
              </Button>
              {printAsk?.unavailable ? (
                <Button
                  ref={printButton}
                  disabled={!printAsk.file}
                  aria-busy={!printAsk.file || undefined}
                  onClick={() => {
                    if (printAsk.file) shareWebPage(printAsk.file)
                    setPrintAsk(null)
                  }}
                >
                  <Share2 /> {t('exp.shareWebPage')}
                </Button>
              ) : (
                <Button
                  ref={printButton}
                  onClick={() => {
                    // print() first, in this tap; then the dialog goes (it's hidden on paper either way).
                    if (printAsk) printPrepared(printAsk.note)
                    setPrintAsk(null)
                  }}
                >
                  <Printer /> {t('exp.printNow')}
                </Button>
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* Contents below 1024px: a sheet from the bottom on phones, a small dialog on tablets. */}
        <Dialog open={sheet} onOpenChange={setOutlineSheet}>
          <DialogContent
            aria-describedby={undefined}
            className="max-w-sm gap-3 phone:top-auto phone:bottom-0 phone:left-0 phone:max-h-[70dvh] phone:w-full phone:max-w-none phone:translate-x-0 phone:translate-y-0 phone:rounded-b-none phone:pr-[max(1.25rem,env(safe-area-inset-right))] phone:pb-[calc(1.25rem+env(safe-area-inset-bottom))] phone:pl-[max(1.25rem,env(safe-area-inset-left))]"
            onCloseAutoFocus={(e) => {
              const h = pickedHeading.current
              pickedHeading.current = null
              if (!h) return
              e.preventDefault()
              goToHeading(h, true)
            }}
          >
            <DialogTitle>{t('outline.contents')}</DialogTitle>
            <NoteOutline rows={outlineList} marked={marked} onToggle={toggleFold} onPick={(h) => ((pickedHeading.current = h), setOutlineSheet(false))} />
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  )
}

const FORMAT_BUTTONS: { action: FormatAction; icon: typeof Bold; label: 'fmt.bold' | 'fmt.italic' | 'fmt.heading' | 'fmt.bullet' | 'fmt.numbered' | 'fmt.quote' | 'fmt.link' | 'fmt.code'; keys?: string }[] = [
  { action: 'bold', icon: Bold, label: 'fmt.bold', keys: 'Control+B Meta+B' },
  { action: 'italic', icon: Italic, label: 'fmt.italic', keys: 'Control+I Meta+I' },
  { action: 'heading', icon: Heading2, label: 'fmt.heading' },
  { action: 'bullet', icon: List, label: 'fmt.bullet', keys: 'Control+Shift+8 Meta+Shift+8' },
  { action: 'numbered', icon: ListOrdered, label: 'fmt.numbered', keys: 'Control+Shift+7 Meta+Shift+7' },
  { action: 'quote', icon: Quote, label: 'fmt.quote' },
  { action: 'link', icon: Link2, label: 'fmt.link', keys: 'Control+K Meta+K' },
  { action: 'code', icon: Code, label: 'fmt.code', keys: 'Control+E Meta+E' },
]

/**
 * The format bar, while editing. Its buttons don't take focus from the text (pointer down is
 * prevented), so the selection they act on stays. Phones get 44px targets that share the width;
 * Checklist is on the toolbar below, so it isn't here twice.
 */
function FormatBar({ onFormat, narrow, onLinkToNote }: { onFormat: (a: FormatAction) => void; narrow: boolean; onLinkToNote?: () => void }) {
  const { t } = useI18n()
  // The Link menu's choice, acted on once the menu has let go of focus (as Insert table does in More).
  const chosen = useRef<'web' | 'note' | null>(null)
  // Typing on a phone the bar is part of one row that scrolls sideways: full-size buttons, no shrinking.
  const buttonClass = cn('text-muted-foreground hover:text-foreground', narrow && 'size-11 min-w-0 shrink phone:keyboard:shrink-0')
  return (
    <div role="toolbar" aria-label={t('fmt.bar')} aria-orientation="horizontal" className={cn(
        'flex items-center gap-0.5 px-3 pb-1',
        narrow && 'justify-between border-t border-foreground/10 pt-1 phone:keyboard:shrink-0 phone:keyboard:justify-start phone:keyboard:border-t-0 phone:keyboard:p-0',
        // Eight 44px buttons need 352px: on a 360px screen the sides give way (12px down to 4px), so no
        // button shrinks under 44 (M-11). From 376px up it looks as before; justify-between spaces them.
        narrow && 'gap-0 px-[clamp(0.25rem,(100%_-_22rem)/2,0.75rem)]',
      )}
    >
      {FORMAT_BUTTONS.map(({ action, icon: Icon, label, keys }) =>
        action === 'link' && onLinkToNote ? (
          // Link: a web address (Ctrl/⌘+K, as before) or another note. Pointer down isn't prevented
          // here (the menu wouldn't open); the text keeps its selection while it's blurred.
          <DropdownMenu key={action}>
            <Tooltip label={t(label)}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size={narrow ? 'icon' : 'icon-sm'} className={buttonClass} aria-label={t(label)} aria-keyshortcuts={keys}>
                  <Icon />
                </Button>
              </DropdownMenuTrigger>
            </Tooltip>
            <DropdownMenuContent
              align="start"
              onCloseAutoFocus={(e) => {
                const choice = chosen.current
                chosen.current = null
                if (!choice) return
                e.preventDefault()
                if (choice === 'web') onFormat('link')
                else onLinkToNote()
              }}
            >
              <DropdownMenuItem onSelect={() => (chosen.current = 'web')}>
                <Globe /> {t('links.webAddress')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => (chosen.current = 'note')}>
                <FileText /> {t('links.toNote')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Tooltip key={action} label={t(label)}>
            <Button
              variant="ghost"
              size={narrow ? 'icon' : 'icon-sm'}
              className={buttonClass}
              aria-label={t(label)}
              aria-keyshortcuts={keys}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => onFormat(action)}
            >
              <Icon />
            </Button>
          </Tooltip>
        ),
      )}
    </div>
  )
}

/** Under an open note: the notes in this notebook that link to it. Quiet, so it doesn't compete with the text. */
function LinkedFrom({ notes, total, onShowAll, onOpen }: { notes: Note[]; total: number; onShowAll: () => void; onOpen: (n: Note) => void }) {
  const { t } = useI18n()
  const untitled = t('card.untitled')
  return (
    <section aria-label={t('links.linkedFrom')} className="mt-6 border-t border-foreground/10 pt-2 pb-1">
      <h2 className="text-xs font-medium text-muted-foreground">{t('links.linkedFrom')}</h2>
      <ul className="mt-0.5">
        {notes.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className="block max-w-full truncate py-1 text-left text-sm text-foreground/80 underline-offset-2 hover:text-foreground hover:underline [@media(pointer:coarse)]:min-h-11"
              onClick={() => onOpen(n)}
            >
              {cardName(n, untitled)}
            </button>
          </li>
        ))}
      </ul>
      {total > notes.length && (
        <button type="button" className="py-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline [@media(pointer:coarse)]:min-h-11" onClick={onShowAll}>
          {t('links.showAll', { n: total })}
        </button>
      )}
    </section>
  )
}

/** Applies an edit as one native change, so Ctrl+Z undoes it like typing. */
function applyTo(el: HTMLTextAreaElement, e: Edit) {
  el.focus()
  el.setSelectionRange(e.from, e.to)
  const native = e.text ? document.execCommand('insertText', false, e.text) : e.from === e.to || document.execCommand('delete')
  if (!native) {
    el.setRangeText(e.text, e.from, e.to, 'end')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  el.setSelectionRange(e.selStart, e.selEnd)
}

/** Who else has the note open (other people, or your other devices), who's typing, and whether live editing is connected. */
function LivePresence({ status, others, self, typing }: { status: LiveStatus | null; others: Peer[]; self: string | null; typing: string[] }) {
  const { t } = useI18n()
  const people = [...new Map(others.filter((p) => p.user !== self).map((p) => [p.user, p])).values()]
  const devices = others.filter((p) => p.user === self).length
  const typers = typing.filter((u) => people.some((p) => p.user === u)).map(personName)
  const typingHere = !!self && typing.includes(self) && devices > 0
  return (
    <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 px-5 text-xs text-muted-foreground" role="status">
      {status === 'live' && (
        <span className="flex items-center gap-1 font-medium text-foreground/80">
          <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden /> {t('live.on')}
        </span>
      )}
      {status === 'offline' && <span>{t('live.reconnecting')}</span>}
      {status === 'loading' && <span>{t('live.loading')}</span>}
      {people.length > 0 && (
        <span className="flex items-center gap-1">
          <span className="flex -space-x-1" aria-hidden>
            {people.slice(0, 4).map((p) => (
              <span key={p.user} className="grid size-5 place-items-center rounded-full text-[10px] font-semibold text-white ring-2 ring-background" style={{ background: personColor(p.user) }}>
                {personName(p.user).slice(0, 1).toUpperCase()}
              </span>
            ))}
          </span>
          {t('live.here', { names: people.map((p) => personName(p.user)).join(', ') })}
        </span>
      )}
      {devices > 0 && <span>{devices === 1 ? t('live.otherDevice') : t('live.otherDevices', { n: devices })}</span>}
      {typers.length > 0 && <span className="italic">{typers.length === 1 ? t('live.typing', { name: typers[0] }) : t('live.typingMany', { names: typers.join(', ') })}</span>}
      {typingHere && <span className="italic">{t('live.typingDevice')}</span>}
    </div>
  )
}

/** Where in the note's Markdown a click on its rendered text (inside `root`) lands; null when it can't be told. */
function previewOffset(root: HTMLElement, x: number, y: number, source: string): number | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const pos = doc.caretPositionFromPoint?.(x, y)
  const range = pos ? null : doc.caretRangeFromPoint?.(x, y)
  const node = pos?.offsetNode ?? range?.startContainer
  const offset = pos?.offset ?? range?.startOffset ?? 0
  if (!node || node.nodeType !== Node.TEXT_NODE || !root.contains(node)) return null
  const texts: string[] = []
  let index = -1
  // A drawn formula or diagram's text isn't in the source as such: left out, as if it were a picture.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE && (n as Element).hasAttribute('data-drawn') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType !== Node.TEXT_NODE) continue
    if (n === node) index = texts.length
    texts.push(n.textContent ?? '')
  }
  return index === -1 ? null : sourceOffset(source, texts, index, offset)
}

