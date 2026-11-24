import type { ReactNode } from 'react'
import { Eye, Lock, LockOpen, Plus, StickyNote, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { PROTECTED } from '@/lib/protected'
import { spaceName } from '@/lib/spaces'
import type { SpaceView } from '@/lib/sync/spaces'
import { SpaceIcon, SpaceMenu } from './SpaceDialogs'
import { SideRow, type RowMark } from './Sidebar'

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
  <span className={`grid size-6 place-items-center rounded-full [&_svg]:size-3.5 ${className}`}>{icon}</span>
)

/** Your notes, Protected and your shared notebooks, in the sidebar. */
export function NotebookSidebar({ spaces, active, onPick, protectedState, onNew, onDetails, onRename, onExit }: NotebookNavProps) {
  const { t } = useI18n()
  // The notebook narrows the place you're in (Notes, Archive…): marked lighter than that place.
  const mark = (id: string | null): RowMark => (active === id ? 'chosen' : undefined)
  return (
    <nav aria-label={t('sp.notebooks')} className="mb-5 grid gap-1">
      <div className="mb-1 flex h-7 items-center gap-1 pl-2">
        <h2 className="flex-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('sp.notebooks')}</h2>
        {onNew && (
          <Tooltip label={t('sp.new')}>
            <Button variant="ghost" size="icon-sm" aria-label={t('sp.new')} onClick={onNew}>
              <Plus />
            </Button>
          </Tooltip>
        )}
      </div>
      <ul className="grid gap-0.5">
        <SideRow mark={mark(null)} icon={tile(<StickyNote />)} label={t('sp.myNotes')} onClick={() => onPick(null)} />
        {protectedState && (
          <SideRow
            mark={mark(PROTECTED)}
            icon={tile(protectedState.open ? <LockOpen /> : <Lock />, 'bg-foreground/[0.08]')}
            label={t('pr.title')}
            onClick={() => onPick(PROTECTED)}
          />
        )}
        {spaces.map((v) => (
          <SideRow
            key={v.id}
            mark={mark(v.id)}
            icon={v.meta ? <SpaceIcon color={v.meta.color} /> : <Lock />}
            label={spaceName(v)}
            muted={!v.meta}
            onClick={() => (v.meta ? onPick(v.id) : onDetails(v.id))}
            menu={
              <SpaceMenu
                space={v}
                onRename={v.meta && v.info.role !== 'viewer' ? () => onRename(v.id) : undefined}
                onPeople={() => onDetails(v.id)}
                onExit={() => onExit(v.id)}
              />
            }
            extra={
              v.info.role === 'viewer' ? (
                <span className="ml-auto text-muted-foreground" title={t('sp.viewOnly')}>
                  <Eye className="size-3.5" aria-label={t('sp.viewOnly')} />
                </span>
              ) : null
            }
          />
        ))}
      </ul>
      {spaces.length === 0 && onNew && (
        <button
          type="button"
          onClick={onNew}
          className="mt-1 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Users className="size-4 shrink-0" />
          {t('sp.emptyHint')}
        </button>
      )}
    </nav>
  )
}
