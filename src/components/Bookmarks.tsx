import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import {
  Archive,
  ArchiveRestore,
  BookmarkPlus,
  Check,
  BookOpenText,
  Circle,
  CircleCheck,
  Ellipsis,
  FileDown,
  Globe,
  History,
  ImageDown,
  LayoutGrid,
  Lock,
  MousePointerClick,
  Pencil,
  Rows3,
  SearchX,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Segmented } from '@/components/ui/segmented'
import { Tooltip } from '@/components/ui/tooltip'
import { PointMenu, type MenuPoint } from './NoteActions'
import { useI18n } from '@/i18n'
import { deleteAttachments, gridObjectUrl, useAttachments } from '@/lib/attachments'
import { filterBookmarks, hostOf, UNREAD_LEGEND_KEY, waybackUrl, type BookmarkFilter } from '@/lib/bookmarks'
import { savePageCopy, storePreview, unfurlLink } from '@/lib/bookmarkSave'
import type { Categories } from '@/lib/categories'
import type { Note, NotePatch } from '@/lib/notes'
import { PROTECTED } from '@/lib/protected'
import { useNoteMove, useReadOnly } from '@/lib/spaces'
import { shortDate } from '@/lib/time'
import { cn } from '@/lib/utils'
import { CategoryIcon } from './CategoryIcon'
import { EmptyState } from './EmptyState'
import { NOTE_DRAG_TYPE } from './NoteCard'
import { PageCopyDialog } from './PageCopyDialog'
import { SpaceIcon } from './SpaceDialogs'
import { SortMenu } from './SortFilterMenus'
import { sortNotes, type NoteSort } from '@/lib/sortNotes'

type Layout = 'list' | 'cards'
const LAYOUT_KEY = 'noteflare:bookmarkLayout'
const readLayout = (): Layout => {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'cards' ? 'cards' : 'list'
  } catch {
    return 'list'
  }
}

interface Props {
  /** The bookmarks in the current category (or all), not in the trash. */
  bookmarks: Note[]
  categories: Categories
  /** The category the board shows: its own chip is left off the rows. */
  scopeId?: string
  query: string
  onAdd: () => void
  onEdit: (id: string) => void
  onChange: (id: string, patch: NotePatch) => void
  onTrash: (id: string) => void
  onCapture: () => void
  /** Hears which bookmarks the list shows after its own filters, for selecting them. */
  onShown?: (shown: Note[]) => void
  /** Select mode: a click picks a bookmark instead of opening it; with Shift, every bookmark from the one picked last. */
  selection?: { selected: ReadonlySet<string>; onSelect: (id: string, range?: boolean) => void }
  /** Out of select mode, Ctrl/⌘+click and Shift+click pick a bookmark, starting it; absent where nothing can be picked (a viewer). */
  onPick?: (id: string, range?: boolean) => void
  /** Empty the search box (offered when a search finds nothing). */
  onClearSearch?: () => void
  /** All, To read or Archived: kept by the notebook, so the sidebar's Archive can open archived bookmarks. */
  filter: BookmarkFilter
  onFilter: (filter: BookmarkFilter) => void
  /** Put a bookmark in another's place, or one place earlier or later, among those the list shows. */
  onReorder?: (id: string, targetId: string) => void
  onMove?: (id: string, delta: -1 | 1) => void
  /** The order the list is in (src/lib/sortNotes.ts): Your order by default, chosen on this device. */
  sort?: NoteSort
  onSort?: (sort: NoteSort) => void
}

/** The bookmark list: newest first, with read-later, archive, tags, sites and search, as rows or cards. */
export function Bookmarks({ bookmarks, categories, scopeId, query, onAdd, onEdit, onChange, onTrash, onCapture, onShown, selection, onPick, onClearSearch, filter, onFilter: setFilter, onReorder, onMove, sort = 'manual', onSort }: Props) {
  const { t, lang } = useI18n()
  const [tag, setTag] = useState<string | undefined>()
  const [site, setSite] = useState<string | undefined>()
  const [layout, setLayoutState] = useState<Layout>(readLayout)
  const setLayout = (l: Layout) => {
    setLayoutState(l)
    try {
      localStorage.setItem(LAYOUT_KEY, l)
    } catch {
      /* private mode: just for now */
    }
  }
  const [reading, setReading] = useState<string | null>(null)
  const [dragId, setDrag] = useState<string | null>(null)
  const [overId, setOver] = useState<string | null>(null)
  const order: BookmarkOrder | undefined = onReorder && onMove ? { dragId, overId, setDrag, setOver, onReorder, onMove } : undefined
  const tools = useBookmarkTools(bookmarks, onChange, setReading)
  const tags = useMemo(() => [...new Set(bookmarks.filter((b) => !b.archived || filter === 'archived').flatMap((b) => b.labels))].sort((a, b) => a.localeCompare(b)), [bookmarks, filter])
  const shown = useMemo(() => {
    const found = filterBookmarks(bookmarks, { filter, tag, site, query, categories })
    return sort === 'manual' ? found : sortNotes(found, sort, lang)
  }, [bookmarks, filter, tag, site, query, categories, sort, lang])
  useEffect(() => onShown?.(shown), [shown]) // eslint-disable-line react-hooks/exhaustive-deps
  const unread = useMemo(() => bookmarks.filter((b) => !b.archived && b.bookmark?.unread).length, [bookmarks])
  const [showLegend, setShowLegend] = useState(() => {
    try {
      return localStorage.getItem(UNREAD_LEGEND_KEY) !== 'hidden'
    } catch {
      return true
    }
  })
  const hideLegend = () => {
    setShowLegend(false)
    try {
      localStorage.setItem(UNREAD_LEGEND_KEY, 'hidden')
    } catch {
      /* per-device */
    }
  }
  const archived = useMemo(() => bookmarks.filter((b) => b.archived).length, [bookmarks])
  // A tag that no bookmark here has any more stops filtering.
  useEffect(() => {
    if (tag && !tags.includes(tag)) setTag(undefined)
  }, [tag, tags])

  if (!bookmarks.length) {
    return (
      <EmptyState icon={<BookmarkPlus />} title={t('bm.emptyTitle')} body={t('bm.emptyBody')}>
        <Button onClick={onAdd}>
          <BookmarkPlus /> {t('bm.new')}
        </Button>
        <Button variant="outline" onClick={onCapture}>
          <MousePointerClick /> {t('bm.capture')}
        </Button>
      </EmptyState>
    )
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          label={t('bm.filter')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('bm.all') },
            { value: 'unread', label: unread ? `${t('bm.unread')} ${unread}` : t('bm.unread') },
            { value: 'archived', label: archived ? `${t('bm.archived')} ${archived}` : t('bm.archived') },
          ]}
        />
        <Segmented
          label={t('bm.layout')}
          value={layout}
          onChange={setLayout}
          options={[
            { value: 'list', label: <Rows3 className="mx-auto size-4" />, ariaLabel: t('bm.layoutList') },
            { value: 'cards', label: <LayoutGrid className="mx-auto size-4" />, ariaLabel: t('bm.layoutCards') },
          ]}
        />
        {onSort && <SortMenu sort={sort} onSort={onSort} pinned={false} className="ml-auto" />}
        <Button variant="ghost" size="sm" className={cn('text-muted-foreground', !onSort && 'ml-auto')} onClick={onCapture}>
          <MousePointerClick /> {t('bm.capture')}
        </Button>
      </div>
      {/* What the dot means, once there's something unread, until it's put away on this device. */}
      {unread > 0 && showLegend && (
        <p className="-mt-2 mb-3 flex items-center gap-2 px-1 text-xs text-muted-foreground">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />
          <span className="flex-1">{t('bm.unreadLegend')}</span>
          <button type="button" className="rounded px-1 text-link underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={hideLegend}>
            {t('bm.gotIt')}
          </button>
        </p>
      )}

      {site && (
        <div className="mb-3 flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t('bm.fromSite')}</span>
          <button
            type="button"
            onClick={() => setSite(undefined)}
            aria-label={t('bm.allSites')}
            className="flex items-center gap-1 rounded-full bg-primary py-1 pr-1.5 pl-2.5 text-xs font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {site} <X className="size-3.5" />
          </button>
        </div>
      )}

      {tags.length > 0 && (
        <ul className="mb-4 flex flex-wrap gap-1.5" aria-label={t('bm.labels')}>
          {tags.map((l) => (
            <li key={l}>
              <button
                type="button"
                aria-pressed={tag === l}
                onClick={() => setTag(tag === l ? undefined : l)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  tag === l ? 'bg-primary font-medium text-primary-foreground' : 'bg-foreground/[0.07] hover:bg-foreground/[0.12]',
                )}
              >
                #{l}
              </button>
            </li>
          ))}
        </ul>
      )}

      {!shown.length && query.trim() ? (
        <EmptyState icon={<SearchX />} title={t('bm.noMatches')} body={t('bm.searchHint')} className="mt-10">
          {onClearSearch && (
            <Button variant="outline" onClick={onClearSearch}>
              <X /> {t('nb.clearSearch')}
            </Button>
          )}
        </EmptyState>
      ) : !shown.length ? (
        <p className="mt-10 text-center text-sm text-muted-foreground">{tag || site ? t('bm.noMatches') : filter === 'unread' ? t('bm.noUnread') : t('bm.noArchived')}</p>
      ) : layout === 'cards' ? (
        // Columns of a fixed least width; each card's content can shrink (min-w-0), so a long title never widens the page.
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
          {shown.map((b) => (
            <BookmarkCard key={b.id} bookmark={b} categories={categories} scopeId={scopeId} onEdit={onEdit} onChange={onChange} onTrash={onTrash} onTag={setTag} onSite={setSite} tools={tools} selection={selection} onPick={onPick} order={order} />
          ))}
        </ul>
      ) : (
        // A column of rows, not a grid: a grid's column grows to the longest one-line title, and the page then scrolls sideways.
        <ul className="flex flex-col gap-1">
          {shown.map((b) => (
            <BookmarkRow key={b.id} bookmark={b} categories={categories} scopeId={scopeId} onEdit={onEdit} onChange={onChange} onTrash={onTrash} onTag={setTag} onSite={setSite} tools={tools} selection={selection} onPick={onPick} order={order} />
          ))}
        </ul>
      )}
      <PageCopyDialog bookmark={reading ? (bookmarks.find((b) => b.id === reading) ?? null) : null} onClose={() => setReading(null)} onUpdate={tools.saveCopy} />
    </div>
  )
}

/** Saving a copy of a page and fetching a preview image, for the rows' and cards' menus. */
function useBookmarkTools(bookmarks: Note[], onChange: Props['onChange'], onRead: (id: string) => void) {
  const { t } = useI18n()
  const attachments = useAttachments()
  const readOnly = useReadOnly()
  const move = useNoteMove()
  // The newest version of each bookmark when the work finishes, so a change made meanwhile isn't undone.
  const latest = useRef(bookmarks)
  latest.current = bookmarks
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const mark = (id: string, on: boolean) =>
    setBusy((s) => {
      const next = new Set(s)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  /** Put a new file on the bookmark; the one it replaces is deleted. */
  const attach = (id: string, key: 'copy' | 'image', file: string, extra: Record<string, unknown> = {}) => {
    const b = latest.current.find((x) => x.id === id)
    if (!b?.bookmark) return void deleteAttachments([file])
    const old = b.bookmark[key]
    onChange(id, { bookmark: { ...b.bookmark, [key]: file, ...extra } })
    if (typeof old === 'string' && old && old !== file) deleteAttachments([old])
  }

  const saveCopy = async (b: Note) => {
    if (!attachments || !b.bookmark) return
    mark(b.id, true)
    const toastId = toast.loading(t('bm.copySaving'))
    try {
      const res = await savePageCopy(attachments.dek, b.bookmark.url, attachments.space)
      if (res === 'not_a_page') return void toast.error(t('bm.copyNotPage'), { id: toastId })
      attach(b.id, 'copy', res.id, { copiedAt: res.savedAt })
      toast.success(t('bm.copySaved'), { id: toastId, action: { label: t('bm.readCopy'), onClick: () => onRead(b.id) } })
    } catch {
      toast.error(t('bm.copyFailed'), { id: toastId })
    } finally {
      mark(b.id, false)
    }
  }
  const getPreview = async (b: Note) => {
    if (!attachments || !b.bookmark) return
    mark(b.id, true)
    const toastId = toast.loading(t('bm.previewFetching'))
    try {
      const page = await unfurlLink(b.bookmark.url, { image: true })
      if (!page) return void toast.error(t('bm.previewFailed'), { id: toastId })
      if (!page.image) return void toast(t('bm.noPreview'), { id: toastId })
      const image = await storePreview(attachments.dek, page.image, attachments.space)
      if (!image) return void toast.error(t('bm.previewFailed'), { id: toastId })
      attach(b.id, 'image', image)
      toast.success(t('bm.previewSaved'), { id: toastId })
    } finally {
      mark(b.id, false)
    }
  }
  // Both store a file: not in the demo, not without attachment storage, not as a viewer.
  const canStore = !!attachments?.enabled && !readOnly && import.meta.env.VITE_DEMO !== '1'
  return { saveCopy, getPreview, read: onRead, busy, canStore, readOnly, move }
}
type Tools = ReturnType<typeof useBookmarkTools>

/** Everything you can do with a bookmark: the four everyday actions, then the page's copy, preview and archive. */
function bookmarkActions(b: Note, tools: Tools, t: ReturnType<typeof useI18n>['t'], handlers: Pick<Props, 'onEdit' | 'onChange' | 'onTrash'>) {
  const info = b.bookmark!
  const busy = tools.busy.has(b.id)
  const primary = tools.readOnly
    ? []
    : [
        {
          label: info.unread ? t('bm.markRead') : t('bm.markUnread'),
          icon: info.unread ? <CircleCheck /> : <Circle />,
          run: () => handlers.onChange(b.id, { bookmark: { ...info, unread: !info.unread || undefined } }),
        },
        { label: t('bm.edit'), icon: <Pencil />, run: () => handlers.onEdit(b.id) },
        { label: b.archived ? t('bm.unarchive') : t('bm.archive'), icon: b.archived ? <ArchiveRestore /> : <Archive />, run: () => handlers.onChange(b.id, { archived: !b.archived }) },
        { label: t('bm.delete'), icon: <Trash2 />, run: () => handlers.onTrash(b.id) },
      ]
  const hasCopy = typeof info.copy === 'string' && !!info.copy
  const extra = [
    ...(hasCopy ? [{ label: t('bm.readCopy'), icon: <BookOpenText />, run: () => tools.read(b.id) }] : []),
    ...(tools.canStore
      ? [
          { label: hasCopy ? t('bm.updateCopy') : t('bm.saveCopy'), icon: <FileDown />, run: () => void tools.saveCopy(b), disabled: busy },
          ...(!info.image ? [{ label: t('bm.getPreview'), icon: <ImageDown />, run: () => void tools.getPreview(b), disabled: busy }] : []),
        ]
      : []),
    { label: t('bm.wayback'), icon: <History />, run: () => window.open(waybackUrl(info.url), '_blank', 'noopener,noreferrer') },
  ]
  // Other notebooks it can go to: a copy there (its icon, preview and saved copy included), this one to the trash.
  const moves: Action[] = (tools.move?.targets ?? []).map((target) => ({
    label: target.name,
    icon: target.id === PROTECTED ? <Lock /> : target.id ? <SpaceIcon color={target.color} className="size-5 [&_svg]:size-3" /> : <StickyNote />,
    run: () => tools.move?.move(b, target.id),
  }))
  return { primary, extra, moves }
}

/** Putting bookmarks in your own order, as on the board: the list's drag state and what to do on a drop. */
export interface BookmarkOrder {
  dragId: string | null
  overId: string | null
  setDrag: (id: string | null) => void
  setOver: (id: string | null) => void
  /** Put `id` where `targetId` is now. */
  onReorder: (id: string, targetId: string) => void
  /** Keyboard: one place earlier (-1) or later (1). */
  onMove: (id: string, delta: -1 | 1) => void
}

/**
 * Drag a bookmark onto a folder in the sidebar, like a card, or onto another bookmark to put it in
 * that one's place; Alt+arrows move it a place with the keyboard. Off while reading only or selecting.
 */
const itemProps = (b: Note, disabled: boolean, order?: BookmarkOrder) => {
  if (disabled) return {}
  const ours = (e: React.DragEvent) => !!order?.dragId && order.dragId !== b.id && Array.from(e.dataTransfer.types).includes(NOTE_DRAG_TYPE)
  return {
    draggable: true,
    'aria-keyshortcuts': order ? 'Alt+ArrowUp Alt+ArrowDown' : undefined,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(NOTE_DRAG_TYPE, b.id)
      e.dataTransfer.effectAllowed = 'move'
      order?.setDrag(b.id)
    },
    onDragEnd: () => {
      order?.setDrag(null)
      order?.setOver(null)
    },
    onDragOver: (e: React.DragEvent) => {
      if (!ours(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (order!.overId !== b.id) order!.setOver(b.id)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (order?.overId === b.id && !e.currentTarget.contains(e.relatedTarget as Node | null)) order.setOver(null)
    },
    onDrop: (e: React.DragEvent) => {
      if (!ours(e)) return
      e.preventDefault()
      const moved = order!.dragId!
      order!.setDrag(null)
      order!.setOver(null)
      order!.onReorder(moved, b.id)
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (!order || !e.altKey) return
      const delta = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0
      if (!delta) return
      e.preventDefault()
      order.onMove(b.id, delta)
      // Keep focus on what was focused (the link), which moves with the bookmark.
      const focused = document.activeElement as HTMLElement | null
      requestAnimationFrame(() => focused?.focus())
    },
  }
}
/** How a bookmark looks while it's dragged, and while another is dragged over it. */
const dragLook = (b: Note, order?: BookmarkOrder) => cn(order?.dragId === b.id && 'opacity-40', order?.overId === b.id && 'ring-[3px] ring-ring')

/** The "…" menu: on a row, the extra actions (and on phones the everyday ones too); on a card, everything. */
function MoreMenu({
  label,
  primary,
  extra,
  moves = [],
  className,
  phoneOnlyPrimary,
}: {
  label: string
  primary: Action[]
  extra: Action[]
  moves?: Action[]
  className?: string
  phoneOnlyPrimary?: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className={cn('shrink-0', className)} aria-label={label}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <MenuItems primary={primary} extra={extra} moves={moves} phoneOnlyPrimary={phoneOnlyPrimary} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What a bookmark's menu holds: under ⋯, or where the bookmark was right-clicked. */
function MenuItems({ primary, extra, moves = [], phoneOnlyPrimary }: { primary: Action[]; extra: Action[]; moves?: Action[]; phoneOnlyPrimary?: boolean }) {
  const { t } = useI18n()
  return (
    <>
      {primary.map((a) => (
        <DropdownMenuItem key={a.label} onSelect={a.run} className={phoneOnlyPrimary ? 'desk:hidden' : undefined}>
          {a.icon} {a.label}
        </DropdownMenuItem>
      ))}
      {primary.length > 0 && <DropdownMenuSeparator className={phoneOnlyPrimary ? 'desk:hidden' : undefined} />}
      {extra.map((a) => (
        <DropdownMenuItem key={a.label} onSelect={a.run} disabled={a.disabled}>
          {a.icon} {a.label}
        </DropdownMenuItem>
      ))}
      {moves.length > 0 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{t('sp.moveTo')}</DropdownMenuLabel>
          {moves.map((a) => (
            <DropdownMenuItem key={`move-${a.label}`} onSelect={a.run}>
              {a.icon} <span className="truncate">{a.label}</span>
            </DropdownMenuItem>
          ))}
        </>
      )}
    </>
  )
}

/**
 * A bookmark under the mouse, as a note on the board (Notebook's cards): Ctrl/⌘+click picks it, starting
 * select mode, and Shift+click picks every bookmark from the one picked last to it. A plain click on its
 * link still opens it. A right-click opens its menu where it was clicked, with every action in it (the
 * row's hover buttons are far from the pointer). The browser's own menu stays on the link itself (Open
 * in new tab, Copy link address), on selected text, in select mode and with Shift.
 */
function useBookmarkMouse(b: Note, selecting: boolean, onPick: Props['onPick'], actions: { primary: Action[]; extra: Action[]; moves: Action[] }) {
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)
  const ref = useRef<HTMLLIElement>(null)
  // Once it has closed (the menu keeps the focus while it's open), focus goes back to the bookmark's link,
  // as it does to a menu's button.
  const menuWasOpen = useRef(false)
  useEffect(() => {
    if (!menuAt && menuWasOpen.current) ref.current?.querySelector<HTMLElement>('a[href]:not([tabindex="-1"])')?.focus({ preventScroll: true })
    menuWasOpen.current = !!menuAt
  }, [menuAt])
  const onClick = (e: MouseEvent<HTMLLIElement>) => {
    if (selecting || !onPick || e.button !== 0 || !(e.ctrlKey || e.metaKey || e.shiftKey)) return
    // Its buttons (⋯, a tag, the site) keep their own click; the link is picked, not opened in a new tab.
    if (!e.currentTarget.contains(e.target as Node) || (e.target as HTMLElement).closest('button, input, [role=menu]')) return
    e.preventDefault()
    const range = e.shiftKey && !e.ctrlKey && !e.metaKey
    // The browser took Shift+click as "select the text up to here".
    if (range) getSelection()?.removeAllRanges()
    onPick(b.id, range)
  }
  const onContextMenu = (e: MouseEvent<HTMLLIElement>) => {
    const target = e.target as HTMLElement
    if (!e.currentTarget.contains(target) || selecting || e.shiftKey || target.closest('a, input, textarea') || !(getSelection()?.isCollapsed ?? true)) return
    e.preventDefault()
    // From the keyboard there may be no pointer position: the bookmark's corner then.
    const r = e.currentTarget.getBoundingClientRect()
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
    setMenuAt(inside ? { x: e.clientX, y: e.clientY } : { x: r.left + 24, y: r.top + 24 })
  }
  const menu = menuAt && (
    <PointMenu at={menuAt} onClose={() => setMenuAt(null)}>
      <MenuItems primary={actions.primary} extra={actions.extra} moves={actions.moves} />
    </PointMenu>
  )
  return { ref, onClick, onContextMenu, menu }
}
interface Action {
  label: string
  icon: ReactNode
  run: () => void
  disabled?: boolean
}

/** The site and date under a title; the site narrows the list to that site. */
function SiteLine({ host, date, onSite }: { host: string; date: number; onSite: (site: string) => void }) {
  const { t } = useI18n()
  return (
    <p className="truncate text-xs text-muted-foreground">
      <button type="button" onClick={() => onSite(host)} title={t('bm.onlySite', { site: host })} className="outline-none hover:text-foreground hover:underline focus-visible:underline">
        {host}
      </button>{' '}
      · {shortDate(date)}
    </p>
  )
}

/** The category chip and tags of a bookmark. */
function Chips({ category, labels, onTag }: { category?: Note; labels: string[]; onTag: (tag: string) => void }) {
  if (!category && !labels.length) return null
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {category && (
        <span className="flex items-center gap-1 rounded-full bg-foreground/[0.07] py-0.5 pr-2 pl-0.5 text-xs font-medium">
          <CategoryIcon icon={category.icon} color={category.color} className="size-4 rounded-full [&_svg]:size-2.5" />
          {category.title}
        </span>
      )}
      {labels.map((l) => (
        <button key={l} type="button" onClick={() => onTag(l)} className="rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs hover:bg-foreground/[0.12]">
          #{l}
        </button>
      ))}
    </div>
  )
}

type ItemProps = {
  bookmark: Note
  categories: Categories
  scopeId?: string
  onTag: (tag: string) => void
  onSite: (site: string) => void
  tools: Tools
  selection?: Props['selection']
  onPick?: Props['onPick']
  order?: BookmarkOrder
} & Pick<Props, 'onEdit' | 'onChange' | 'onTrash'>

/** In select mode: a layer over the whole bookmark that picks it, with a check mark in its corner. */
function SelectLayer({ bookmark: b, selection }: { bookmark: Note; selection: NonNullable<Props['selection']> }) {
  const picked = selection.selected.has(b.id)
  return (
    <button
      type="button"
      aria-pressed={picked}
      aria-label={b.title || hostOf(b.bookmark!.url)}
      onClick={(e) => {
        // Shift+click: every bookmark from the one picked last to this one.
        if (e.shiftKey) getSelection()?.removeAllRanges()
        selection.onSelect(b.id, e.shiftKey)
      }}
      className={cn(
        'absolute inset-0 z-10 rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring',
        picked && 'ring-[3px] ring-primary',
      )}
    >
      <span
        className={cn(
          'absolute top-2 right-2 grid size-6 place-items-center rounded-full border-2 bg-surface text-primary-foreground',
          picked ? 'border-primary bg-primary' : 'border-foreground/30',
        )}
      >
        {picked && <Check className="size-3.5" strokeWidth={3} />}
      </span>
    </button>
  )
}

/** A bookmark as a card: its preview image (or the site's icon), title, site, description and chips. */
function BookmarkCard({ bookmark: b, categories, scopeId, onEdit, onChange, onTrash, onTag, onSite, tools, selection, onPick, order }: ItemProps) {
  const { t } = useI18n()
  const info = b.bookmark!
  const host = hostOf(info.url)
  const category = b.category && b.category !== scopeId ? categories.byId.get(b.category) : undefined
  const { primary, extra, moves } = bookmarkActions(b, tools, t, { onEdit, onChange, onTrash })
  const mouse = useBookmarkMouse(b, !!selection, onPick, { primary, extra, moves })
  return (
    <li
      ref={mouse.ref}
      className={cn('group relative flex min-w-0 flex-col overflow-hidden rounded-surface border bg-surface shadow-card transition-shadow hover:shadow-raised focus-within:shadow-raised', dragLook(b, order))}
      {...itemProps(b, tools.readOnly || !!selection, order)}
      onClick={mouse.onClick}
      onContextMenu={mouse.onContextMenu}
    >
      {mouse.menu}
      {selection && <SelectLayer bookmark={b} selection={selection} />}
      <a href={info.url} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden className="block aspect-[1.91/1] bg-foreground/[0.05]">
        <Preview id={info.image} favicon={info.favicon} />
      </a>
      <div className="flex min-w-0 flex-1 flex-col p-3">
        <div className="flex items-start gap-2">
          {info.unread && <span role="img" aria-label={t('bm.unreadDot')} title={t('bm.unreadDot')} className="mt-2 size-2 shrink-0 rounded-full bg-primary" />}
          <a
            href={info.url}
            target="_blank"
            rel="noopener noreferrer"
            className="line-clamp-2 min-w-0 flex-1 font-medium [overflow-wrap:anywhere] outline-none hover:underline focus-visible:underline"
            title={info.url}
          >
            {b.title || host}
          </a>
          {!selection && <MoreMenu label={t('bm.more', { title: b.title || host })} primary={primary} extra={extra} moves={moves} className="-mt-1 -mr-1.5" />}
        </div>
        <SiteLine host={host} date={b.createdAt} onSite={onSite} />
        {info.description && <p className="mt-1 line-clamp-3 text-sm text-foreground/75 [overflow-wrap:anywhere]">{info.description}</p>}
        <Chips category={category} labels={b.labels} onTag={onTag} />
        {typeof info.copy === 'string' && info.copy && (
          <button type="button" onClick={() => tools.read(b.id)} className="mt-2 flex items-center gap-1 self-start text-xs text-muted-foreground hover:text-foreground">
            <BookOpenText className="size-3.5" /> {t('bm.readCopy')}
          </button>
        )}
      </div>
    </li>
  )
}

/** A bookmark's preview image, decrypted here; its site icon, large, when it has none. */
function Preview({ id, favicon }: { id?: unknown; favicon?: string }) {
  const src = useBlobUrl(typeof id === 'string' ? id : undefined)
  if (src) return <img src={src} alt="" draggable={false} className="size-full object-cover" />
  return (
    <span className="grid size-full place-items-center">
      <Favicon id={favicon} className="mt-0 size-12 rounded-xl bg-surface shadow-sm [&_img]:size-7" />
    </span>
  )
}

function BookmarkRow({ bookmark: b, categories, scopeId, onEdit, onChange, onTrash, onTag, onSite, tools, selection, onPick, order }: ItemProps) {
  const { t } = useI18n()
  const info = b.bookmark!
  const host = hostOf(info.url)
  const category = b.category && b.category !== scopeId ? categories.byId.get(b.category) : undefined
  const action = (label: string, icon: ReactNode, run: () => void) => (
    <Tooltip label={label}>
      <Button variant="ghost" size="icon-sm" aria-label={label} onClick={run}>
        {icon}
      </Button>
    </Tooltip>
  )
  const { primary, extra, moves } = bookmarkActions(b, tools, t, { onEdit, onChange, onTrash })
  const mouse = useBookmarkMouse(b, !!selection, onPick, { primary, extra, moves })
  return (
    <li
      ref={mouse.ref}
      className={cn(
        'group relative flex gap-3 rounded-xl px-3 py-2.5 phone:-mx-2 phone:px-2 transition-colors hover:bg-foreground/[0.04] focus-within:bg-foreground/[0.04]',
        selection && 'pr-12',
        dragLook(b, order),
      )}
      {...itemProps(b, tools.readOnly || !!selection, order)}
      onClick={mouse.onClick}
      onContextMenu={mouse.onContextMenu}
    >
      {mouse.menu}
      {selection && <SelectLayer bookmark={b} selection={selection} />}
      <Favicon id={info.favicon} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          {info.unread && <span role="img" aria-label={t('bm.unreadDot')} title={t('bm.unreadDot')} className="mt-2 size-2 shrink-0 rounded-full bg-primary" />}
          {/* Phones: up to two lines, so a long title says enough; wider screens keep one. */}
          <a
            href={info.url}
            target="_blank"
            rel="noopener noreferrer"
            className="line-clamp-2 min-w-0 font-medium [overflow-wrap:anywhere] outline-none hover:underline focus-visible:underline desk:line-clamp-1"
            title={info.url}
          >
            {b.title || host}
          </a>
          {typeof info.copy === 'string' && info.copy && (
            <Tooltip label={t('bm.readCopy')}>
              <button type="button" onClick={() => tools.read(b.id)} aria-label={t('bm.readCopy')} className="mt-1 shrink-0 text-muted-foreground hover:text-foreground">
                <BookOpenText className="size-4" />
              </button>
            </Tooltip>
          )}
        </div>
        <SiteLine host={host} date={b.createdAt} onSite={onSite} />
        {info.description && <p className="mt-1 line-clamp-2 text-sm text-foreground/75 [overflow-wrap:anywhere]">{info.description}</p>}
        <Chips category={category} labels={b.labels} onTag={onTag} />
      </div>
      {/* Wide screens: the four everyday actions, shown on hover, and a menu for the rest. Phones: all in the menu, so the text keeps the room. */}
      {!selection && (
        <>
          <div className="flex shrink-0 items-start gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 phone:hidden [@media(pointer:coarse)]:opacity-100">
            {primary.map((a) => (
              <Fragment key={a.label}>{action(a.label, a.icon, a.run)}</Fragment>
            ))}
          </div>
          <MoreMenu label={t('bm.more', { title: b.title || host })} primary={primary} extra={extra} moves={moves} phoneOnlyPrimary className="-mr-1" />
        </>
      )}
    </li>
  )
}

/** An encrypted image of a bookmark (its icon or preview), decrypted for display; null until then, or when it can't be. */
function useBlobUrl(id: string | undefined) {
  const dek = useAttachments()?.dek
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    setSrc(null)
    if (!id || !dek) return
    let live = true
    gridObjectUrl(dek, `/api/blobs/${id}`).then(
      (u) => live && setSrc(u),
      () => {},
    )
    return () => {
      live = false
    }
  }, [id, dek])
  return src
}

/** A bookmark's encrypted icon, decrypted here; a globe when there is none or it can't be shown. */
export function Favicon({ id, className }: { id?: string; className?: string }) {
  const src = useBlobUrl(id)
  return (
    <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-foreground/[0.06]', className)}>
      {src ? <img src={src} alt="" className="size-5" draggable={false} /> : <Globe className="size-4 text-muted-foreground" />}
    </span>
  )
}
