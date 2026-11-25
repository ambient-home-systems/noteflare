import { Fragment, useState, type DragEvent, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Ellipsis, FolderPlus, Inbox, Layers, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { categoryPlace, type Categories, type Scope } from '@/lib/categories'
import type { Note } from '@/lib/notes'
import { cn } from '@/lib/utils'
import { CategoryIcon } from './CategoryIcon'
import { NOTE_DRAG_TYPE } from './NoteCard'
import { rowMarkAria, rowMarkClass } from './Sidebar'

export interface CategoryNavProps {
  categories: Categories
  /** What the view lists in each category (a parent counts its subcategories'), and in none. */
  counts: { byId: Map<string, number>; none: number; all: number }
  /** Names the "everything" row when the view isn't notes ("All bookmarks"). */
  allLabel?: string
  scope: Scope
  /** Whether the category narrows the place you're in; where it doesn't (Archive, Trash, Images) no row is marked. */
  scopeApplies?: boolean
  onScope: (scope: Scope) => void
  onNew: (parentId?: string) => void
  onEdit: (id: string) => void
  onDelete: (id: string) => void
  /** A shared notebook you can only read: categories can be picked, not changed. */
  readOnly?: boolean
  /** A card dropped on a category (or on Uncategorized) moves there. */
  onDropNote?: (noteId: string, target: Scope) => void
  /** Put a category in another's place (dragged onto it), or one place up or down. */
  onReorder?: (id: string, targetId: string) => void
  onMove?: (id: string, delta: -1 | 1) => void
}

/** Marks a drag as a category being put in order, so it's never taken for a card or for files. */
const CATEGORY_DRAG_TYPE = 'application/x-noteflare-category'

const sameScope = (a: Scope, b: Scope) => a.kind === b.kind && (a.kind !== 'category' || a.id === (b as { id: string }).id)

/** The categories of the notebook that's open, in the sidebar (and the drawer on phones). */
export function CategorySidebar({ categories, counts, allLabel, scope, scopeApplies = true, onScope, onNew, onEdit, onDelete, readOnly, onDropNote, onReorder, onMove }: CategoryNavProps) {
  const { t } = useI18n()
  /** The row a card (or a category) is being dragged over. */
  const [dropOn, setDropOn] = useState<string | null>(null)
  /** The category being dragged, to tell which rows it can go to (its own level only). */
  const [dragging, setDragging] = useState<string | null>(null)
  const keyOf = (s: Scope) => (s.kind === 'category' ? s.id : s.kind)
  const has = (e: DragEvent, type: string) => Array.from(e.dataTransfer.types).includes(type)
  const sameLevel = (a: string, b: string) => a !== b && categories.parentOf(a)?.id === categories.parentOf(b)?.id
  /**
   * A card can be dropped on a category or on Uncategorized ("All" isn't a place to move to); a
   * category on another at its own level, to take its place.
   */
  const dropProps = (target: Scope) => {
    if (readOnly || target.kind === 'all') return {}
    const accepts = (e: DragEvent) =>
      (onDropNote && has(e, NOTE_DRAG_TYPE)) || (onReorder && target.kind === 'category' && has(e, CATEGORY_DRAG_TYPE) && !!dragging && sameLevel(dragging, target.id))
    return {
      onDragOver: (e: DragEvent) => {
        if (!accepts(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setDropOn(keyOf(target))
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn((k) => (k === keyOf(target) ? null : k))
      },
      onDrop: (e: DragEvent) => {
        if (!accepts(e)) return
        e.preventDefault()
        setDropOn(null)
        const category = e.dataTransfer.getData(CATEGORY_DRAG_TYPE)
        if (category && target.kind === 'category') return onReorder?.(category, target.id)
        const id = e.dataTransfer.getData(NOTE_DRAG_TYPE)
        if (id) onDropNote?.(id, target)
      },
    }
  }
  /** A category row can be dragged into another place among its siblings. */
  const dragProps = (target: Scope) =>
    onReorder && !readOnly && target.kind === 'category'
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            e.dataTransfer.setData(CATEGORY_DRAG_TYPE, target.id)
            e.dataTransfer.effectAllowed = 'move'
            setDragging(target.id)
          },
          onDragEnd: () => {
            setDragging(null)
            setDropOn(null)
          },
        }
      : {}
  const row = (target: Scope, content: ReactNode, count: number, menu?: Note, indent = false) => {
    // The category is a filter on the place you're in: marked lighter than that place, never as the page.
    // "All" is no filter at all, so it's never marked: the place in the sidebar is the one thing marked.
    const mark = scopeApplies && target.kind !== 'all' && sameScope(scope, target) ? ('chosen' as const) : undefined
    return (
      <li className={cn('group/row relative flex items-center', dragging === keyOf(target) && 'opacity-50')} {...dropProps(target)} {...dragProps(target)}>
        <button
          type="button"
          onClick={() => onScope(target)}
          aria-current={rowMarkAria(mark)}
          className={cn(
            'relative flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg pr-9 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11',
            indent ? 'pl-8' : 'pl-2',
            rowMarkClass(mark),
            dropOn === keyOf(target) && 'bg-primary/20 ring-2 ring-primary',
          )}
        >
          {content}
          {count > 0 && <span className="ml-auto text-xs tabular-nums text-muted-foreground group-hover/row:invisible group-focus-within/row:invisible">{count}</span>}
        </button>
        {menu && !readOnly && (
          <div className="absolute right-1 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(pointer:coarse)]:opacity-100">
            <CategoryActions category={menu} topLevel={!indent} onNew={onNew} onEdit={onEdit} onDelete={onDelete} onMove={onMove} place={categoryPlace(categories, menu.id)} />
          </div>
        )}
      </li>
    )
  }

  return (
    <nav aria-label={t('cat.title')} className="grid gap-1">
      <div className="mb-1 flex h-7 items-center gap-1 pl-2">
        <h2 className="flex-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('cat.title')}</h2>
        {!readOnly && (
          <Tooltip label={t('cat.new')}>
            <Button variant="ghost" size="icon-sm" aria-label={t('cat.new')} onClick={() => onNew()}>
              <Plus />
            </Button>
          </Tooltip>
        )}
      </div>
      <ul className="grid gap-0.5">
        {/* "All" only means something once there's a folder to leave; its count is the place's, already in the sidebar. */}
        {categories.tree.length > 0 &&
          row(
            { kind: 'all' },
            <>
              <span className="grid size-6 place-items-center [&_svg]:size-4"><Layers /></span>
              <span className="truncate">{allLabel ?? t('cat.all')}</span>
            </>,
            0,
          )}
        {categories.tree.map((node) => (
          <Fragment key={node.category.id}>
            {row(
              { kind: 'category', id: node.category.id },
              <>
                <CategoryIcon icon={node.category.icon} color={node.category.color} />
                <span className="truncate">{node.category.title}</span>
              </>,
              counts.byId.get(node.category.id) ?? 0,
              node.category,
            )}
            {node.children.map((c) => (
              <Fragment key={c.id}>
                {row(
                  { kind: 'category', id: c.id },
                  <>
                    <CategoryIcon icon={c.icon} color={c.color} />
                    <span className="truncate">{c.title}</span>
                  </>,
                  counts.byId.get(c.id) ?? 0,
                  c,
                  true,
                )}
              </Fragment>
            ))}
          </Fragment>
        ))}
        {(categories.tree.length > 0 || counts.none !== counts.all) &&
          row(
            { kind: 'none' },
            <>
              <span className="grid size-6 place-items-center text-muted-foreground [&_svg]:size-4"><Inbox /></span>
              <span className="truncate">{t('cat.none')}</span>
            </>,
            counts.none,
          )}
      </ul>
      {categories.tree.length === 0 && !readOnly && (
        <button
          type="button"
          onClick={() => onNew()}
          className="mt-1 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <FolderPlus className="size-4 shrink-0" />
          {t('cat.new')}
        </button>
      )}
    </nav>
  )
}

/** The "…" menu of one category: edit, add a subcategory (top level only), move up or down, delete. */
function CategoryActions({
  category,
  topLevel,
  onNew,
  onEdit,
  onDelete,
  onMove,
  place,
}: { category: Note; topLevel: boolean; place: { first: boolean; last: boolean } } & Pick<CategoryNavProps, 'onNew' | 'onEdit' | 'onDelete' | 'onMove'>) {
  const { t } = useI18n()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t('cat.more', { name: category.title })}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={() => onEdit(category.id)}>
          <Pencil /> {t('cat.edit')}
        </DropdownMenuItem>
        {topLevel && (
          <DropdownMenuItem onSelect={() => onNew(category.id)}>
            <FolderPlus /> {t('cat.newSub')}
          </DropdownMenuItem>
        )}
        {onMove && !(place.first && place.last) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={place.first} onSelect={() => onMove(category.id, -1)}>
              <ArrowUp /> {t('cat.moveUp')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={place.last} onSelect={() => onMove(category.id, 1)}>
              <ArrowDown /> {t('cat.moveDown')}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onDelete(category.id)}>
          <Trash2 /> {t('cat.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
