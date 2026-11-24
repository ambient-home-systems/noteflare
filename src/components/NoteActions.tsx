import { useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, Copy, FolderInput, Lock, Pin, RotateCcw, Share2, StickyNote, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import type { Note, NotePatch } from '@/lib/notes'
import { useNoteMove, useReadOnly, useSpaceBoard } from '@/lib/spaces'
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

export function NoteActions({ note, onChange, onDeleteForever, onCopy }: Props) {
  const { t } = useI18n()
  const [sharing, setSharing] = useState(false)
  const space = useSpaceBoard()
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
  return (
    <>
      {!readOnly && <ColorPicker value={note.color} onChange={(color) => onChange({ color })} />}
      {/* Reminders ring for your own notes only: in a shared notebook, whose would ring? Protected ones would show while locked. */}
      {!space && !inProtected && <ReminderMenu note={note} onChange={onChange} variant="icon" />}
      <Act
        label={note.archived ? t('act.unarchive') : t('act.archive')}
        onClick={() => onChange({ archived: !note.archived, pinned: false })}
      >
        {note.archived ? <ArchiveRestore /> : <Archive />}
      </Act>
      {/* Shared links are served by the Worker: not in the demo. Protected notes are never public. */}
      {import.meta.env.VITE_DEMO !== '1' && !inProtected && (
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
        <Act label={t('act.trash')} onClick={() => onChange({ trashedAt: Date.now(), pinned: false })}>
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
            <FolderInput />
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
