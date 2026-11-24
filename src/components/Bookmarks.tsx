import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, BookmarkPlus, Circle, CircleCheck, Ellipsis, Globe, MousePointerClick, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Segmented } from '@/components/ui/segmented'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { gridObjectUrl, useAttachments } from '@/lib/attachments'
import { filterBookmarks, hostOf, type BookmarkFilter } from '@/lib/bookmarks'
import type { Categories } from '@/lib/categories'
import type { Note, NotePatch } from '@/lib/notes'
import { shortDate } from '@/lib/time'
import { cn } from '@/lib/utils'
import { CategoryIcon } from './CategoryIcon'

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
}

/** The bookmark list: newest first, with read-later, archive, tags and search. */
export function Bookmarks({ bookmarks, categories, scopeId, query, onAdd, onEdit, onChange, onTrash, onCapture }: Props) {
  const { t } = useI18n()
  const [filter, setFilter] = useState<BookmarkFilter>('all')
  const [tag, setTag] = useState<string | undefined>()
  const tags = useMemo(() => [...new Set(bookmarks.filter((b) => !b.archived || filter === 'archived').flatMap((b) => b.labels))].sort((a, b) => a.localeCompare(b)), [bookmarks, filter])
  const shown = useMemo(() => filterBookmarks(bookmarks, { filter, tag, query }), [bookmarks, filter, tag, query])
  const unread = useMemo(() => bookmarks.filter((b) => !b.archived && b.bookmark?.unread).length, [bookmarks])
  const archived = useMemo(() => bookmarks.filter((b) => b.archived).length, [bookmarks])
  // A tag that no bookmark here has any more stops filtering.
  useEffect(() => {
    if (tag && !tags.includes(tag)) setTag(undefined)
  }, [tag, tags])

  if (!bookmarks.length) {
    return (
      <div className="mx-auto mt-16 grid max-w-md justify-items-center gap-3 text-center">
        <BookmarkPlus className="size-10 text-muted-foreground" strokeWidth={1.5} />
        <h2 className="text-lg font-semibold">{t('bm.emptyTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('bm.emptyBody')}</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Button onClick={onAdd}>
            <BookmarkPlus /> {t('bm.add')}
          </Button>
          <Button variant="outline" onClick={onCapture}>
            <MousePointerClick /> {t('bm.capture')}
          </Button>
        </div>
      </div>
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
        <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" onClick={onCapture}>
          <MousePointerClick /> {t('bm.capture')}
        </Button>
      </div>

      {tags.length > 0 && (
        <ul className="mb-4 flex flex-wrap gap-1.5" aria-label={t('bm.tags')}>
          {tags.map((l) => (
            <li key={l}>
              <button
                type="button"
                aria-pressed={tag === l}
                onClick={() => setTag(tag === l ? undefined : l)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  tag === l ? 'bg-primary font-medium text-primary-foreground' : 'bg-foreground/[0.07] hover:bg-foreground/[0.12]',
                )}
              >
                #{l}
              </button>
            </li>
          ))}
        </ul>
      )}

      {!shown.length ? (
        <p className="mt-10 text-center text-sm text-muted-foreground">{query || tag ? t('bm.noMatches') : filter === 'unread' ? t('bm.noUnread') : t('bm.noArchived')}</p>
      ) : (
        // A column of rows, not a grid: a grid's column grows to the longest one-line title, and the page then scrolls sideways.
        <ul className="flex flex-col gap-1">
          {shown.map((b) => (
            <BookmarkRow key={b.id} bookmark={b} categories={categories} scopeId={scopeId} onEdit={onEdit} onChange={onChange} onTrash={onTrash} onTag={setTag} />
          ))}
        </ul>
      )}
    </div>
  )
}

function BookmarkRow({
  bookmark: b,
  categories,
  scopeId,
  onEdit,
  onChange,
  onTrash,
  onTag,
}: { bookmark: Note; categories: Categories; scopeId?: string; onTag: (tag: string) => void } & Pick<Props, 'onEdit' | 'onChange' | 'onTrash'>) {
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
  const actions = [
    {
      label: info.unread ? t('bm.markRead') : t('bm.markUnread'),
      icon: info.unread ? <CircleCheck /> : <Circle />,
      run: () => onChange(b.id, { bookmark: { ...info, unread: !info.unread || undefined } }),
    },
    { label: t('bm.edit'), icon: <Pencil />, run: () => onEdit(b.id) },
    { label: b.archived ? t('bm.unarchive') : t('bm.archive'), icon: b.archived ? <ArchiveRestore /> : <Archive />, run: () => onChange(b.id, { archived: !b.archived }) },
    { label: t('bm.delete'), icon: <Trash2 />, run: () => onTrash(b.id) },
  ]
  return (
    <li className="group flex gap-3 rounded-xl px-3 py-2.5 max-sm:-mx-2 max-sm:px-2 transition-colors hover:bg-foreground/[0.04] focus-within:bg-foreground/[0.04]">
      <Favicon id={info.favicon} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          {info.unread && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" title={t('bm.unread')} />}
          {/* Phones: up to two lines, so a long title says enough; wider screens keep one. */}
          <a
            href={info.url}
            target="_blank"
            rel="noopener noreferrer"
            className="line-clamp-2 min-w-0 font-medium [overflow-wrap:anywhere] outline-none hover:underline focus-visible:underline sm:line-clamp-1"
            title={info.url}
          >
            {b.title || host}
          </a>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {host} · {shortDate(b.createdAt)}
        </p>
        {info.description && <p className="mt-1 line-clamp-2 text-sm text-foreground/75 [overflow-wrap:anywhere]">{info.description}</p>}
        {(category || b.labels.length > 0) && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {category && (
              <span className="flex items-center gap-1 rounded-full bg-foreground/[0.07] py-0.5 pr-2 pl-0.5 text-xs font-medium">
                <CategoryIcon icon={category.icon} color={category.color} className="size-4 rounded-full [&_svg]:size-2.5" />
                {category.title}
              </span>
            )}
            {b.labels.map((l) => (
              <button key={l} type="button" onClick={() => onTag(l)} className="rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs hover:bg-foreground/[0.12]">
                #{l}
              </button>
            ))}
          </div>
        )}
      </div>
      {/* Wide screens: the four actions, shown on hover. Phones: one menu, so the text keeps the room. */}
      <div className="flex shrink-0 items-start gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-sm:hidden [@media(pointer:coarse)]:opacity-100">
        {actions.map((a) => (
          <Fragment key={a.label}>{action(a.label, a.icon, a.run)}</Fragment>
        ))}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="-mr-1 shrink-0 sm:hidden" aria-label={t('bm.more', { title: b.title || host })}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {actions.map((a) => (
            <DropdownMenuItem key={a.label} onSelect={a.run}>
              {a.icon} {a.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}

/** A bookmark's encrypted icon, decrypted here; a globe when there is none or it can't be shown. */
export function Favicon({ id, className }: { id?: string; className?: string }) {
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
  return (
    <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-foreground/[0.06]', className)}>
      {src ? <img src={src} alt="" className="size-5" draggable={false} /> : <Globe className="size-4 text-muted-foreground" />}
    </span>
  )
}
