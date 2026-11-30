import { useEffect, useMemo, useRef } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { FilePlus2 } from 'lucide-react'
import { useI18n } from '@/i18n'
import type { Note } from '@/lib/noteModel'
import { cn } from '@/lib/utils'
import { caretPosition } from './LiveCarets'
import { cardName } from './NoteCard'

interface Props {
  /** The note's text: the list floats at the `[[` that opened it, and focus never leaves the text. */
  textarea: HTMLTextAreaElement
  /** Where the `[[` starts. */
  from: number
  /** The editor's dialog: the list is drawn inside it, since the dialog shuts out everything outside. */
  container: HTMLElement | null
  /** Phones: keep the list inside the dialog, which fills the part of the screen the keyboard leaves. */
  confine?: boolean
  /** The notes to offer, best first. */
  notes: Note[]
  query: string
  /** The highlighted row: an index into `notes`, then the Create row. */
  active: number
  /** For the listbox's and its rows' ids (the textarea points at them). */
  id: string
  folderOf: (n: Note) => string | null
  onPick: (n: Note) => void
  /** Offered as the last row: make a note with this title and link it. */
  createTitle: string | null
  onCreate: () => void
  onActive: (index: number) => void
  onDismiss: () => void
  /** A row is being pressed: the text may lose focus before the click (iPhone, iPad), and the list stays. */
  onPickStart?: () => void
}

/** A row's id, for aria-activedescendant. */
export const pickerRowId = (listId: string, index: number) => `${listId}-${index}`

/**
 * The list of notes `[[` opens (docs/PLAN.md section 10). It floats at the caret while the
 * textarea keeps focus: typing narrows it, ↑ ↓ Enter in the textarea drive it (NoteEditor), and
 * Esc closes it as the top layer, so the note stays open. Rows keep pointer down from taking focus,
 * so a tap picks without closing a phone's keyboard.
 */
export function NoteLinkPicker({ textarea, from, container, confine, notes, query, active, id, folderOf, onPick, createTitle, onCreate, onActive, onDismiss, onPickStart }: Props) {
  const { t } = useI18n()
  // The caret's place in the text is measured once per `[[`: what's typed after it doesn't move it.
  // The textarea's own box is read each time, so the list follows the editor as it scrolls.
  const spot = useMemo(() => caretPosition(textarea, from), [textarea, from])
  const anchor = useRef({
    getBoundingClientRect: () => new DOMRect(),
    contextElement: textarea as Element,
  })
  anchor.current.contextElement = textarea
  anchor.current.getBoundingClientRect = () => {
    const box = textarea.getBoundingClientRect()
    return new DOMRect(box.left + spot.left, box.top + spot.top, 1, spot.height)
  }

  const rows = notes.length + (createTitle ? 1 : 0)
  useEffect(() => {
    document.getElementById(pickerRowId(id, active))?.scrollIntoView({ block: 'nearest' })
  }, [id, active])

  const row = 'flex w-full cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-left text-sm select-none [@media(pointer:coarse)]:min-h-11'
  return (
    <PopoverPrimitive.Root open modal={false} onOpenChange={(open) => !open && onDismiss()}>
      <PopoverPrimitive.Anchor virtualRef={anchor} />
      <PopoverPrimitive.Portal container={container}>
        <PopoverPrimitive.Content
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          collisionBoundary={confine ? container : undefined}
          onOpenAutoFocus={(e) => e.preventDefault()}
          // Focus leaving the text isn't a reason to close: on iPhone and iPad a tap on a row moves it
          // before the row's click arrives. The editor closes the list when the caret leaves the `[[…`.
          onFocusOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          // A tap in the text moves the caret there; the list follows from what's then before it.
          onInteractOutside={(e) => {
            if (e.target instanceof Node && textarea.contains(e.target)) e.preventDefault()
          }}
          className="z-50 flex max-h-[min(20rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-menu border bg-popover text-popover-foreground shadow-raised outline-none animate-in fade-in-0 duration-150"
        >
          <div role="listbox" id={id} aria-label={t('links.pickerLabel')} className="overflow-y-auto overscroll-contain p-1">
            {notes.map((n, i) => {
              const folder = folderOf(n)
              return (
                <div
                  key={n.id}
                  id={pickerRowId(id, i)}
                  role="option"
                  aria-selected={i === active}
                  className={cn(row, i === active && 'bg-accent text-accent-foreground')}
                  onPointerDown={(e) => {
                    e.preventDefault()
                    onPickStart?.()
                  }}
                  onPointerMove={() => i !== active && onActive(i)}
                  onClick={() => onPick(n)}
                >
                  <span className="min-w-0 flex-1 truncate">{cardName(n, t('card.untitled'))}</span>
                  {n.archived && <span className="shrink-0 rounded-full bg-foreground/[0.07] px-1.5 text-[11px] text-muted-foreground">{t('links.archived')}</span>}
                  {folder && <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">{folder}</span>}
                </div>
              )
            })}
            {createTitle && (
              <div
                id={pickerRowId(id, notes.length)}
                role="option"
                aria-selected={active === notes.length}
                className={cn(row, active === notes.length && 'bg-accent text-accent-foreground', notes.length > 0 && 'mt-1')}
                onPointerDown={(e) => {
                    e.preventDefault()
                    onPickStart?.()
                  }}
                onPointerMove={() => active !== notes.length && onActive(notes.length)}
                onClick={onCreate}
              >
                <FilePlus2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{t('links.create', { title: createTitle })}</span>
              </div>
            )}
            {!rows && <p className="px-2 py-1.5 text-sm text-muted-foreground">{query.trim() ? t('links.noMatch') : t('links.nothing')}</p>}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
