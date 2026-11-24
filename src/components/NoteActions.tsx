import { useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, BookUp, Copy, Ellipsis, Lock, Pin, RotateCcw, Share2, StickyNote, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import type { Note, NotePatch } from '@/lib/notes'
import { useNoteMove, useReadOnly } from '@/lib/spaces'
import { PROTECTED, useInProtected } from '@/lib/protected'
import { ColorPicker } from './ColorPicker'
import { ReminderMenu } from './ReminderMenu'
import { ShareDialog } from './ShareDialog'
import { SpaceIcon } from './SpaceDialogs'

interface Props {
  note: Note
  onChange: (patch: NotePatch) => void
  onDeleteForever: () => void
  onCopy: () => void
  /** The editor on a phone: color and reminder stay as buttons, the rest go in a ⋯ menu so the toolbar fits. */
  compact?: boolean
}

function Act({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      <Button
        variant="ghost"
        size="icon-sm"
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

export function NoteActions({ note, onChange, onDeleteForever, onCopy, compact }: Props) {
  const { t } = useI18n()
  const [sharing, setSharing] = useState(false)
  const inProtected = useInProtected()
  const readOnly = useReadOnly()
  if (note.trashedAt) {
    if (readOnly) return null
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
  const canShare = import.meta.env.VITE_DEMO !== '1' && !inProtected
  const archive = () => onChange({ archived: !note.archived, pinned: false })
  const trash = () => onChange({ trashedAt: Date.now(), pinned: false })
  if (compact) {
    return (
      <>
        {!readOnly && <ColorPicker value={note.color} onChange={(color) => onChange({ color })} />}
        {!inProtected && !readOnly && <ReminderMenu note={note} onChange={onChange} variant="icon" />}
        <DropdownMenu>
          <Tooltip label={t('act.more')}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t('act.more')}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="end" side="top" collisionPadding={8} className="w-56">
            <DropdownMenuItem onSelect={archive}>
              {note.archived ? <ArchiveRestore /> : <Archive />} {note.archived ? t('act.unarchive') : t('act.archive')}
            </DropdownMenuItem>
            {canShare && (
              <DropdownMenuItem onSelect={() => setSharing(true)}>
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
                <DropdownMenuItem onSelect={trash}>
                  <Trash2 /> {t('act.trash')}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {canShare && <ShareDialog note={note} open={sharing} onOpenChange={setSharing} />}
      </>
    )
  }
  return (
    <>
      {!readOnly && <ColorPicker value={note.color} onChange={(color) => onChange({ color })} />}
      {/* A reminder in a shared notebook rings for everyone in it; Protected ones would show while it's locked. */}
      {!inProtected && !readOnly && <ReminderMenu note={note} onChange={onChange} variant="icon" />}
      <Act
        label={note.archived ? t('act.unarchive') : t('act.archive')}
        onClick={archive}
      >
        {note.archived ? <ArchiveRestore /> : <Archive />}
      </Act>
      {canShare && (
        <>
          <Act label={t('act.share')} onClick={() => setSharing(true)}>
            <Share2 />
          </Act>
          <ShareDialog note={note} open={sharing} onOpenChange={setSharing} />
        </>
      )}
      <Act label={readOnly ? t('sp.copyToMine') : t('act.copy')} onClick={onCopy}>
        <Copy />
      </Act>
      {!readOnly && <MoveMenu note={note} />}
      {!readOnly && (
        <Act label={t('act.trash')} onClick={trash}>
          <Trash2 />
        </Act>
      )}
    </>
  )
}

/** Move a note to another notebook: into a shared one, or back to your own. */
function MoveMenu({ note }: { note: Note }) {
  const { t } = useI18n()
  const move = useNoteMove()
  if (!move?.targets.length || note.bookmark) return null
  return (
    <DropdownMenu>
      <Tooltip label={t('sp.moveTo')}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t('sp.moveTo')} onClick={(e) => e.stopPropagation()}>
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

/** In the ⋯ menu: the notebooks a note can move to, listed under "Move to" (no submenu: phones have no room beside it). */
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
