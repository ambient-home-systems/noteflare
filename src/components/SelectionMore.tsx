import { useState, type ReactNode } from 'react'
import { BookCopy, ChevronLeft, ChevronRight, Circle, CircleCheck, Combine, Download, Ellipsis, Pin, PinOff, Share } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { NoteColor } from '@/lib/crypto'
import { useI18n } from '@/i18n'
import { ColorSwatches } from './ColorPicker'

interface Props {
  /** Nothing is picked yet. */
  disabled: boolean
  /** Pin, or Mark as read for bookmarks; `all` says every picked one already is. */
  pin?: { all: boolean; onToggle: () => void }
  read?: { all: boolean; onToggle: () => void }
  /** The picked notes' shared color ('default' when mixed); absent where colors can't change. */
  color?: { value: NoteColor; onChange: (c: NoteColor) => void }
  /** "Move to notebook…": menu items, one per notebook. */
  moveItems?: ReactNode
  download?: { busy: boolean; enabled: boolean; onClick: () => void }
  /** Share the picked notes through the system share sheet (M-12); absent where there's none. */
  share?: { enabled: boolean; onClick: () => void }
  merge?: { enabled: boolean; onClick: () => void }
}

/**
 * The phone selection bar's More (M-08): the actions that don't fit on the bar as labelled buttons, each a
 * row with its name. On phones it opens as a sheet (M-10); "Move to notebook…" shows its choices in the
 * menu's place, with Back.
 */
export function SelectionMore({ disabled, pin, read, color, moveItems, download, share, merge }: Props) {
  const { t } = useI18n()
  const [panel, setPanel] = useState<'main' | 'move'>('main')
  return (
    <DropdownMenu onOpenChange={(o) => o && setPanel('main')}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="tab" disabled={disabled}>
          <Ellipsis />
          <span>{t('act.moreShort')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-64">
        {panel === 'move' ? (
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
            <DropdownMenuLabel>{t('sp.moveTo')}</DropdownMenuLabel>
            {moveItems}
          </>
        ) : (
          <>
            {pin && (
              <DropdownMenuItem onSelect={pin.onToggle}>
                {pin.all ? <PinOff /> : <Pin />} {pin.all ? t('act.unpin') : t('act.pin')}
              </DropdownMenuItem>
            )}
            {read && (
              <DropdownMenuItem onSelect={read.onToggle}>
                {read.all ? <Circle /> : <CircleCheck />} {read.all ? t('bm.markUnread') : t('bm.markRead')}
              </DropdownMenuItem>
            )}
            {moveItems && (
              <DropdownMenuItem
                onSelect={(e) => {
                  e.preventDefault()
                  setPanel('move')
                }}
              >
                <BookCopy /> <span className="flex-1">{t('act.moveNotebook')}</span>
                <ChevronRight className="text-muted-foreground" />
              </DropdownMenuItem>
            )}
            {download && (
              <DropdownMenuItem disabled={!download.enabled || download.busy} aria-busy={download.busy} onSelect={download.onClick}>
                <Download /> {t('exp.download')}
              </DropdownMenuItem>
            )}
            {share && (
              <DropdownMenuItem disabled={!share.enabled} onSelect={share.onClick}>
                <Share /> {t('exp.share')}
              </DropdownMenuItem>
            )}
            {merge && (
              <DropdownMenuItem disabled={!merge.enabled} onSelect={merge.onClick}>
                <Combine />
                <span className="flex flex-col">
                  {t('merge.button')}
                  {!merge.enabled && <span className="text-xs text-muted-foreground">{t('merge.needTwo')}</span>}
                </span>
              </DropdownMenuItem>
            )}
            {color && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{t('act.color')}</DropdownMenuLabel>
                <div role="group" aria-label={t('act.color')} className="grid grid-cols-4 justify-items-center gap-1.5 p-1.5">
                  <ColorSwatches value={color.value} onChange={color.onChange} />
                </div>
              </>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
