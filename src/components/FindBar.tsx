/**
 * Find in a note (docs/PLAN.md section 12): the bar, the marks drawn under the text while editing,
 * and the hook that finds, keeps the current match and brings it into view. Matching itself is in
 * src/lib/find.ts. What's typed in the bar stays in React state: never stored, never in the address.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { CaseSensitive, ChevronDown, ChevronUp, Replace, ReplaceAll, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { findMatches, findText, joinPieces, matchFrom, pieceAt, type FindMatch, type Piece } from '@/lib/find'
import { cn } from '@/lib/utils'
import { rangesRects, type Box } from './LiveCarets'

// ------------------------------------------------------------ the hook

/**
 * Drawn text that isn't the note's words: file chips, media controls, "(in the trash)" after a link,
 * and drawn formulas and diagrams (found while editing, in their source).
 */
const SKIP = 'button, input, textarea, select, [data-media], [data-drawn], .note-link-state, [aria-hidden="true"]'
/** Where a new line of text starts, as far as finding is concerned. */
const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, pre, td, th, blockquote, dt, dd'
/** Ranges made at once while reading: the nearest to the current match. The count is always the whole. */
const MARKED = 500
const HIGHLIGHT = 'nf-find'
const HIGHLIGHT_CURRENT = 'nf-find-current'

const highlights = () => typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && 'highlights' in CSS

function clearHighlights() {
  if (!highlights()) return
  CSS.highlights.delete(HIGHLIGHT)
  CSS.highlights.delete(HIGHLIGHT_CURRENT)
}

/** The rendered note's text nodes, as pieces with a break wherever a block starts. */
function drawnText(root: HTMLElement): { pieces: Piece[]; nodes: Text[] } {
  const pieces: Piece[] = []
  const nodes: Text[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE && (n as Element).matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  let block: Element | null = null
  let br = false
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.ELEMENT_NODE) {
      if ((n as Element).tagName === 'BR') br = true
      continue
    }
    const text = (n as Text).data
    if (!text) continue
    const own = n.parentElement?.closest(BLOCK) ?? null
    pieces.push({ text, breakBefore: br || own !== block })
    nodes.push(n as Text)
    block = own
    br = false
  }
  return { pieces, nodes }
}

const sameMatches = (a: readonly FindMatch[], b: readonly FindMatch[]) => a.length === b.length && a.every((m, i) => m.start === b[i].start && m.end === b[i].end)

/** Indexes of up to `max` matches around `current`. */
function around(count: number, current: number, max: number): [number, number] {
  if (count <= max) return [0, count]
  const from = Math.max(0, Math.min(current - (max >> 1), count - max))
  return [from, from + max]
}

/** Scroll `scroller` without animation so a box (top and height in its content) is in view, a third of the way down. */
function reveal(scroller: HTMLElement, top: number, height: number) {
  const margin = 8
  const view = scroller.scrollTop
  if (top >= view + margin && top + height <= view + scroller.clientHeight - margin) return
  scroller.scrollTop = Math.max(0, top - scroller.clientHeight / 3)
}

interface FindOptions {
  open: boolean
  query: string
  exact: boolean
  /** Reading (the drawn note) or editing (the Markdown in the textarea). */
  preview: boolean
  body: string
  /** The note: everything starts again for another one. */
  noteId: string | undefined
  bodyRef: RefObject<HTMLTextAreaElement | null>
  /** The wrapper around NoteMarkdown. */
  textRef: RefObject<HTMLDivElement | null>
  /** The box that scrolls the note's text. */
  scrollRef: RefObject<HTMLDivElement | null>
}

/**
 * Finds `query` in the note, reading or editing, keeps the current match as a place in the text (so
 * a longer query or an edit continues from where you were), marks every match, and brings the
 * current one into view after a find, never because the note's text changed.
 */
export function useFind({ open, query, exact, preview, body, noteId, bodyRef, textRef, scrollRef }: FindOptions) {
  // Offsets in the two modes are in different texts: the current place belongs to one of them.
  const anchorKey = open ? `${noteId}|${preview ? 'read' : 'edit'}` : ''
  const [pos, setPos] = useState<{ key: string; at: number } | null>(null)
  const anchored = !!open && pos?.key === anchorKey
  const at = anchored ? pos.at : 0

  // Editing: the Markdown, as it is.
  const editing = useMemo(() => (open && !preview ? findMatches(findText(body), query, exact) : null), [open, preview, body, query, exact])
  // Reading: the drawn text, found in an effect (it comes from the page).
  const readKey = `${anchorKey}|${exact}|${query}`
  const [reading, setReading] = useState<{ key: string; matches: FindMatch[]; words: boolean } | null>(null)
  const readResult = reading?.key === readKey ? reading : null
  const result = preview ? readResult : editing
  const matches = result?.matches ?? []
  const index = matchFrom(matches, at)
  const ready = anchored && !!result

  // Bring the current match into view: after these change, and after next, previous and a replace (pulse).
  const [pulse, setPulse] = useState(0)
  const revealKey = `${noteId}|${open}|${exact}|${query}|${pulse}`
  const revealed = useRef('')

  // Editing: start from the caret, once it has been put where it's going (a click on the text while reading puts it there).
  useEffect(() => {
    if (!open || preview) return
    const frame = requestAnimationFrame(() => setPos({ key: anchorKey, at: bodyRef.current?.selectionStart ?? 0 }))
    return () => cancelAnimationFrame(frame)
  }, [anchorKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Editing: bring the current match into view, from where the hidden copy of the text puts it.
  useLayoutEffect(() => {
    if (preview || !ready || revealed.current === revealKey) return
    revealed.current = revealKey
    const el = bodyRef.current
    const scroller = scrollRef.current
    const m = matches[index]
    if (!el || !scroller || !m) return
    const [box] = rangesRects(el, [m])[0]
    if (!box) return
    const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop + box.top
    reveal(scroller, top, box.height)
  })

  // Reading: find in the drawn text, mark it with the Custom Highlight API, and again whenever it's redrawn.
  // Closed: the place found last time is no place to start from when it opens again.
  useEffect(() => {
    if (!open) setPos(null)
  }, [open])

  const atRef = useRef(at)
  atRef.current = at
  useEffect(() => {
    const root = textRef.current
    if (!open || !preview || !root) return
    let frame = 0
    const run = () => {
      frame = 0
      const { pieces, nodes } = drawnText(root)
      const { text, offsets } = joinPieces(pieces)
      const lengths = pieces.map((p) => p.text.length)
      // Start from the text at the top of the view (the top of the note when it's scrolled there).
      if (!anchored) {
        const scroller = scrollRef.current
        let start = 0
        if (scroller && scroller.scrollTop > 0) {
          const top = scroller.getBoundingClientRect().top
          const range = document.createRange()
          const i = nodes.findIndex((n) => (range.selectNodeContents(n), range.getBoundingClientRect().bottom > top))
          if (i > 0) start = offsets[i]
        }
        return setPos({ key: anchorKey, at: start })
      }
      const found = findMatches(findText(text), query, exact)
      // The same as last time (the note was only redrawn): no new state, so nothing renders again.
      setReading((prev) => (prev && prev.key === readKey && prev.words === found.words && sameMatches(prev.matches, found.matches) ? prev : { key: readKey, ...found }))
      const ms = found.matches
      const current = matchFrom(ms, atRef.current)
      const toRange = (m: FindMatch) => {
        const s = pieceAt(offsets, lengths, m.start, 'start')
        const e = pieceAt(offsets, lengths, m.end, 'end')
        const r = document.createRange()
        r.setStart(nodes[s.piece], s.offset)
        r.setEnd(nodes[e.piece], e.offset)
        return r
      }
      const [from, to] = around(ms.length, current, MARKED)
      const ranges = ms.slice(from, to).map(toRange)
      const now = current === -1 ? null : ranges[current - from]
      if (highlights()) {
        CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))
        const hl = new Highlight(...(now ? [now] : []))
        hl.priority = 1
        CSS.highlights.set(HIGHLIGHT_CURRENT, hl)
      } else if (now && !(document.activeElement instanceof HTMLInputElement)) {
        // No highlights in this browser: the current match is selected (not while typing in the bar, which would lose focus).
        const sel = window.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(now)
      }
      if (revealed.current !== revealKey && now) {
        revealed.current = revealKey
        const scroller = scrollRef.current
        const box = now.getBoundingClientRect()
        if (scroller) reveal(scroller, box.top - scroller.getBoundingClientRect().top + scroller.scrollTop, box.height)
        // A code block that scrolls sideways.
        const pre = now.startContainer.parentElement?.closest('pre')
        if (pre && pre.scrollWidth > pre.clientWidth) {
          const left = box.left - pre.getBoundingClientRect().left + pre.scrollLeft
          if (left < pre.scrollLeft || left + box.width > pre.scrollLeft + pre.clientWidth) pre.scrollLeft = Math.max(0, left - pre.clientWidth / 3)
        }
      } else if (!now) revealed.current = revealKey
    }
    run()
    // The note is redrawn (a box ticked, code highlighted, an edit from elsewhere): the old ranges point at nothing.
    // Setting highlights doesn't change the page, so this never feeds itself.
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(run)
    })
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      if (frame) cancelAnimationFrame(frame)
      clearHighlights()
    }
  }, [open, preview, query, exact, at, anchored, anchorKey, readKey, revealKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const step = (by: 1 | -1) => {
    if (!matches.length) return
    const i = index === -1 ? 0 : (index + by + matches.length) % matches.length
    setPos({ key: anchorKey, at: matches[i].start })
    setPulse((n) => n + 1)
  }

  /** The matches and the current one in the textarea as it is at this moment, not as it was a render ago. */
  const currentNow = useCallback(() => {
    const value = bodyRef.current?.value ?? body
    const found = findMatches(findText(value), query, exact)
    return { ...found, index: matchFrom(found.matches, at) }
  }, [bodyRef, body, query, exact, at])

  return {
    count: matches.length,
    index,
    words: !!result?.words,
    /** Editing: for FindMarks. */
    matches,
    /** The first look for this note and query is done (reading results come from an effect). */
    ready,
    next: () => step(1),
    prev: () => step(-1),
    currentNow,
    /** Continue from this offset (after a replace), and bring the match there into view. */
    continueFrom: (offset: number) => {
      setPos({ key: anchorKey, at: offset })
      setPulse((n) => n + 1)
    },
  }
}

// ------------------------------------------------------------ the marks while editing

/**
 * Every match drawn under the textarea's text (the wrapper is `isolate`, the textarea's background
 * clear), the current one stronger and ringed so it's told apart by more than its color.
 */
export function FindMarks({ textarea, matches, current, body }: { textarea: RefObject<HTMLTextAreaElement | null>; matches: readonly FindMatch[]; current: number; body: string }) {
  const [boxes, setBoxes] = useState<{ i: number; rects: Box[] }[]>([])
  const [layout, setLayout] = useState(0)
  useLayoutEffect(() => {
    const el = textarea.current
    if (!el) return
    const again = () => setLayout((n) => n + 1)
    // The Contents column opening, the dialog resizing, the window: the text wraps differently.
    const observer = new ResizeObserver(again)
    observer.observe(el)
    el.addEventListener('scroll', again, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', again)
    }
  }, [textarea])
  useLayoutEffect(() => {
    const el = textarea.current
    if (!el || !matches.length) return setBoxes([])
    const [from, to] = around(matches.length, Math.max(current, 0), 1000)
    const rects = rangesRects(el, matches.slice(from, to))
    setBoxes(rects.map((r, k) => ({ i: from + k, rects: r })))
  }, [textarea, matches, current, body, layout])
  if (!boxes.length) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      {boxes.flatMap(({ i, rects }) =>
        rects.map((r, k) => (
          <span
            key={`${i}-${k}`}
            className={cn('absolute rounded-[2px]', i === current ? 'bg-(--find-under-current) ring-1 ring-(--find-under-current)' : 'bg-(--find-under)')}
            style={{ top: r.top, left: r.left, width: r.width, height: r.height }}
          />
        )),
      )}
    </div>
  )
}

// ------------------------------------------------------------ the bar

interface BarProps {
  barRef: RefObject<HTMLDivElement | null>
  inputRef: RefObject<HTMLInputElement | null>
  replaceRef: RefObject<HTMLInputElement | null>
  query: string
  onQuery: (q: string) => void
  exact: boolean
  onExact: (exact: boolean) => void
  count: number
  index: number
  words: boolean
  onNext: () => void
  onPrev: () => void
  onClose: () => void
  /** Replace is offered (not a viewer, not the trash): the Replace button shows from 640px up. */
  canReplace: boolean
  /** The replace row shows. */
  replaceRow: boolean
  onToggleReplace: () => void
  replacement: string
  onReplacement: (r: string) => void
  onReplace: () => void
  onReplaceAll: () => void
}

/** Keeps focus in the field (and a phone's keyboard up) when a button is pressed, as the format bar does. */
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault()

const fieldClass =
  'min-w-0 flex-1 self-stretch bg-transparent py-1 text-base outline-none placeholder:text-muted-foreground md:text-sm'
const boxClass = 'flex h-9 min-w-0 flex-1 items-center gap-2 rounded-control border border-input px-2.5 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring [@media(pointer:coarse)]:h-11'

export function FindBar(p: BarProps) {
  const { t } = useI18n()
  const status = !p.query ? '' : p.count ? t('find.count', { i: Math.max(p.index, 0) + 1, n: p.count }) : t('find.none')
  const icon = (label: string, onClick: () => void, children: ReactNode, extra?: { pressed?: boolean; disabled?: boolean; keys?: string }) => (
    <Tooltip label={label}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        aria-pressed={extra?.pressed}
        aria-keyshortcuts={extra?.keys}
        disabled={extra?.disabled}
        className={cn('shrink-0 text-muted-foreground hover:text-foreground', extra?.pressed && 'bg-foreground/10 text-foreground')}
        onPointerDown={keepFocus}
        onClick={onClick}
      >
        {children}
      </Button>
    </Tooltip>
  )
  // Replace and Replace all: named from 640px up, icons on phones (where the field needs the room).
  const named = (label: string, onClick: () => void, svg: ReactNode) => (
    <Button
      variant="ghost"
      size="sm"
      aria-label={label}
      disabled={!p.count || p.words}
      className="shrink-0 text-muted-foreground hover:text-foreground phone:aspect-square phone:px-0"
      onPointerDown={keepFocus}
      onClick={onClick}
    >
      <span className="desk:hidden">{svg}</span>
      <span className="phone:hidden">{label}</span>
    </Button>
  )
  return (
    <div ref={p.barRef} role="search" aria-label={t('find.inNote')} className="grid grid-cols-[minmax(0,1fr)] gap-1.5 px-5 pb-2">
      <div className="flex items-center gap-0.5">
        {/* A box drawn as a field, the count inside its right edge (not in the field's name). */}
        <div className={cn(boxClass, 'mr-1')} onPointerDown={(e) => e.target !== p.inputRef.current && (e.preventDefault(), p.inputRef.current?.focus())}>
          <input
            ref={p.inputRef}
            aria-label={t('find.inNote')}
            type="text"
            value={p.query}
            onChange={(e) => p.onQuery(e.target.value)}
            onKeyDown={(e) => {
              // Ctrl/⌘+Enter is the note's (save and close; with Shift, expand), not the next match.
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return
              e.preventDefault()
              if (e.shiftKey) p.onPrev()
              else p.onNext()
            }}
            placeholder={t('find.inNote')}
            enterKeyHint="search"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={200}
            className={fieldClass}
          />
          <span role="status" aria-live="polite" className="flex shrink-0 items-baseline gap-1.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {status}
            {status && p.words && p.count > 0 && <span className="opacity-80 phone:hidden">· {t('find.eachWord')}</span>}
          </span>
        </div>
        {icon(t('find.exact'), () => p.onExact(!p.exact), <CaseSensitive />, { pressed: p.exact })}
        {icon(t('find.previous'), p.onPrev, <ChevronUp />, { disabled: !p.count, keys: 'Shift+Enter' })}
        {icon(t('find.next'), p.onNext, <ChevronDown />, { disabled: !p.count, keys: 'Enter' })}
        {p.canReplace && (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={p.replaceRow}
            className={cn('shrink-0 text-muted-foreground hover:text-foreground phone:hidden', p.replaceRow && 'text-foreground')}
            onPointerDown={keepFocus}
            onClick={p.onToggleReplace}
          >
            {t('find.replace')}
          </Button>
        )}
        <Tooltip label={t('find.close')}>
          <Button variant="ghost" size="icon-sm" aria-label={t('find.close')} aria-keyshortcuts="Escape" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={p.onClose}>
            <X />
          </Button>
        </Tooltip>
      </div>
      {p.replaceRow && (
        <>
          <div className="flex items-center gap-0.5">
            <div className={cn(boxClass, 'mr-1')}>
              <input
                ref={p.replaceRef}
                aria-label={t('find.replaceWith')}
                type="text"
                value={p.replacement}
                onChange={(e) => p.onReplacement(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return
                  e.preventDefault()
                  p.onReplace()
                }}
                placeholder={t('find.replaceWith')}
                enterKeyHint="done"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                className={fieldClass}
              />
            </div>
            {named(t('find.replace'), p.onReplace, <Replace />)}
            {named(t('find.replaceAll'), p.onReplaceAll, <ReplaceAll />)}
          </div>
          {p.words && p.count > 0 && <p className="text-xs text-muted-foreground">{t('find.notAsWritten')}</p>}
        </>
      )}
    </div>
  )
}
