import type { ReactNode } from 'react'
import { ChevronDown, Eye, Lock, Plus, StickyNote, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { spaceName } from '@/lib/spaces'
import type { SpaceView } from '@/lib/sync/spaces'
import { cn } from '@/lib/utils'
import { SpaceIcon } from './SpaceDialogs'

export interface NotebookNavProps {
  spaces: SpaceView[]
  /** The shared notebook the board shows; null for your own notes. */
  active: string | null
  onPick: (id: string | null) => void
  onNew: () => void
  /** A notebook whose key didn't open here: show who's in it (and let you leave). */
  onDetails: (id: string) => void
}

const ownIcon = (
  <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 [&_svg]:size-3.5">
    <StickyNote />
  </span>
)

/** Your notes and your shared notebooks, at the top of the sidebar. */
export function NotebookSidebar({ spaces, active, onPick, onNew, onDetails }: NotebookNavProps) {
  const { t } = useI18n()
  const row = (id: string | null, icon: ReactNode, label: string, extra?: ReactNode, locked = false) => {
    const current = active === id
    return (
      <li key={id ?? 'own'}>
        <button
          type="button"
          onClick={() => (locked && id ? onDetails(id) : onPick(id))}
          aria-current={current ? 'page' : undefined}
          className={cn(
            'flex h-9 w-full min-w-0 items-center gap-2.5 rounded-lg pr-2 pl-2 text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
            current ? 'bg-primary/15 font-medium text-foreground' : 'text-foreground/80 hover:bg-accent hover:text-foreground',
            locked && 'text-muted-foreground',
          )}
        >
          {icon}
          <span className="truncate">{label}</span>
          {extra}
        </button>
      </li>
    )
  }
  return (
    <nav aria-label={t('sp.notebooks')} className="mb-5 grid gap-1">
      <div className="mb-1 flex items-center gap-1 pl-2">
        <h2 className="flex-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('sp.notebooks')}</h2>
        <Tooltip label={t('sp.new')}>
          <Button variant="ghost" size="icon-sm" aria-label={t('sp.new')} onClick={onNew}>
            <Plus />
          </Button>
        </Tooltip>
      </div>
      <ul className="grid gap-0.5">
        {row(null, ownIcon, t('sp.myNotes'))}
        {spaces.map((v) =>
          row(
            v.id,
            v.meta ? <SpaceIcon color={v.meta.color} /> : <span aria-hidden className="grid size-6 shrink-0 place-items-center [&_svg]:size-3.5"><Lock /></span>,
            spaceName(v),
            v.info.role === 'viewer' ? (
              <span className="ml-auto text-muted-foreground" title={t('sp.viewOnly')}>
                <Eye className="size-3.5" aria-label={t('sp.viewOnly')} />
              </span>
            ) : null,
            !v.meta,
          ),
        )}
      </ul>
      {spaces.length === 0 && (
        <button
          type="button"
          onClick={onNew}
          className="mt-1 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Users className="size-4 shrink-0" />
          {t('sp.emptyHint')}
        </button>
      )}
    </nav>
  )
}

/** The same choice in the filter row (phones, or the sidebar hidden), once you have a shared notebook. */
export function NotebookPicker({ spaces, active, onPick, onNew, onDetails, wide }: NotebookNavProps & { wide?: boolean }) {
  const { t } = useI18n()
  const current = spaces.find((v) => v.id === active)
  const label = current ? spaceName(current) : t('sp.myNotes')
  return (
    <li className={cn(wide && 'lg:hidden')}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`${t('sp.notebooks')}: ${label}`}
            className={cn(
              'relative flex h-9 max-w-[12rem] items-center gap-2 rounded-full border px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [@media(pointer:coarse)]:h-10',
              current ? 'border-primary/50 bg-primary/10 font-medium' : 'text-foreground/75 hover:bg-accent hover:text-foreground',
            )}
          >
            {current ? <SpaceIcon color={current.meta?.color} className="size-5 [&_svg]:size-3" /> : <StickyNote className="size-4 shrink-0" />}
            {/* Phones: the icon only, so the filter row keeps room (a shared notebook's banner names it). */}
            <span className="truncate max-sm:hidden">{label}</span>
            <ChevronDown className="size-3.5 shrink-0 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>{t('sp.notebooks')}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => onPick(null)} aria-current={active === null ? 'true' : undefined} className={cn(active === null && 'bg-accent font-medium')}>
            <StickyNote /> {t('sp.myNotes')}
          </DropdownMenuItem>
          {spaces.map((v) => (
            <DropdownMenuItem
              key={v.id}
              onSelect={() => (v.meta ? onPick(v.id) : onDetails(v.id))}
              aria-current={active === v.id ? 'true' : undefined}
              className={cn(active === v.id && 'bg-accent font-medium')}
            >
              {v.meta ? <SpaceIcon color={v.meta.color} className="size-5 [&_svg]:size-3" /> : <Lock />}
              <span className="truncate">{spaceName(v)}</span>
              {v.info.role === 'viewer' && <Eye className="ml-auto text-muted-foreground" aria-label={t('sp.viewOnly')} />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onNew}>
            <Plus /> {t('sp.new')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}
