import { cn } from '@/lib/utils'
import { useContext, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useCardTabIndex } from '@/lib/cardFocus'
import { Archive, ArchiveRestore, Bell, BellPlus, BookCopy, Palette, Check, ChevronLeft, ChevronRight, ClipboardCopy, Copy, Download, Ellipsis, FileCode2, FileText, History, LayoutTemplate, Printer, Link2, Lock, Pin, PinOff, RotateCcw, Search, Share, Share2, StickyNote, Table, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { NOTE_COLORS } from '@/lib/crypto'
import type { Note, NotePatch } from '@/lib/notes'
import { useNoteMove, useReadOnly, useSpaceBoard } from '@/lib/spaces'
import { PROTECTED, useInProtected } from '@/lib/protected'
import { ColorPicker } from './ColorPicker'
import { colorVar } from './noteColors'
import { ReminderMenu, ReminderOptions } from './ReminderMenu'
import { ShareDialog } from './ShareDialog'
import { SpaceIcon } from './SpaceDialogs'
import { CategoryOptions } from './CategoryMenu'
import type { Categories } from '@/lib/categories'
import { editorMoreActions, noteActions, type NoteActionId } from '@/lib/noteActions'
import { Folder } from 'lucide-react'
import { TableGrid } from './TableMenu'
import { isNote, isTemplate } from '@/lib/kinds'
import { lazyDialog } from '@/lib/lazyDialog'
import { RevisionsContext } from '@/lib/revisions'
import { noteHref } from '@/lib/noteLinks'
import { toast } from 'sonner'
import { isMac } from '@/lib/platform'
import { canShareNotes } from '@/lib/shareNotes'

const BASE = import.meta.env.BASE_URL

// Loaded the first time it opens: the dialog and the line diff stay out of the main bundle.
const VersionHistoryDialog = lazyDialog(() => import('./VersionHistoryDialog').then((m) => m.VersionHistoryDialog))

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
  /**
   * A card: where it was right-clicked. Its menu (the ⋯ menu; in the trash, Restore and Delete
   * forever) opens there, as a desktop app's does, and `onMenuClose` is told when it closes.
   */
  menuAt?: MenuPoint | null
  onMenuClose?: () => void
  /** The editor: "Insert table" sits in More, with its size grid. */
  onInsertTable?: (cols: number, rows: number) => void
  /** The editor: folders, for "Folder…" in More. */
  categories?: Categories
  onCreateCategory?: (name: string) => string
  /** The editor: Version history's "Copy to a new note", a copy of this note with that title and text. */
  onCopyText?: (text: { title: string; body: string }) => void
  /** The editor: whether the note has reached the server (its draft keeps the version it was opened with). */
  saved?: boolean
  /** The editor: opens Find in note. */
  onFind?: () => void
  /** The editor: Save as template (docs/PLAN.md section 16); absent where templates can't be made. */
  onSaveTemplate?: () => void
  /** The editor: print, download or copy the note (docs/PLAN.md section 18). */
  onExport?: (kind: ExportKind) => void
  /** The editor: Print and export was opened, so printing can get ready before the tap that prints. */
  onExportPanel?: () => void
}

/** What Print and export offers. */
export type ExportKind = 'print' | 'markdown' | 'web' | 'copyMarkdown' | 'copyHtml' | 'share'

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
  if (note.trashedAt || isTemplate(note)) return null
  return (
    <Act label={note.pinned ? t('act.unpin') : t('act.pin')} onClick={() => onChange({ pinned: !note.pinned })}>
      <Pin className={note.pinned ? 'fill-current' : undefined} />
    </Act>
  )
}

export function NoteActions({ note, onChange, onDeleteForever, onCopy, variant = 'card', menuAt, onMenuClose, onInsertTable, categories, onCreateCategory, onCopyText, saved, onFind, onSaveTemplate, onExport, onExportPanel }: Props) {
  const { t } = useI18n()
  const [sharing, setSharing] = useState(false)
  const [history, setHistory] = useState(false)
  // Version history: where the notebook keeps versions, for a saved note (not a bookmark or folder), viewers too.
  const revisions = useContext(RevisionsContext)
  const hasHistory = !!revisions && (saved ?? note.version > 0) && !note.trashedAt && isNote(note)
  const inProtected = useInProtected()
  const readOnly = useReadOnly()
  const move = useNoteMove()
  const board = useSpaceBoard()
  // Which actions apply here: one definition for the card, the touch ⋯ and the editor (src/lib/noteActions.ts).
  const acts = noteActions({
    trashed: !!note.trashedAt,
    readOnly,
    inProtected,
    demo: import.meta.env.VITE_DEMO === '1',
    canMove: !!move?.targets.length && !note.bookmark,
    // A saved note has an address (a bookmark or folder doesn't open in the editor).
    link: isNote(note) && (saved ?? note.version > 0),
    template: isTemplate(note),
  })
  const has = (a: NoteActionId) => acts.includes(a)
  if (note.trashedAt) {
    // A note in the trash has no More menu: in the editor, Find sits on the toolbar beside Restore.
    const find = variant === 'editor' && onFind && (
      <Act label={t('find.inNote')} onClick={onFind}>
        <Search />
      </Act>
    )
    if (!has('restore')) return find || null
    return (
      <>
        {find}
        <Act label={t('act.restore')} onClick={() => onChange({ trashedAt: null })}>
          <RotateCcw />
        </Act>
        <Act label={t('act.deleteForever')} onClick={onDeleteForever}>
          <Trash2 />
        </Act>
        {menuAt && onMenuClose && (
          <PointMenu at={menuAt} onClose={onMenuClose}>
            <DropdownMenuItem onSelect={() => onChange({ trashedAt: null })}>
              <RotateCcw /> {t('act.restore')}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={onDeleteForever}>
              <Trash2 /> {t('act.deleteForever')}
            </DropdownMenuItem>
          </PointMenu>
        )}
      </>
    )
  }
  // Shared links are served by the Worker: not in the demo. Protected notes are never public.
  const canShare = has('share')
  // A reminder in a shared notebook rings for everyone in it; Protected ones would show while it's locked.
  const canRemind = has('remind')
  const archive = () => onChange({ archived: !note.archived, pinned: false })
  const trash = () => onChange({ trashedAt: Date.now(), pinned: false })
  const share = canShare && <ShareDialog note={note} open={sharing} onOpenChange={setSharing} onChange={onChange} />
  // The note's whole address, so it can be pasted anywhere; pasted into a note it becomes a link again.
  const onCopyLink = has('copyLink')
    ? () => {
        const href = noteHref({ notebook: board?.id ?? (inProtected ? PROTECTED : null), id: note.id })
        navigator.clipboard.writeText(location.origin + BASE.slice(0, -1) + href).then(
          () => toast(t('links.copied')),
          () => toast.error(t('links.copyFailed')),
        )
      }
    : undefined

  if (variant === 'editor') {
    return (
      <>
        {!readOnly && <ColorPicker value={note.color} onChange={(color) => onChange({ color })} />}
        {/* Reminder on the toolbar itself (MOB-01): Checklist, Attach, Labels, Color, Reminder, More. */}
        {canRemind && <ReminderMenu note={note} onChange={onChange} variant="icon" />}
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
          onCopyLink={onCopyLink}
          onTrash={trash}
          onHistory={hasHistory ? () => setHistory(true) : undefined}
          onFind={onFind}
          onSaveTemplate={isNote(note) ? onSaveTemplate : undefined}
          onExport={isNote(note) ? onExport : undefined}
          onExportPanel={onExportPanel}
        />
        {share}
        {revisions && hasHistory && (
          <VersionHistoryDialog
            open={history}
            onOpenChange={setHistory}
            note={note}
            source={revisions}
            onRestore={(text) => onChange(text)}
            onCopy={(text) => (onCopyText ? onCopyText(text) : onCopy())}
          />
        )}
      </>
    )
  }

  if (variant === 'touch') {
    return (
      <>
        <TouchMenu note={note} onChange={onChange} readOnly={readOnly} canShare={canShare} canRemind={canRemind} onArchive={archive} onShare={() => setSharing(true)} onCopy={onCopy} onCopyLink={onCopyLink} onTrash={trash} at={menuAt} onAtClose={onMenuClose} />
        {share}
      </>
    )
  }

  // A card on a pointer screen (CARD-01): Color and Archive, and ⋯ for the rest (Pin is in the corner).
  return (
    <>
      {has('color') && <ColorPicker value={note.color} onChange={(color) => onChange({ color })} />}
      <Act label={note.archived ? t('act.unarchive') : t('act.archive')} onClick={archive}>
        {note.archived ? <ArchiveRestore /> : <Archive />}
      </Act>
      <TouchMenu note={note} onChange={onChange} readOnly={readOnly} canShare={canShare} canRemind={canRemind} onArchive={archive} onShare={() => setSharing(true)} onCopy={onCopy} onCopyLink={onCopyLink} onTrash={trash} at={menuAt} onAtClose={onMenuClose} />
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
  /** Copy link to note; absent where the note has no address to copy. */
  onCopyLink?: () => void
  onTrash: () => void
}

/** The less frequent actions, as menu items: Archive, Share, Make a copy, Move to…, and Move to trash last, set apart. */
function SecondaryItems({ note, readOnly, canShare, onArchive, onShare, onCopy, onCopyLink, onTrash }: SecondaryProps) {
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
      {onCopyLink && (
        <DropdownMenuItem onSelect={onCopyLink}>
          <Link2 /> {t('act.copyLink')}
        </DropdownMenuItem>
      )}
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
function TouchMenu({ note, onChange, canRemind, at, onAtClose, ...rest }: SecondaryProps & { onChange: (patch: NotePatch) => void; canRemind: boolean; at?: MenuPoint | null; onAtClose?: () => void }) {
  const { t } = useI18n()
  const tabIndex = useCardTabIndex()
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<'main' | 'remind'>('main')
  const close = () => {
    setOpen(false)
    setPanel('main')
    onAtClose?.()
  }
  // The same items under the ⋯ button and where the card was right-clicked.
  const items =
    panel === 'remind' ? (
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
        <ReminderOptions note={note} onChange={onChange} onDone={close} />
      </>
    ) : (
      <>
        {!rest.readOnly && (
          <div role="group" aria-label={t('act.color')} className="flex flex-wrap gap-1.5 p-1.5 pb-2 phone:grid phone:grid-cols-4 phone:justify-items-center">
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
    )
  return (
    <>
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
          {open && items}
        </DropdownMenuContent>
      </DropdownMenu>
      {at && !open && (
        <PointMenu at={at} onClose={close} className="w-64">
          {items}
        </PointMenu>
      )}
    </>
  )
}

/** A point on the screen (clientX, clientY). */
export interface MenuPoint {
  x: number
  y: number
}

/**
 * A menu at a point instead of under a button: a card's menu where it was right-clicked. Radix
 * places a menu by its trigger, so the trigger is an empty element at the point; it is drawn in the
 * page's body, since a card moves as the pointer goes over it and would carry a fixed element with it.
 * Focus goes back to whatever `onClose` chooses, not to that element.
 */
export function PointMenu({ at, onClose, className, children }: { at: MenuPoint; onClose: () => void; className?: string; children: ReactNode }) {
  return createPortal(
    <DropdownMenu open onOpenChange={(o) => !o && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: at.x, top: at.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={2} collisionPadding={8} className={className} onClick={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => e.preventDefault()}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>,
    document.body,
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
  onCopyLink,
  onTrash,
  onHistory,
  onFind,
  onSaveTemplate,
  onExport,
  onExportPanel,
}: Omit<SecondaryProps, 'readOnly'> & {
  onExportPanel?: () => void
  /** Print, Download and Copy as. */
  onExport?: (kind: ExportKind) => void
  /** Opens Find in note. */
  onFind?: () => void
  /** Save as template; absent for a template, a viewer, or where there are none. */
  onSaveTemplate?: () => void
  /** Opens Version history; absent when the note has none here. */
  onHistory?: () => void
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
  const [panel, setPanel] = useState<'main' | 'folder' | 'remind' | 'move' | 'table' | 'export'>('main')
  // A table goes in once the menu has closed and let go of focus, so the cursor lands in it.
  const pendingTable = useRef<{ cols: number; rows: number } | null>(null)
  // Find likewise, so focus lands in the find field and not back on More.
  const pendingFind = useRef(false)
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
    history: !!onHistory,
    find: !!onFind,
    template: isTemplate(note),
    saveTemplate: !!onSaveTemplate,
    export: !!onExport,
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
        <Button variant="ghost" size="sm" aria-label={t('act.moreShort')} className="phone:aspect-square phone:px-0">
          <Ellipsis />
          <span className="phone:hidden">{t('act.moreShort')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        side="top"
        collisionPadding={8}
        // Touch: the table grid's 44px cells need a little more than w-64 (M-11).
        className={cn('max-h-[min(30rem,var(--radix-dropdown-menu-content-available-height))] w-64 overflow-y-auto', panel === 'table' && '[@media(pointer:coarse)]:w-auto')}
        onCloseAutoFocus={(e) => {
          if (pendingFind.current && onFind) {
            pendingFind.current = false
            e.preventDefault()
            return onFind()
          }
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
        ) : panel === 'export' && onExport ? (
          <>
            {back}
            <DropdownMenuItem onSelect={() => onExport('print')}>
              <Printer /> <span className="flex-1">{t('exp.print')}</span>
              <span className="text-xs text-muted-foreground phone:hidden">{isMac ? '⌘P' : 'Ctrl+P'}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onExport('markdown')}>
              <FileText /> {t('exp.markdown')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onExport('web')}>
              <FileCode2 /> {t('exp.web')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onExport('copyMarkdown')}>
              <ClipboardCopy /> {t('exp.copyMarkdown')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onExport('copyHtml')}>
              <ClipboardCopy /> {t('exp.copyHtml')}
            </DropdownMenuItem>
            {/* The system share sheet, where the browser has one (M-12). */}
            {canShareNotes() && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => onExport('share')}>
                  <Share /> {t('exp.share')}
                </DropdownMenuItem>
              </>
            )}
          </>
        ) : panel === 'remind' ? (
          <>
            {back}
            <DropdownMenuLabel>{t('rem.set')}</DropdownMenuLabel>
            <ReminderOptions note={note} onChange={onChange} onDone={() => setOpen(false)} />
          </>
        ) : (
          <>
            {has('find') && onFind && (
              <DropdownMenuItem onSelect={() => (pendingFind.current = true)}>
                <Search /> <span className="flex-1">{t('find.inNote')}</span>
                <span className="text-xs text-muted-foreground phone:hidden">{isMac ? '⌘F' : 'Ctrl+F'}</span>
              </DropdownMenuItem>
            )}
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
                <Folder /> <span className="flex-1">{t('act.folder')}</span>
                {folder && <span className="max-w-24 truncate text-xs text-muted-foreground">{folder.title}</span>}
                <ChevronRight className="text-muted-foreground" />
              </DropdownMenuItem>
            )}
            {has('move') && (
              <DropdownMenuItem onSelect={go('move')}>
                <BookCopy /> <span className="flex-1">{t('act.moveNotebook')}</span>
                <ChevronRight className="text-muted-foreground" />
              </DropdownMenuItem>
            )}
            {has('share') && (
              <DropdownMenuItem onSelect={onShare}>
                <Share2 /> {t('act.shareLink')}
              </DropdownMenuItem>
            )}
            {has('copy') && (
              <DropdownMenuItem onSelect={onCopy}>
                <Copy /> {readOnly ? t('sp.copyToMine') : t('act.copy')}
              </DropdownMenuItem>
            )}
            {has('export') && onExport && (
              <DropdownMenuItem
                onSelect={(e) => {
                  onExportPanel?.()
                  go('export')(e)
                }}
              >
                <Download /> <span className="flex-1">{t('exp.menu')}</span>
                <ChevronRight className="text-muted-foreground" />
              </DropdownMenuItem>
            )}
            {has('saveTemplate') && onSaveTemplate && (
              <DropdownMenuItem onSelect={onSaveTemplate}>
                <LayoutTemplate /> {t('tpl.saveAs')}
              </DropdownMenuItem>
            )}
            {onCopyLink && (
              <DropdownMenuItem onSelect={onCopyLink}>
                <Link2 /> {t('act.copyLink')}
              </DropdownMenuItem>
            )}
            {has('pin') && (
              <DropdownMenuItem onSelect={() => onChange({ pinned: !note.pinned })}>
                {note.pinned ? <PinOff /> : <Pin />} {note.pinned ? t('act.unpin') : t('act.pin')}
              </DropdownMenuItem>
            )}
            {has('archive') && (
              <DropdownMenuItem onSelect={onArchive}>
                {note.archived ? <ArchiveRestore /> : <Archive />} {note.archived ? t('act.unarchive') : t('act.archive')}
              </DropdownMenuItem>
            )}
            {has('history') && onHistory && (
              <DropdownMenuItem onSelect={onHistory}>
                <History /> {t('act.history')}
              </DropdownMenuItem>
            )}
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
      {icon('archive', note.archived ? <ArchiveRestore /> : <Archive />)}
      {icon('more', <Ellipsis />)}
    </>
  )
}
