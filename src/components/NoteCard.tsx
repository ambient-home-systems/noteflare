import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { ArrowDown, Bell, Check, LayoutTemplate, Pin } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Note, NotePatch } from '@/lib/notes'
import { toggleTask } from '@/lib/notes'
import { cipherNoise, REVEAL_NOISE, VT_CLASS, vtName } from '@/lib/motion'
import { remeasure, skipWhenOffscreen } from '@/lib/offscreen'
import { NoteMarkdown } from './NoteMarkdown'
import { hostOf } from '@/lib/bookmarks'
import { NoteActions, NoteActionsPreview, PinButton, type MenuPoint } from './NoteActions'
import { ReminderMenu } from './ReminderMenu'
import { colorVar } from './noteColors'
import { CategoryIcon } from './CategoryIcon'
import { useI18n } from '@/i18n'
import { personName, useSpaceBoard } from '@/lib/spaces'
import { useInProtected } from '@/lib/protected'
import { CardTabContext } from '@/lib/cardFocus'
import { fullDateTime, listDate, shortDate } from '@/lib/time'
import { editedTime, type NoteSort } from '@/lib/sortNotes'
import { isTemplate } from '@/lib/kinds'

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
  /** Pick or unpick the note; `range`: every note from the one picked last to this one (Shift+click). */
  onSelect?: (id: string, range?: boolean) => void
  /** The note's category, shown as a chip; left out where the board shows that category already. */
  category?: Note
  /** List view: a compact row (title, one line of text, chips, reminder, date, ⋯) instead of a card. */
  compact?: boolean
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

export const NoteCard = memo(function NoteCard({ note, revealIndex, lifted, focused, onOpen, onChange, onDeleteForever, onCopy, reorder, dragging, dropTarget, selecting, selected, onSelect, category, compact }: NoteCardProps) {
  const { t } = useI18n()
  const space = useSpaceBoard()
  const template = isTemplate(note)
  // On touch screens one ⋯ in the corner holds every action; a trashed note keeps its two (Restore, Delete forever).
  const touchActions = !selecting && !note.trashedAt
  const inProtected = useInProtected()
  // Touch: a long press picks the card and starts select mode; the click that ends it doesn't open it.
  const press = useRef<{ timer: number; x: number; y: number } | null>(null)
  const pressed = useRef(false)
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
  }
  /**
   * Open the note; in select mode, pick it. With a mouse, as in a desktop app: Ctrl/⌘+click picks
   * it (starting select mode), and Shift+click picks every note from the one picked last to it.
   */
  const activate = (e?: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    if (pressed.current) return void (pressed.current = false)
    const canPick = !!onSelect && !note.trashedAt && !space?.readOnly
    if (canPick && e?.shiftKey) {
      // The browser took Shift+click as "select the text up to here".
      getSelection()?.removeAllRanges()
      onSelect(note.id, true)
    } else if (selecting || (canPick && (e?.ctrlKey || e?.metaKey))) onSelect?.(note.id)
    else onOpen(note.id)
  }
  // Where the card was right-clicked: its menu opens there (NoteActions).
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)
  const closeMenu = useCallback(() => setMenuAt(null), [])
  // Once it has closed (the menu keeps the focus while it's open), focus returns to the card, as it does to a menu's button.
  const menuWasOpen = useRef(false)
  useEffect(() => {
    if (!menuAt && menuWasOpen.current) cardRef.current?.querySelector<HTMLElement>('[data-card-open]')?.focus({ preventScroll: true })
    menuWasOpen.current = !!menuAt
  }, [menuAt])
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
    activate(e)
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
      onClick={(e) => e.target === e.currentTarget && activate(e)}
      onFocus={() => setActive(true)}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setReached(true)}
      onPointerDown={(e) => {
        if (e.pointerType !== 'touch' || selecting || !onSelect || space?.readOnly || (e.target as HTMLElement).closest('input, a, [role=menu]')) return
        pressed.current = false
        const timer = window.setTimeout(() => {
          press.current = null
          pressed.current = true
          navigator.vibrate?.(10)
          onSelect(note.id)
        }, 500)
        press.current = { timer, x: e.clientX, y: e.clientY }
      }}
      onPointerMove={(e) => {
        const p = press.current
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancelPress()
      }}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={(e) => {
        if (pressed.current) return e.preventDefault()
        const target = e.target as HTMLElement
        // The browser's own menu stays: in the card's menu itself (drawn elsewhere, but its events come here),
        // in select mode, with Shift, on a link or a field, and on selected text (to copy it).
        if (!e.currentTarget.contains(target) || selecting || e.shiftKey || target.closest('a, input, textarea') || !(getSelection()?.isCollapsed ?? true)) return
        e.preventDefault()
        // From the keyboard (the Menu key, Shift+F10) there may be no pointer position: the card's corner then.
        const r = e.currentTarget.getBoundingClientRect()
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
        setReached(true)
        setMenuAt(inside ? { x: e.clientX, y: e.clientY } : { x: r.left + 24, y: r.top + 24 })
      }}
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
        compact && 'rounded-lg shadow-none',
        'transition-[box-shadow,opacity,translate,scale] duration-200 ease-[var(--ease-out)]',
        // A shadow on hover, no lift: on a dense board a card moving under the pointer is noise.
        compact ? 'hover:shadow-card' : 'hover:shadow-raised active:scale-[0.985]',
        note.color === 'default' ? 'border-border' : 'border-transparent',
        lifted && 'opacity-0',
        // Being dragged: a faint copy marks where it will land.
        dragging && 'opacity-40 ring-2 ring-ring',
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
      {compact ? (
        <CompactRow
          note={note}
          name={name}
          category={category}
          selecting={selecting}
          selected={selected}
          onClick={clickCard}
          actions={
            touchActions || note.trashedAt ? (
              note.trashedAt ? (
                <NoteActions note={note} onChange={change} onDeleteForever={() => onDeleteForever(note.id)} onCopy={() => onCopy(note)} menuAt={menuAt} onMenuClose={closeMenu} />
              ) : (
                <NoteActions note={note} variant="touch" onChange={change} onDeleteForever={() => onDeleteForever(note.id)} onCopy={() => onCopy(note)} menuAt={menuAt} onMenuClose={closeMenu} />
              )
            ) : null
          }
          live={live}
          inProtected={inProtected}
        />
      ) : (
      <div onClick={clickCard} className={cn('relative z-[1] p-4 pb-2 phone:p-3', touchActions && '[@media(hover:none)]:pb-3.5 phone:[@media(hover:none)]:pb-3', revealing && 'reveal-content')}>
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
          <div className="absolute top-2 right-2 z-10 flex phone:top-1 phone:right-1">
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
              'mb-1.5 pr-8 text-[1.0625rem] font-semibold leading-snug phone:mb-1 phone:text-base',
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
            className={cn('max-h-80 overflow-hidden phone:max-h-40', clipped && '[mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]')}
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

        {(note.labels.length > 0 || category || template) && (
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {template && <TemplateChip />}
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
            {live ? <NoteActions note={note} onChange={change} onDeleteForever={() => onDeleteForever(note.id)} onCopy={() => onCopy(note)} menuAt={menuAt} onMenuClose={closeMenu} /> : <NoteActionsPreview note={note} />}
          </div>
        )}
      </div>
      )}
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

/**
 * The list view's columns on a desktop screen (LIST-02): from 1024px up, when the list is at least 42rem
 * wide, a row is a line of a table: title and text, labels, reminder, edited, ⋯, and from 56rem the
 * folder too. The widths are fixed, so the columns line up from row to row and with the header above
 * them. They are container queries on the list's section (`@container`): the sidebar's width changes
 * how wide the list is, not only the window. Narrower, a row is as it always was.
 */
const COL = {
  /** Today's row, below the table: hidden once the columns show. */
  narrowOnly: 'lg:@2xl:hidden',
  folder: 'hidden w-40 shrink-0 items-center lg:@4xl:flex',
  labels: 'hidden w-40 shrink-0 items-center gap-1 overflow-hidden lg:@2xl:flex lg:@4xl:w-56',
  /** In the labels column while there's no room for the folder's own. */
  folderInLabels: 'lg:@4xl:hidden',
  bell: 'hidden w-4 shrink-0 justify-center lg:@2xl:flex',
  date: 'hidden w-20 shrink-0 justify-end text-xs text-muted-foreground tabular-nums lg:@2xl:flex',
  /** ⋯ (Restore and Delete forever in the trash), a fixed width so the date lines up while selecting too. */
  actions: 'lg:@2xl:justify-end',
} as const
/** The actions' column: one ⋯, or the trash's two buttons. */
const actionsWidth = (trash: boolean) => (trash ? 'lg:@2xl:w-16' : 'lg:@2xl:w-8')

/** "+n" after the labels shown, the rest named in its tooltip. */
const MORE = 'shrink-0 rounded-full px-1 py-0.5 text-xs text-muted-foreground tabular-nums'

/** The row's padding and gaps, shared with the header so its words sit over the columns. */
const ROW = 'flex items-center gap-3 pr-2 pl-3'

/**
 * A note as one row of the list view (LIST-01): a stripe of its color, its title (or first line) and
 * one line of its text, its folder and labels, a bell when it has a reminder, when it last changed,
 * and ⋯ for its actions (faint until hover on pointer screens). About 60 px tall.
 */
function CompactRow({ note, name, category, selecting, selected, onClick, actions, live, inProtected }: {
  note: Note
  name: string
  category?: Note
  selecting?: boolean
  selected?: boolean
  onClick: (e: MouseEvent) => void
  actions: ReactNode
  live: boolean
  inProtected: boolean
}) {
  const template = isTemplate(note)
  const excerpt = useMemo(() => {
    const lines = note.body
      .split('\n')
      .map((l) => l.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|#{1,6}\s+|>\s*)/, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').trim())
      .filter(Boolean)
    // Untitled: the name is the first line already, so the excerpt starts after it.
    return (note.title.trim() ? lines : lines.slice(1)).join(' · ')
  }, [note.body, note.title])
  const edited = editedTime(note)
  const reminder = !!note.reminder && !note.trashedAt && !inProtected
  // The table's labels column: two chips, then "+n" naming the rest. While the folder shares the column
  // (a narrower list), one label beside it, so neither is cut down to a letter.
  const more = note.labels.slice(2)
  const moreBesideFolder = category ? note.labels.slice(1) : more
  const folderChip = category && (
    <span title={category.title} className="flex min-w-0 items-center gap-1 rounded-full bg-foreground/[0.07] py-0.5 pr-2 pl-0.5 text-xs font-medium">
      <CategoryIcon icon={category.icon} color={category.color} className="size-4 shrink-0 rounded-full [&_svg]:size-2.5" />
      <span className="truncate">{category.title}</span>
    </span>
  )
  return (
    <div onClick={onClick} className={cn(ROW, 'relative z-[1] min-h-14 py-2')}>
      <span aria-hidden className={cn('w-1 self-stretch rounded-full', note.color === 'default' ? 'bg-foreground/10' : 'bg-foreground/25')} />
      {selecting && (
        <span aria-hidden className={cn('grid size-6 shrink-0 place-items-center rounded-full border-2', selected ? 'border-primary bg-primary text-primary-foreground' : 'border-foreground/30 bg-background/60')}>
          {selected && <Check className="size-4" />}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <h3 className="flex items-center gap-1.5 truncate text-sm font-semibold">
          {note.pinned && <Pin aria-hidden className="size-3.5 shrink-0 fill-current" />}
          <span className="truncate">{name}</span>
        </h3>
        {excerpt && <p className="truncate text-xs text-muted-foreground">{excerpt}</p>}
      </div>
      {(category || note.labels.length > 0 || template) && (
        <ul className={cn('hidden max-w-[40%] shrink items-center gap-1 overflow-hidden md:flex', COL.narrowOnly)}>
          {template && <TemplateChip />}
          {category && <li className="truncate rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs font-medium">{category.title}</li>}
          {note.labels.slice(0, 2).map((l) => (
            <li key={l} className="truncate rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs">
              {l}
            </li>
          ))}
        </ul>
      )}
      <div className={COL.folder}>{folderChip}</div>
      <ul className={COL.labels}>
        {template && <TemplateChip />}
        {folderChip && <li className={cn('flex min-w-0 shrink', COL.folderInLabels)}>{folderChip}</li>}
        {note.labels.slice(0, 2).map((l, i) => (
          <li key={l} title={l} className={cn('min-w-0 shrink truncate rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs', i === 1 && category && 'hidden lg:@4xl:block')}>
            {l}
          </li>
        ))}
        {moreBesideFolder.length > 0 && (
          <li title={moreBesideFolder.join(', ')} className={cn(MORE, category && COL.folderInLabels)}>
            +{moreBesideFolder.length}
          </li>
        )}
        {category && more.length > 0 && (
          <li title={more.join(', ')} className={cn(MORE, 'hidden lg:@4xl:block')}>
            +{more.length}
          </li>
        )}
      </ul>
      {reminder && <Bell aria-hidden className={cn('size-4 shrink-0 text-muted-foreground', COL.narrowOnly)} />}
      <span className={COL.bell}>{reminder && <Bell aria-hidden className="size-4 text-muted-foreground" />}</span>
      <time dateTime={new Date(note.updatedAt).toISOString()} className={cn('shrink-0 text-xs text-muted-foreground tabular-nums phone:hidden', COL.narrowOnly)}>
        {shortDate(note.updatedAt)}
      </time>
      <time dateTime={new Date(edited).toISOString()} title={fullDateTime(edited)} className={COL.date}>
        {listDate(edited)}
      </time>
      {!selecting && actions ? (
        <div className={cn('flex shrink-0', COL.actions, actionsWidth(!!note.trashedAt), !live && !HOVERLESS && 'opacity-60 group-hover:opacity-100')}>{actions}</div>
      ) : (
        <span aria-hidden className={cn('hidden shrink-0 lg:@2xl:block', actionsWidth(!!note.trashedAt))} />
      )}
    </div>
  )
}

/**
 * Above the list view's first section on a desktop screen: the columns' names. Title and Edited sort the
 * place (the same choice as the Sort menu), and choosing the sort that's on goes back to Your order.
 * Where there's no sort (Trash, Reminders) they're words only. Not inside the list itself: dragging
 * measures the rows there (src/lib/dragPreview.ts).
 */
export function ListHeader({ sort, onSort, selecting, trash }: { sort?: NoteSort; onSort?: (sort: NoteSort) => void; selecting?: boolean; trash?: boolean }) {
  const { t } = useI18n()
  const column = (key: 'title' | 'edited', label: string, className?: string) => {
    if (!onSort) return <span className={className}>{label}</span>
    const on = sort === key
    return (
      <button
        type="button"
        aria-pressed={on}
        title={on ? t('sort.useManual') : t('sort.trigger', { sort: t(key === 'title' ? 'sort.title' : 'sort.edited') })}
        onClick={() => onSort(on ? 'manual' : key)}
        className={cn(
          '-mx-1 flex items-center gap-1 rounded px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
          on && 'font-medium text-foreground',
          className,
        )}
      >
        {label}
        {/* Newest first, A to Z: the arrow points down the list. */}
        {on && <ArrowDown aria-hidden className="size-3" />}
      </button>
    )
  }
  return (
    <div className={cn(ROW, 'mb-1 hidden h-7 border border-transparent text-xs text-muted-foreground lg:@2xl:flex')}>
      <span aria-hidden className="w-1 shrink-0" />
      {selecting && <span aria-hidden className="w-6 shrink-0" />}
      <div className="flex min-w-0 flex-1">{column('title', t('list.colTitle'))}</div>
      <span className={cn(COL.folder, 'truncate')}>{t('list.colFolder')}</span>
      <span className={cn(COL.labels, 'truncate')}>{t('list.colLabels')}</span>
      <span aria-hidden className={COL.bell} />
      <div className={COL.date}>{column('edited', t('list.colEdited'), '-mr-1')}</div>
      <span aria-hidden className={cn('hidden shrink-0 lg:@2xl:block', actionsWidth(!!trash))} />
    </div>
  )
}

/** A template in the trash (the only place one shows as a card) says what it is. */
function TemplateChip() {
  const { t } = useI18n()
  return (
    <li className="flex items-center gap-1 rounded-full bg-foreground/[0.07] py-0.5 pr-2 pl-1.5 text-xs font-medium">
      <LayoutTemplate aria-hidden className="size-3.5" />
      {t('tpl.badge')}
    </li>
  )
}
