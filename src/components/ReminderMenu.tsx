import React, { useState } from 'react'
import { useCardTabIndex } from '@/lib/cardFocus'
import { Bell, BellPlus, BellRing, Check, SquarePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { dateLocale, useI18n } from '@/i18n'
import type { Note, NotePatch } from '@/lib/notes'
import { turnOnNotifications } from '@/lib/push'
import { askNotifyPermission, isOverdue, reminderPatch, reminderPresets } from '@/lib/reminders'
import { cn } from '@/lib/utils'
import { blockedKey, useNotifyPrompt } from './NotifyPrompt'
import { setInstallHelpOpen } from '@/lib/pwa'

export function formatReminder(ms: number, locale = dateLocale()): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms))
}

function toDatetimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export interface ReminderChipProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onChange'> {
  note: Note
  onChange: (patch: NotePatch) => void
  onOpenMenu?: () => void
}

export const ReminderChip = React.forwardRef<HTMLDivElement, ReminderChipProps>(
  ({ note, onChange, onOpenMenu, className, ...props }, ref) => {
    const { t } = useI18n()
    const tabIndex = useCardTabIndex()
    const reminder = note.reminder
    if (!reminder) return null
    const overdue = isOverdue(reminder)
    const formatted = formatReminder(reminder, dateLocale())

    return (
      <div
        ref={ref}
        className={cn('inline-flex items-center gap-1 max-w-full', className)}
        onClick={(e) => {
          e.stopPropagation()
          props.onClick?.(e)
          onOpenMenu?.()
        }}
        {...props}
      >
        <span
          role="button"
          tabIndex={tabIndex ?? 0}
          className={cn(
            'inline-flex max-w-full items-center gap-1 truncate rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs transition-colors hover:bg-foreground/10 cursor-pointer',
            overdue && 'text-destructive',
          )}
          aria-label={overdue ? t('rem.overdue') : undefined}
        >
          {overdue ? <BellRing className="size-3 shrink-0" /> : <Bell className="size-3 shrink-0" />}
          <span className="truncate">{formatted}</span>
        </span>
        <Tooltip label={t('rem.done')}>
          <button
            type="button"
            tabIndex={tabIndex}
            aria-label={t('rem.done')}
            className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground cursor-pointer"
            onClick={(e) => {
              e.stopPropagation()
              onChange(reminderPatch(null, note))
            }}
          >
            <Check className="size-3" />
          </button>
        </Tooltip>
      </div>
    )
  },
)
ReminderChip.displayName = 'ReminderChip'

interface ReminderMenuProps {
  note: Note
  onChange: (patch: NotePatch) => void
  variant: 'icon' | 'chip'
}

export function ReminderMenu({ note, onChange, variant }: ReminderMenuProps) {
  const { t } = useI18n()
  const tabIndex = useCardTabIndex()
  const [open, setOpen] = useState(false)

  if (variant === 'chip' && !note.reminder) return null

  const handleOpenChange = (nextOpen: boolean) => setOpen(nextOpen)

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      {variant === 'icon' ? (
        <Tooltip label={t('rem.set')}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              tabIndex={tabIndex}
              aria-label={t('rem.set')}
              onClick={(e) => e.stopPropagation()}
            >
              {note.reminder ? <Bell className="size-4" /> : <BellPlus className="size-4" />}
            </Button>
          </DropdownMenuTrigger>
        </Tooltip>
      ) : (
        <DropdownMenuTrigger asChild>
          <ReminderChip note={note} onChange={onChange} />
        </DropdownMenuTrigger>
      )}

      <DropdownMenuContent align="start" className="w-64" onClick={(e) => e.stopPropagation()}>
        <ReminderOptions note={note} onChange={onChange} onDone={() => setOpen(false)} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The reminder choices, as menu items: presets, a date and time of your own, and Remove. Used by the
 * reminder button and by a card's ⋯ menu on phones. `onDone` closes the menu after a custom date.
 * Last, how the reminder will reach you: with one set and notifications not allowed, a way to turn
 * them on (or, when blocked, where to allow them); and, without push, that reminders only ring while
 * NoteFlare is open.
 */
export function ReminderOptions({ note, onChange, onDone }: { note: Note; onChange: (patch: NotePatch) => void; onDone: () => void }) {
  const { t } = useI18n()
  const [pickingCustom, setPickingCustom] = useState(false)
  const [customDate, setCustomDate] = useState(() => toDatetimeLocal(new Date(note.reminder ?? Date.now() + 3600_000)))
  const presets = reminderPresets(new Date())
  const notify = useNotifyPrompt()
  const choose = (ms: number) => {
    onChange(reminderPatch(ms, note))
    askNotifyPermission()
  }
  const hint = 'max-w-60 phone:max-w-none px-2 pt-2 pb-1 text-xs text-pretty text-muted-foreground'
  return (
    <>
      {presets.laterToday !== null && (
        <DropdownMenuItem onSelect={() => choose(presets.laterToday!)}>
          <span>{t('rem.laterToday')}</span>
          <span className="ml-auto text-xs text-muted-foreground">{formatReminder(presets.laterToday)}</span>
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={() => choose(presets.tomorrowMorning)}>
        <span>{t('rem.tomorrow')}</span>
        <span className="ml-auto text-xs text-muted-foreground">{formatReminder(presets.tomorrowMorning)}</span>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => choose(presets.nextWeek)}>
        <span>{t('rem.nextWeek')}</span>
        <span className="ml-auto text-xs text-muted-foreground">{formatReminder(presets.nextWeek)}</span>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {!pickingCustom ? (
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault()
            setPickingCustom(true)
          }}
        >
          {t('rem.pick')}
        </DropdownMenuItem>
      ) : (
        <div className="flex items-center gap-1.5 p-1" onClick={(e) => e.stopPropagation()}>
          <input
            type="datetime-local"
            aria-label={t('rem.pick')}
            className="h-8 flex-1 rounded border border-input bg-transparent px-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring [@media(pointer:coarse)]:h-11"
            value={customDate}
            onChange={(e) => setCustomDate(e.target.value)}
          />
          <Button
            size="sm"
            className="h-8 px-2 text-xs"
            disabled={!customDate}
            onClick={(e) => {
              e.stopPropagation()
              const ms = new Date(customDate).getTime()
              if (Number.isFinite(ms) && ms > 0) {
                choose(ms)
                onDone()
              }
            }}
          >
            {t('rem.ok')}
          </Button>
        </div>
      )}
      {note.reminder && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => onChange(reminderPatch(null, note))}>
            {t('rem.remove')}
          </DropdownMenuItem>
        </>
      )}
      {note.reminder && notify.state === 'ask' && (
        <>
          <DropdownMenuSeparator />
          <p className={hint}>{t('rem.notifyOff')}</p>
          {/* Straight from the click: browsers show the permission prompt only for a user gesture. */}
          <DropdownMenuItem
            onSelect={(e) => {
              e.preventDefault()
              void turnOnNotifications()
            }}
          >
            <BellRing /> {t('rem.notifyTurnOn')}
          </DropdownMenuItem>
        </>
      )}
      {note.reminder && notify.state === 'blocked' && <p className={hint}>{t(blockedKey(notify))}</p>}
      {notify.state === 'install' && (
        <>
          <DropdownMenuSeparator />
          <p className={hint}>{t('rem.installFirst')}</p>
          {/* The menu closes, then the Add to Home Screen steps open (M-13). */}
          <DropdownMenuItem onSelect={() => setInstallHelpOpen(true)}>
            <SquarePlus /> {t('rem.installHow')}
          </DropdownMenuItem>
        </>
      )}
      {notify.whileOpen && <p className={hint}>{t('rem.whileOpen')}</p>}
    </>
  )
}
