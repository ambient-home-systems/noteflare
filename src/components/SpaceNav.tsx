import type { ReactNode } from 'react'
import { Check, ChevronDown, Eye, Lock, LockOpen, Pencil, Plus, StickyNote, Users } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useI18n } from '@/i18n'
import { PROTECTED } from '@/lib/protected'
import { spaceName } from '@/lib/spaces'
import type { SpaceView } from '@/lib/sync/spaces'
import { cn } from '@/lib/utils'
import { SpaceIcon } from './SpaceDialogs'

export interface NotebookNavProps {
  spaces: SpaceView[]
  /** The notebook the board shows: null for your own notes, PROTECTED, or a shared notebook's id. */
  active: string | null
  onPick: (id: string | null) => void
  /** Protected is here (not in the demo), and whether it's open right now. */
  protectedState: { open: boolean } | null
  /** New shared notebook; null while shared notebooks aren't available (your key isn't ready). */
  onNew: (() => void) | null
  /** Who's in a notebook (and, for one whose key didn't open here, the way to leave it). */
  onDetails: (id: string) => void
  /** Rename a shared notebook and change its color. */
  onRename: (id: string) => void
  /** Leave a shared notebook, or delete it if it's yours. */
  onExit: (id: string) => void
}

const tile = (icon: ReactNode, className = 'bg-primary/15') => (
  <span className={cn('grid size-6 shrink-0 place-items-center rounded-full [&_svg]:size-3.5', className)}>{icon}</span>
)

/**
 * The notebook you're in, at the top of the sidebar: a button with its icon and name that opens the
 * list of notebooks (My notes, Protected, the shared ones with their People and Rename) and
 * "New shared notebook". Everything below it in the sidebar is about this notebook.
 */
export function NotebookSwitcher({ spaces, active, onPick, protectedState, onNew, onDetails, onRename }: NotebookNavProps) {
  const { t } = useI18n()
  const current = active && active !== PROTECTED ? spaces.find((v) => v.id === active) : undefined
  const currentIcon = current ? (
    current.meta ? <SpaceIcon color={current.meta.color} /> : <Lock />
  ) : active === PROTECTED ? (
    tile(protectedState?.open ? <LockOpen /> : <Lock />, 'bg-foreground/[0.08]')
  ) : (
    tile(<StickyNote />)
  )
  const currentName = current ? spaceName(current) : active === PROTECTED ? t('pr.title') : t('sp.myNotes')
  const check = (on: boolean) => <Check aria-hidden className={cn('ml-auto', !on && 'invisible')} />
  return (
    <nav aria-label={t('sp.notebooks')} className="mb-3">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('sp.switchLabel', { name: currentName })}
            className="flex h-10 w-full min-w-0 items-center gap-2.5 rounded-lg border border-input bg-surface px-2 text-sm font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11"
          >
            <span aria-hidden className="grid size-6 shrink-0 place-items-center [&_svg]:size-4">
              {currentIcon}
            </span>
            <span className="min-w-0 flex-1 truncate text-left">{currentName}</span>
            <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-60">
          <DropdownMenuLabel className="text-xs text-muted-foreground">{t('sp.notebooks')}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => onPick(null)}>
            {tile(<StickyNote />)} <span className="truncate">{t('sp.myNotes')}</span>
            {check(active === null)}
          </DropdownMenuItem>
          {protectedState && (
            <DropdownMenuItem onSelect={() => onPick(PROTECTED)}>
              {tile(protectedState.open ? <LockOpen /> : <Lock />, 'bg-foreground/[0.08]')} <span className="truncate">{t('pr.title')}</span>
              {check(active === PROTECTED)}
            </DropdownMenuItem>
          )}
          {spaces.map((v) => (
            <div key={v.id} role="group" aria-label={spaceName(v)}>
              <DropdownMenuItem onSelect={() => (v.meta ? onPick(v.id) : onDetails(v.id))} className={cn(!v.meta && 'text-muted-foreground')}>
                {v.meta ? <SpaceIcon color={v.meta.color} /> : <Lock />}
                <span className="truncate">{spaceName(v)}</span>
                {v.info.role === 'viewer' && <Eye className="size-3.5 text-muted-foreground" aria-label={t('sp.viewOnly')} />}
                {check(active === v.id)}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onDetails(v.id)} aria-label={t('sp.peopleIn', { name: spaceName(v) })} className="pl-10 text-xs text-muted-foreground">
                <Users /> {t('sp.peopleButton')}
              </DropdownMenuItem>
              {v.meta && v.info.role !== 'viewer' && (
                <DropdownMenuItem onSelect={() => onRename(v.id)} aria-label={t('sp.renameNamed', { name: spaceName(v) })} className="pl-10 text-xs text-muted-foreground">
                  <Pencil /> {t('sp.rename')}
                </DropdownMenuItem>
              )}
            </div>
          ))}
          {onNew && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onNew}>
                <Plus /> {t('sp.new')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  )
}
