import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { Check, Pin } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Note, NotePatch } from '@/lib/notes'
import { toggleTask } from '@/lib/notes'
import { cipherNoise, REVEAL_NOISE, VT_CLASS, vtName } from '@/lib/motion'
import { remeasure, skipWhenOffscreen } from '@/lib/offscreen'
import { NoteMarkdown } from './NoteMarkdown'
import { hostOf } from '@/lib/bookmarks'
import { NoteActions, NoteActionsPreview, PinButton } from './NoteActions'
import { ReminderMenu } from './ReminderMenu'
import { colorVar } from './noteColors'
import { CategoryIcon } from './CategoryIcon'
import { useI18n } from '@/i18n'
import { personName, useSpaceBoard } from '@/lib/spaces'
import { useInProtected } from '@/lib/protected'
import { CardTabContext } from '@/lib/cardFocus'

export interface NoteCardProps {
  note: Note
  /** Position in the unlock "decrypt" animation; undefined = no animation. */
  revealIndex?: number
  /** Open in the editor: hide the card so the editor appears lifted out of the grid. */
  lifted?: boolean
  /** Just closed from the editor: keep the top layer while it settles back into the grid. */
  focused?: boolean
  onOpen: (id: string) => void
  onChange: (id: string, patch: NotePatch, immediate?: boolean) => void
  onDeleteForever: (id: string) => void
  onCopy: (note: Note) => void
  /** Drag-and-drop reordering; omitted where the order can't change (trash). */
  reorder?: ReorderHandlers
  /** This card is being dragged. */
  dragging?: boolean
  /** Another card is being dragged over this one. */
  dropTarget?: boolean
  /** Select mode: a click picks the card instead of opening it. */
  selecting?: boolean
  /** This card is picked (select mode). */
  selected?: boolean
  onSelect?: (id: string) => void
  /** The note's category, shown as a chip; left out where the board shows that category already. */
  category?: Note
}

export interface ReorderHandlers {
  onDragStart: (id: string) => void
  onDragOver: (id: string) => void
  onDrop: (id: string) => void
  onDragEnd: () => void
  /** Keyboard: move one place earlier (-1) or later (1). */
  onMove: (id: string, delta: -1 | 1) => void
}

/** Marks a drag as a note being reordered, so it is never mistaken for dropped files. */
export const NOTE_DRAG_TYPE = 'application/x-noteflare-note'
const isNoteDrag = (e: DragEvent<HTMLElement>) => Array.from(e.dataTransfer.types).includes(NOTE_DRAG_TYPE)

/** What a card is called for screen readers and the open button: its title, else its first line (60 characters at most). */
export function cardName(note: Pick<Note, 'title' | 'body' | 'bookmark'>, untitled: string): string {
  const title = note.title.trim()
  if (title) return title
  const first = note.body
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|#{1,6}\s+|>\s*)/, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').trim())
    .find(Boolean)
  if (first) return first.length > 60 ? `${first.slice(0, 59).trimEnd()}…` : first
  return note.bookmark ? hostOf(note.bookmark.url) : untitled
}

/** Touch screens: no hover to reach a card first, so its pin is a working button from the start. */
const HOVERLESS = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches

/** Move focus to the next or previous card's open button, in board order. */
function focusNeighbour(from: HTMLElement, delta: 1 | -1) {
  const all = Array.from(document.querySelectorAll<HTMLElement>('[data-card-open]'))
  all[all.indexOf(from) + delta]?.focus()
}

const reveal =
  'opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
/** The actions row keeps its place, so it shows faintly at rest rather than as an empty strip; fully on hover or focus. */
const dim =
  'opacity-60 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'

export const NoteCard = memo(function NoteCard({ note, revealIndex, lifted, focused, onOpen, onChange, onDeleteForever, onCopy, reorder, dragging, dropTarget, selecting, selected, onSelect, category }: NoteCardProps) {
  const { t } = useI18n()
  const space = useSpaceBoard()
  // On touch screens one ⋯ in the corner holds every action; a trashed note keeps its two (Restore, Delete forever).
  const touchActions = !selecting && !note.trashedAt
  const inProtected = useInProtected()
  const activate = () => (selecting ? onSelect?.(note.id) : onOpen(note.id))
  // In a shared notebook, a note someone else changed last says who.
  const editedBy = space && note.updatedBy && note.updatedBy !== space.me ? note.updatedBy : null
  const change = (patch: NotePatch) => onChange(note.id, patch, true)
  // Stable while the note is, so the memoized Markdown doesn't redraw (and its checkboxes don't remount
  // mid-click) when only the card's focus changes.
  const toggleTaskAt = useCallback((i: number) => onChange(note.id, { body: toggleTask(note.body, i) }, true), [onChange, note.id, note.body])
  const cardRef = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [clipped, setClipped] = useState(false)
  const revealing = revealIndex !== undefined
  const noise = useMemo(() => (revealing ? cipherNoise(REVEAL_NOISE) : ''), [revealing])
  const name = cardName(note, t('card.untitled'))
  // The card's own buttons are Tab stops only while focus is inside it (src/lib/cardFocus.ts).
  const [active, setActive] = useState(false)
  // Its menus and tooltips are built once it's reached: by the pointer, or by focus (NoteActionsPreview until then).
  const [reached, setReached] = useState(false)
  const live = reached || active
  /** A click anywhere on the card that isn't on one of its controls opens it (or picks it). */
  const clickCard = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('a, button, input, label, select, textarea, [role=button], [role=menu], [role=menuitem]')) return
    activate()
  }
  const onOpenKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft'
    const on = e.key === 'ArrowDown' || e.key === 'ArrowRight'
    if (!back && !on) return
    e.preventDefault()
    // Alt+arrows move the card; arrows alone move to the next card.
    if (e.altKey) reorder?.onMove(note.id, back ? -1 : 1)
    else focusNeighbour(e.currentTarget, back ? -1 : 1)
  }

  // Fade the bottom only when the content is actually clipped. The text's own height, not scrollHeight:
  // a checkbox's tap area may reach a few pixels past the last line without anything being cut off.
  useEffect(() => {
    const el = bodyRef.current
    const content = el?.lastElementChild as HTMLElement | null
    if (!el || !content) return
    const check = () => setClipped(content.offsetHeight > el.clientHeight + 1)
    // The observer reports the first size itself, after layout: measuring here would force a layout per card.
    const ro = new ResizeObserver(check)
    ro.observe(el)
    ro.observe(content)
    return () => ro.disconnect()
  }, [note.body])

  useEffect(() => skipWhenOffscreen(cardRef.current!), [])
  // New content, new height: measure before the card may be skipped again.
  useEffect(() => remeasure(cardRef.current!), [note.title, note.body, note.labels, note.reminder, category, editedBy])

  const style = {
    background: colorVar(note.color),
    // The name applies only while `transition()` marks the card (index.css).
    '--vt': vtName(note.id),
    viewTransitionName: lifted ? 'none' : undefined,
    viewTransitionClass: focused ? VT_CLASS.editor : VT_CLASS.card,
    '--i': revealIndex ?? 0,
  } as CSSProperties

  return (
    // A plain article with a heading. Its one "open" control is the button under the content, named after
    // the note; the content passes a click on it to that button's action, its own controls keep theirs.
    <article
      ref={cardRef}
      data-note={note.id}
      // A click on the card itself (its content not drawn yet, just scrolled in) opens it too.
      onClick={(e) => e.target === e.currentTarget && activate()}
      onFocus={() => setActive(true)}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setReached(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setActive(false)
      }}
      draggable={!!reorder}
      onDragStart={
        reorder &&
        ((e) => {
          e.dataTransfer.setData(NOTE_DRAG_TYPE, note.id)
          e.dataTransfer.effectAllowed = 'move'
          reorder.onDragStart(note.id)
        })
      }
      onDragOver={
        reorder &&
        ((e) => {
          if (!isNoteDrag(e)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          reorder.onDragOver(note.id)
        })
      }
      onDrop={
        reorder &&
        ((e) => {
          if (!isNoteDrag(e)) return
          e.preventDefault()
          reorder.onDrop(note.id)
        })
      }
      onDragEnd={reorder && (() => reorder.onDragEnd())}
      className={cn(
        'paper group relative cursor-pointer overflow-hidden rounded-surface border shadow-card outline-none',
        'transition-[box-shadow,opacity,translate,scale] duration-200 ease-[var(--ease-out)]',
        'hover:-translate-y-0.5 hover:shadow-raised active:scale-[0.985]',
        note.color === 'default' ? 'border-border' : 'border-transparent',
        lifted && 'opacity-0',
        dragging && 'opacity-40',
        dropTarget && 'ring-[3px] ring-ring',
        selected && 'ring-[3px] ring-primary',
      )}
      style={style}
    >
      <button
        type="button"
        data-card-open=""
        aria-label={name}
        aria-pressed={selecting ? !!selected : undefined}
        aria-keyshortcuts={reorder ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
        onClick={activate}
        onKeyDown={onOpenKey}
        // Its focus ring is drawn inside the card's edge (the card clips anything outside).
        className="absolute inset-0 z-0 cursor-pointer rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      />
      <CardTabContext.Provider value={active}>
      {/* Phones get tighter padding and type, so two or three cards fit on a screen. */}
      <div onClick={clickCard} className={cn('relative z-[1] p-4 pb-2 max-sm:p-3', touchActions && '[@media(hover:none)]:pb-3.5 max-sm:[@media(hover:none)]:pb-3', revealing && 'reveal-content')}>
        {selecting ? (
          <span
            aria-hidden
            className={cn(
              'absolute top-2.5 right-2.5 z-10 grid size-6 place-items-center rounded-full border-2 transition-colors',
              selected ? 'border-primary bg-primary text-primary-foreground' : 'border-foreground/30 bg-background/60',
            )}
          >
            {selected && <Check className="size-4" />}
          </span>
        ) : (
          <div className="absolute top-2 right-2 z-10 flex max-sm:top-1 max-sm:right-1">
            {/* Pointer screens: Pin shows on hover (always, once pinned). Touch screens: a pinned note shows its pin, and ⋯ holds the rest. */}
            <div className={cn(note.pinned ? '' : cn(reveal, touchActions && '[@media(hover:none)]:hidden'))}>
              {live || HOVERLESS ? (
                <PinButton note={note} onChange={change} />
              ) : (
                note.pinned && (
                  <span aria-hidden className="grid size-8 place-items-center [&_svg]:size-4 [@media(pointer:coarse)]:size-11">
                    <Pin className="fill-current" />
                  </span>
                )
              )}
            </div>
            {touchActions && (
              <div className="hidden [@media(hover:none)]:block">
                <NoteActions note={note} variant="touch" onChange={change} onDeleteForever={() => onDeleteForever(note.id)} onCopy={() => onCopy(note)} />
              </div>
            )}
          </div>
        )}

        {!note.title && <h3 className="sr-only">{name}</h3>}
        {note.title && (
          <h3
            className={cn(
              'mb-1.5 pr-8 text-[1.0625rem] font-semibold leading-snug max-sm:mb-1 max-sm:text-base',
              touchActions && (note.pinned ? '[@media(hover:none)]:pr-20' : '[@media(hover:none)]:pr-10'),
            )}
          >
            {note.title}
          </h3>
        )}

        {note.bookmark ? (
          // A bookmark (seen as a card only in the trash): its site and description, not Markdown.
          <div className="grid gap-1 text-sm">
            <p className="truncate text-muted-foreground">{hostOf(note.bookmark.url)}</p>
            {note.bookmark.description && <p className="line-clamp-3">{note.bookmark.description}</p>}
          </div>
        ) : note.body ? (
          <div
            ref={bodyRef}
            // A clipped card fades over its last lines only, right down to its edge: no blank band below.
            className={cn('max-h-80 overflow-hidden max-sm:max-h-40', clipped && '[mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]')}
          >
            {/* Without a title, the first lines make room for the ⋯ (and pin) in the corner on touch screens. */}
            {touchActions && !note.title && <span aria-hidden className={cn('float-right hidden h-7 [@media(hover:none)]:block', note.pinned ? 'w-20' : 'w-10')} />}
            <NoteMarkdown
              source={note.body}
              preview
              onToggleTask={note.trashedAt || selecting || space?.readOnly ? undefined : toggleTaskAt}
            />
          </div>
        ) : (
          !note.title && <p className="text-muted-foreground">{t('card.empty')}</p>
        )}

        {note.reminder && !note.trashedAt && !inProtected && (
          <div className="mt-3">
            <ReminderMenu note={note} onChange={change} variant="chip" />
          </div>
        )}

        {(note.labels.length > 0 || category) && (
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {category && (
              <li title={category.title} className="flex max-w-full items-center gap-1 truncate rounded-full bg-foreground/[0.07] py-0.5 pr-2 pl-0.5 text-xs font-medium">
                <CategoryIcon icon={category.icon} color={category.color} className="size-4 rounded-full [&_svg]:size-2.5" />
                <span className="truncate">{category.title}</span>
              </li>
            )}
            {note.labels.map((l) => (
              <li key={l} title={l} className="max-w-full truncate rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs">
                {l}
              </li>
            ))}
          </ul>
        )}

        {editedBy && (
          <p className="mt-2.5 truncate text-xs text-muted-foreground" title={editedBy}>
            {t('sp.editedBy', { name: personName(editedBy) })}
          </p>
        )}

        {selecting ? (
          <div className="h-2" />
        ) : (
          // Pointer screens: the actions' row, faint until hover or keyboard focus. Touch screens use ⋯ (above), except in the trash.
          <div className={cn('-ml-2 mt-1 flex h-8 items-center gap-0.5', dim, touchActions && '[@media(hover:none)]:hidden', clipped && 'mt-0')}>
            {live ? <NoteActions note={note} onChange={change} onDeleteForever={() => onDeleteForever(note.id)} onCopy={() => onCopy(note)} /> : <NoteActionsPreview note={note} />}
          </div>
        )}
      </div>
      </CardTabContext.Provider>

      {revealing && (
        <>
          <div aria-hidden className="reveal-cipher">
            {noise}
          </div>
          <div aria-hidden className="reveal-scan" />
        </>
      )}
    </article>
  )
})
