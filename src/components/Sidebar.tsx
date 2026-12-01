import { useState, type ReactNode } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { Archive, Bell, Bookmark, ChevronRight, Hash, Images, StickyNote, Trash2, X } from 'lucide-react'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'

/** Where on the board you are, within the notebook that's open. Labels filter Notes. */
export type Place = 'notes' | 'bookmarks' | 'reminders' | 'images' | 'archive' | 'trash'

/**
 * How a sidebar row is marked. 'current': the place you're in, one row at a time (a tint, and
 * aria-current="page"). 'chosen': a choice that narrows that place, the notebook or category (a bar
 * at its edge, lighter than the tint). Neither: an ordinary row.
 */
export type RowMark = 'current' | 'chosen' | undefined

export const rowMarkClass = (mark: RowMark) =>
  mark === 'current'
    ? 'bg-primary/15 font-medium text-foreground'
    : mark === 'chosen'
      ? 'font-medium text-foreground hover:bg-accent before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-link'
      : 'text-foreground/80 hover:bg-accent hover:text-foreground'

export const rowMarkAria = (mark: RowMark) => (mark === 'current' ? ('page' as const) : mark === 'chosen' ? ('true' as const) : undefined)

/** One row of the sidebar: an icon, a name and a count. The same look for places, notebooks and categories. */
export function SideRow({
  mark,
  icon,
  label,
  count,
  onClick,
  extra,
  muted,
  menu,
}: {
  mark: RowMark
  icon: ReactNode
  label: string
  count?: number
  onClick: () => void
  extra?: ReactNode
  muted?: boolean
  /** A ⋯ menu at the row's end: shown on hover or focus (always on touch screens), and while it's open. */
  menu?: ReactNode
}) {
  return (
    <li className={cn(menu && 'group/row relative flex items-center')}>
      <button
        type="button"
        onClick={onClick}
        aria-current={rowMarkAria(mark)}
        className={cn(
          'relative flex h-9 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11',
          rowMarkClass(mark),
          muted && !mark && 'text-muted-foreground',
          menu && 'flex-1 pr-9',
        )}
      >
        <span aria-hidden className="grid size-6 shrink-0 place-items-center [&_svg]:size-4">
          {icon}
        </span>
        <span className="truncate">{label}</span>
        {extra}
        {!!count && <span className="ml-auto pl-2 text-xs tabular-nums text-muted-foreground">{count}</span>}
      </button>
      {menu && (
        <div className="absolute right-1 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(pointer:coarse)]:opacity-100">
          {menu}
        </div>
      )}
    </li>
  )
}

interface PlacesProps {
  active: Place
  counts: Partial<Record<Place, number>>
  /** Places that only show when there's something there (or you're in them). */
  show: { reminders: boolean; images: boolean }
  onPlace: (place: Place) => void
}

/** Notes, Bookmarks, Reminders and Images, at the top of the sidebar. */
export function PlacesNav({ active, counts, show, onPlace }: PlacesProps) {
  const { t } = useI18n()
  const row = (place: Place, icon: ReactNode, label: string) => (
    <SideRow key={place} mark={active === place ? 'current' : undefined} icon={icon} label={label} count={counts[place]} onClick={() => onPlace(place)} />
  )
  return (
    <nav aria-label={t('nav.places')} className="mb-5">
      <ul className="grid gap-0.5">
        {row('notes', <StickyNote />, t('nb.notes'))}
        {row('bookmarks', <Bookmark />, t('bm.view'))}
        {(show.reminders || active === 'reminders') && row('reminders', <Bell />, t('rem.view'))}
        {(show.images || active === 'images') && row('images', <Images />, t('nb.images'))}
      </ul>
    </nav>
  )
}

const LABELS_OPEN_KEY = 'noteflare:labelsOpen'
const readLabelsOpen = () => {
  try {
    return localStorage.getItem(LABELS_OPEN_KEY) !== 'closed'
  } catch {
    return true
  }
}

/**
 * Labels, in the sidebar, folded or not (remembered on this device). One is a filter on Notes:
 * choosing it shows its notes, choosing it again shows all of them.
 */
export function LabelsNav({ labels, active, onLabel }: { labels: string[]; active: string | null; onLabel: (label: string | null) => void }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(readLabelsOpen)
  const toggle = () => {
    setOpen(!open)
    try {
      localStorage.setItem(LABELS_OPEN_KEY, open ? 'closed' : 'open')
    } catch {
      /* per-device preference only */
    }
  }
  if (!labels.length) return null
  return (
    <nav aria-label={t('nav.labels')} className="mt-5 grid gap-1">
      <h2 className="mb-1 flex h-7 items-center [@media(pointer:coarse)]:h-11">
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="flex h-7 flex-1 items-center gap-1 rounded-md pl-2 [@media(pointer:coarse)]:h-11 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex-1">{t('nav.labels')}</span>
          <ChevronRight aria-hidden className={cn('mr-1.5 size-4 transition-transform duration-200', open && 'rotate-90')} />
        </button>
      </h2>
      {open && (
        <ul className="grid gap-0.5">
          {labels.map((l) => (
            <SideRow key={l} mark={active === l ? 'chosen' : undefined} icon={<Hash />} label={l} onClick={() => onLabel(active === l ? null : l)} />
          ))}
        </ul>
      )}
    </nav>
  )
}

/** Archive and Trash, at the bottom of the sidebar. */
export function BinsNav({ active, counts, onPlace }: Omit<PlacesProps, 'show'>) {
  const { t } = useI18n()
  return (
    <nav aria-label={t('nav.bins')} className="mt-5 border-t pt-4">
      <ul className="grid gap-0.5">
        <SideRow mark={active === 'archive' ? 'current' : undefined} icon={<Archive />} label={t('nb.archive')} count={counts.archive} onClick={() => onPlace('archive')} />
        <SideRow mark={active === 'trash' ? 'current' : undefined} icon={<Trash2 />} label={t('nb.trash')} count={counts.trash} onClick={() => onPlace('trash')} />
      </ul>
    </nav>
  )
}

/** The sidebar as a drawer from the left, for phones and narrow windows. */
export function NavDrawer({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  const { t } = useI18n()
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal container={typeof document === 'undefined' ? undefined : document.body}>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <DialogPrimitive.Content
          className={cn(
            'fixed inset-y-0 left-0 z-50 flex w-[min(20rem,85vw)] flex-col border-r bg-background shadow-overlay outline-none',
            'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]',
            'duration-250 ease-[var(--ease-out)] data-[state=open]:animate-in data-[state=open]:slide-in-from-left data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left',
          )}
        >
          <div className="flex h-16 shrink-0 items-center gap-2.5 px-4">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-8" />
            <DialogPrimitive.Title className="flex-1 text-lg font-semibold tracking-tight">NoteFlare</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">{t('nav.drawer')}</DialogPrimitive.Description>
            <DialogPrimitive.Close className="grid size-10 [@media(pointer:coarse)]:size-11 place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <X className="size-5" />
              <span className="sr-only">{t('common.close')}</span>
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-6">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
