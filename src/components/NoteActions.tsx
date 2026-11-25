import { useRef, useState, type ReactNode } from 'react'
import { useCardTabIndex } from '@/lib/cardFocus'
import { Archive, ArchiveRestore, Bell, BellPlus, BookUp, Palette, Check, ChevronLeft, ChevronRight, Copy, Ellipsis, Lock, Pin, PinOff, RotateCcw, Share2, StickyNote, Table, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { NOTE_COLORS } from '@/lib/crypto'
import type { Note, NotePatch } from '@/lib/notes'
import { useNoteMove, useReadOnly } from '@/lib/spaces'
import { PROTECTED, useInProtected } from '@/lib/protected'
import { ColorPicker } from './ColorPicker'
import { colorVar } from './noteColors'
import { ReminderMenu, ReminderOptions } from './ReminderMenu'
import { ShareDialog } from './ShareDialog'
import { SpaceIcon } from './SpaceDialogs'
import { CategoryOptions } from './CategoryMenu'
import type { Categories } from '@/lib/categories'
import { editorMoreActions, noteActions, type NoteActionId } from '@/lib/noteActions'
import { FolderInput } from 'lucide-react'
import { TableGrid } from './TableMenu'

interface Props {
  note: Note
  onChange: (patch: NotePatch) => void
  onDeleteForever: () => void
  onCopy: () => void
  /**
   * 'card' (default): a card on a screen with a pointer, every action an icon, shown on hover or focus.
   * 'editor': the note editor's toolbar: color and reminder stay as buttons, the rest in a "More" menu.
   * 'touch': a card on a touch screen: one ⋯ button with every action, so cards don't repeat a row of icons.
   */
  variant?: 'card' | 'editor' | 'touch'
  /** The editor: "Insert table" sits in More, with its size grid. */
  onInsertTable?: (cols: number, rows: number) => void
  /** The editor: folders, for "Folder…" in More. */
  categories?: Categories
  onCreateCategory?: (name: string) => string
}

function Act({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  const tabIndex = useCardTabIndex()
  return (
    <Tooltip label={label}>
      <Button
        variant="ghost"
        size="icon-sm"
        tabIndex={tabIndex}
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation()
          onClick()
        }}
      >
        {children}
      </Button>
    </Tooltip>
  )
}

export function PinButton({ note, onChange }: Pick<Props, 'note' | 'onChange'>) {
  const { t } = useI18n()
  if (note.trashedAt) return null
  return (
    <Act label={note.pinned ? t('act.unpin') : t('act.pin')} onClick={() => onChange({ pinned: !note.pinned })}>
      <Pin className={note.pinned ? 'fill-current' : undefined} />
    </Act>
  )
}

export function NoteActions({ note, onChange, onDeleteForever, onCopy, variant = 'card', onInsertTable, categories, onCreateCategory }: Props) {
  const { t } = useI18n()
  const [sharing, setSharing] = useState(false)
  const inProtected = useInProtected()
  const readOnly = useReadOnly()
  const move = useNoteMove()
  // Which actions apply here: one definition for the card, the touch ⋯ and the editor (src/lib/noteActions.ts).
  const acts = noteActions({
    trashed: !!note.trashedAt,
    readOnly,
    inProtected,
    demo: import.meta.env.VITE_DEMO === '1',
    canMove: !!move?.targets.length && !note.bookmark,
  })
  const has = (a: NoteActionId) => acts.includes(a)
  if (note.trashedAt) {
    if (!has('restore')) return null
    return (
      <>
        <Act label={t('act.restore')} onClick={() => onChange({ trashedAt: null })}>
          <RotateCcw />
        </Act>
        <Act label={t('act.deleteForever')} onClick={onDeleteForever}>
          <Trash2 />
        </Act>
      </>
    )
  }
  // Shared links are served by the Worker: not in the demo. Protected notes are never public.
  const canShare = has('share')
  // A reminder in a shared notebook rings for everyone in it; Protected ones would show while it's locked.
  const canRemind = has('remind')
  const archive = () => onChange({ archived: !note.archived, pinned: false })
  const trash = () => onChange({ trashedAt: Date.now(), pinned: false })
  const share = canShare && <ShareDialog note={note} open={sharing} onOpenChange={setSharing} />

  if (variant === 'editor') {
    return (
      <>
        {!readOnly && <ColorPicker value={note.color} onChange={(color) => onChange({ color })} />}
        <EditorMore
          note={note}
          onChange={onChange}
          readOnly={readOnly}
          inProtected={inProtected}
          canShare={canShare}
          onInsertTable={onInsertTable}
          categories={categories}
          onCreateCategory={onCreateCategory}
          onArchive={archive}
          onShare={() => setSharing(true)}
          onCopy={onCopy}
          onTrash={trash}
        />
        {share}
      </>
    )
  }

  if (variant === 'touch') {
    return (
      <>
        <TouchMenu note={note} onChange={onChange} readOnly={readOnly} canShare={canShare} canRemind={canRemind} onArchive={archive} onShare={() => setSharing(true)} onCopy={onCopy} onTrash={trash} />
        {share}
      </>
    )
  }

  return (
    <>
      {has('color') && <ColorPicker value={note.color} onChange={(color) => onChange({ color })} />}
      {canRemind && <ReminderMenu note={note} onChange={onChange} variant="icon" />}
      <Act label={note.archived ? t('act.unarchive') : t('act.archive')} onClick={archive}>
        {note.archived ? <ArchiveRestore /> : <Archive />}
      </Act>
      {canShare && (
        <Act label={t('act.share')} onClick={() => setSharing(true)}>
          <Share2 />
        </Act>
      )}
      <Act label={readOnly ? t('sp.copyToMine') : t('act.copy')} onClick={onCopy}>
        <Copy />
      </Act>
      {has('move') && <MoveMenu note={note} />}
      {has('trash') && (
        <Act label={t('act.trash')} onClick={trash}>
          <Trash2 />
        </Act>
      )}
      {share}
    </>
  )
}

interface SecondaryProps {
  note: Note
  readOnly: boolean
  canShare: boolean
  onArchive: () => void
  onShare: () => void
  onCopy: () => void
  onTrash: () => void
}

/** The less frequent actions, as menu items: Archive, Share, Make a copy, Move to…, and Move to trash last, set apart. */
function SecondaryItems({ note, readOnly, canShare, onArchive, onShare, onCopy, onTrash }: SecondaryProps) {
  const { t } = useI18n()
  return (
    <>
      <DropdownMenuItem onSelect={onArchive}>
        {note.archived ? <ArchiveRestore /> : <Archive />} {note.archived ? t('act.unarchive') : t('act.archive')}
      </DropdownMenuItem>
      {canShare && (
        <DropdownMenuItem onSelect={onShare}>
          <Share2 /> {t('act.share')}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={onCopy}>
        <Copy /> {readOnly ? t('sp.copyToMine') : t('act.copy')}
      </DropdownMenuItem>
      {!readOnly && <MoveItems note={note} />}
      {!readOnly && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onTrash}>
            <Trash2 /> {t('act.trash')}
          </DropdownMenuItem>
        </>
      )}
    </>
  )
}

/**
 * A card's ⋯ on a touch screen: color as a row of swatches, Pin, Remind me (its choices open in the
 * menu's place, with Back: there's no room for a submenu beside it), then the editor's "More" actions.
 */
function TouchMenu({ note, onChange, canRemind, ...rest }: SecondaryProps & { onChange: (patch: NotePatch) => void; canRemind: boolean }) {
  const { t } = useI18n()
  const tabIndex = useCardTabIndex()
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<'main' | 'remind'>('main')
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setPanel('main')
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" tabIndex={tabIndex} aria-label={t('act.more')} onClick={(e) => e.stopPropagation()}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-64" onClick={(e) => e.stopPropagation()}>
        {panel === 'remind' ? (
          <>
            <DropdownMenuItem
              className="text-muted-foreground"
              onSelect={(e) => {
                e.preventDefault()
                setPanel('main')
              }}
            >
              <ChevronLeft /> {t('nb.back')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('rem.set')}</DropdownMenuLabel>
            <ReminderOptions note={note} onChange={onChange} onDone={() => setOpen(false)} />
          </>
        ) : (
          <>
            {!rest.readOnly && (
              <div role="group" aria-label={t('act.color')} className="flex flex-wrap gap-1.5 p-1.5 pb-2">
                {NOTE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={t(`color.${c}`)}
                    aria-pressed={note.color === c}
                    onClick={() => onChange({ color: c })}
                    className="grid size-11 place-items-center rounded-full border-2 border-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-foreground/60"
                    style={{ background: colorVar(c), boxShadow: 'inset 0 0 0 1px color-mix(in oklab, var(--foreground) 14%, transparent)' }}
                  >
                    {note.color === c && <Check className="size-4" />}
                  </button>
                ))}
              </div>
            )}
            <DropdownMenuItem onSelect={() => onChange({ pinned: !note.pinned })}>
              {note.pinned ? <PinOff /> : <Pin />} {note.pinned ? t('act.unpin') : t('act.pin')}
            </DropdownMenuItem>
            {canRemind && (
              <DropdownMenuItem
                onSelect={(e) => {
                  e.preventDefault()
                  setPanel('remind')
                }}
              >
                {note.reminder ? <Bell /> : <BellPlus />} <span className="flex-1">{t('rem.set')}</span>
                <ChevronRight className="text-muted-foreground" />
              </DropdownMenuItem>
            )}
            <SecondaryItems note={note} {...rest} />
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Move a note to another notebook: into a shared one, or back to your own. */
function MoveMenu({ note }: { note: Note }) {
  const { t } = useI18n()
  const move = useNoteMove()
  const tabIndex = useCardTabIndex()
  if (!move?.targets.length || note.bookmark) return null
  return (
    <DropdownMenu>
      <Tooltip label={t('sp.moveTo')}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" tabIndex={tabIndex} aria-label={t('sp.moveTo')} onClick={(e) => e.stopPropagation()}>
            <BookUp />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="w-56" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel>{t('sp.moveTo')}</DropdownMenuLabel>
        {move.targets.map((target) => (
          <DropdownMenuItem key={target.id ?? 'own'} onSelect={() => move.move(note, target.id)}>
            {target.id === PROTECTED ? <Lock /> : target.id ? <SpaceIcon color={target.color} className="size-5 [&_svg]:size-3" /> : <StickyNote />}
            <span className="truncate">{target.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** In a menu: the notebooks a note can move to, listed under "Move to" (no submenu: phones have no room beside it). */
function MoveItems({ note }: { note: Note }) {
  const { t } = useI18n()
  const move = useNoteMove()
  if (!move?.targets.length || note.bookmark) return null
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{t('sp.moveTo')}</DropdownMenuLabel>
      {move.targets.map((target) => (
        <DropdownMenuItem key={target.id ?? 'own'} onSelect={() => move.move(note, target.id)}>
          {target.id === PROTECTED ? <Lock /> : target.id ? <SpaceIcon color={target.color} className="size-5 [&_svg]:size-3" /> : <StickyNote />}
          <span className="truncate">{target.name}</span>
        </DropdownMenuItem>
      ))}
    </>
  )
}

/**
 * The editor's More: every action that isn't on its toolbar, each with its name (src/lib/noteActions.ts).
 * Folder… and Remind me… show their choices in the menu's place, with Back, so they fit on a phone.
 */
function EditorMore({
  note,
  onChange,
  readOnly,
  inProtected,
  canShare,
  onInsertTable,
  categories,
  onCreateCategory,
  onArchive,
  onShare,
  onCopy,
  onTrash,
}: Omit<SecondaryProps, 'readOnly'> & {
  onChange: (patch: NotePatch) => void
  readOnly: boolean
  inProtected: boolean
  onInsertTable?: (cols: number, rows: number) => void
  categories?: Categories
  onCreateCategory?: (name: string) => string
}) {
  const { t } = useI18n()
  const move = useNoteMove()
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<'main' | 'folder' | 'remind' | 'move' | 'table'>('main')
  // A table goes in once the menu has closed and let go of focus, so the cursor lands in it.
  const pendingTable = useRef<{ cols: number; rows: number } | null>(null)
  const go = (p: typeof panel) => (e: Event) => {
    e.preventDefault()
    setPanel(p)
  }
  const actions = editorMoreActions({
    trashed: !!note.trashedAt,
    readOnly,
    inProtected,
    demo: !canShare && !inProtected,
    canMove: !!move?.targets.length && !note.bookmark,
  })
  const has = (a: Parameters<typeof actions.includes>[0]) => actions.includes(a)
  const back = (
    <>
      <DropdownMenuItem
        className="text-muted-foreground"
        onSelect={(e) => {
          e.preventDefault()
          setPanel('main')
        }}
      >
        <ChevronLeft /> {t('nb.back')}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  )
  const folder = note.category ? categories?.byId.get(note.category) : undefined
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        // Always open on the main list, however it was closed (a choice in a panel closes it too).
        if (o) setPanel('main')
      }}
    >
      <DropdownMenuTrigger asChild>
        {/* Named "More" from 640px up; an icon with the same name on phones, where there's no room. */}
        <Button variant="ghost" size="sm" aria-label={t('act.moreShort')} className="max-sm:aspect-square max-sm:px-0">
          <Ellipsis />
          <span className="max-sm:hidden">{t('act.moreShort')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        side="top"
        collisionPadding={8}
        className="max-h-[min(30rem,var(--radix-dropdown-menu-content-available-height))] w-64 overflow-y-auto"
        onCloseAutoFocus={(e) => {
          const chosen = pendingTable.current
          if (!chosen || !onInsertTable) return
          pendingTable.current = null
          e.preventDefault()
          onInsertTable(chosen.cols, chosen.rows)
        }}
      >
        {panel === 'table' ? (
          <>
            {back}
            <TableGrid
              onChoose={(cols, rows) => {
                pendingTable.current = { cols, rows }
                setOpen(false)
              }}
            />
          </>
        ) : panel === 'move' && move ? (
          <>
            {back}
            <DropdownMenuLabel>{t('sp.moveTo')}</DropdownMenuLabel>
            {move.targets.map((target) => (
              <DropdownMenuItem key={target.id ?? 'own'} onSelect={() => move.move(note, target.id)}>
                {target.id === PROTECTED ? <Lock /> : target.id ? <SpaceIcon color={target.color} className="size-5 [&_svg]:size-3" /> : <StickyNote />}
                <span className="truncate">{target.name}</span>
              </DropdownMenuItem>
            ))}
          </>
        ) : panel === 'folder' && categories && onCreateCategory ? (
          <>
            {back}
            <CategoryOptions
              value={note.category}
              categories={categories}
              onChange={(category) => {
                onChange({ category })
                setOpen(false)
              }}
              onCreate={onCreateCategory}
            />
          </>
        ) : panel === 'remind' ? (
          <>
            {back}
            <DropdownMenuLabel>{t('rem.set')}</DropdownMenuLabel>
            <ReminderOptions note={note} onChange={onChange} onDone={() => setOpen(false)} />
          </>
        ) : (
          <>
            {onInsertTable && !readOnly && (
              <>
                <DropdownMenuItem onSelect={go('table')}>
                  <Table /> <span className="flex-1">{t('ed.tableMenu')}</span>
                  <ChevronRight className="text-muted-foreground" />
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {has('category') && categories && onCreateCategory && (
              <DropdownMenuItem onSelect={go('folder')}>
                <FolderInput /> <span className="flex-1">{t('act.folder')}</span>
                {folder && <span className="max-w-24 truncate text-xs text-muted-foreground">{folder.title}</span>}
                <ChevronRight className="text-muted-foreground" />
              </DropdownMenuItem>
            )}
            {has('remind') && (
              <DropdownMenuItem onSelect={go('remind')}>
                {note.reminder ? <Bell /> : <BellPlus />} <span className="flex-1">{t('act.remind')}</span>
                <ChevronRight className="text-muted-foreground" />
              </DropdownMenuItem>
            )}
            {has('move') && (
              <DropdownMenuItem onSelect={go('move')}>
                <BookUp /> <span className="flex-1">{t('act.moveNotebook')}</span>
                <ChevronRight className="text-muted-foreground" />
              </DropdownMenuItem>
            )}
            {has('share') && (
              <DropdownMenuItem onSelect={onShare}>
                <Share2 /> {t('act.shareLink')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={onCopy}>
              <Copy /> {readOnly ? t('sp.copyToMine') : t('act.copy')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onChange({ pinned: !note.pinned })}>
              {note.pinned ? <PinOff /> : <Pin />} {note.pinned ? t('act.unpin') : t('act.pin')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onArchive}>
              {note.archived ? <ArchiveRestore /> : <Archive />} {note.archived ? t('act.unarchive') : t('act.archive')}
            </DropdownMenuItem>
            {has('trash') && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onTrash}>
                  <Trash2 /> {t('act.trash')}
                </DropdownMenuItem>
              </>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * A card's action row as it looks before you reach for it: the same icons in the same places, drawn
 * without menus or tooltips. A board of hundreds of cards would otherwise build every card's menus
 * up front; the card swaps in NoteActions as soon as the pointer enters it or focus reaches it.
 */
export function NoteActionsPreview({ note }: { note: Note }) {
  const inProtected = useInProtected()
  const readOnly = useReadOnly()
  const move = useNoteMove()
  const acts = noteActions({
    trashed: !!note.trashedAt,
    readOnly,
    inProtected,
    demo: import.meta.env.VITE_DEMO === '1',
    canMove: !!move?.targets.length && !note.bookmark,
  })
  const icon = (key: string, svg: ReactNode) => (
    <span key={key} aria-hidden className="grid size-8 place-items-center rounded-control [&_svg]:size-4 [@media(pointer:coarse)]:size-11">
      {svg}
    </span>
  )
  if (note.trashedAt) return acts.length ? <>{[icon('restore', <RotateCcw />), icon('delete', <Trash2 />)]}</> : null
  return (
    <>
      {acts.includes('color') && icon('color', <Palette />)}
      {acts.includes('remind') && icon('remind', note.reminder ? <Bell className="size-4" /> : <BellPlus className="size-4" />)}
      {icon('archive', note.archived ? <ArchiveRestore /> : <Archive />)}
      {acts.includes('share') && icon('share', <Share2 />)}
      {icon('copy', <Copy />)}
      {acts.includes('move') && icon('move', <BookUp />)}
      {acts.includes('trash') && icon('trash', <Trash2 />)}
    </>
  )
}
