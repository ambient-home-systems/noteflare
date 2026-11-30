import { useMemo, useState } from 'react'
import { AlarmClock, BellRing, Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import type { Note } from '@/lib/notes'
import { overdueReminders } from '@/lib/reminders'
import { cardName } from './NoteCard'
import { formatReminder } from './ReminderMenu'

const ACK_KEY = 'noteflare:overdueSeen'

const readAck = (): Set<string> => {
  try {
    const raw = JSON.parse(localStorage.getItem(ACK_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw : [])
  } catch {
    return new Set()
  }
}

interface Props {
  notes: Note[]
  onOpen: (id: string) => void
  /** Done (`null`) or Snooze (a new time). Absent for a note you can't change here (a viewer's). */
  canChange: (n: Note) => boolean
  onReschedule: (n: Note, at: number | null) => void
}

/**
 * "Overdue reminders", shown after unlocking when reminders came due while NoteFlare was closed or
 * locked (REM-01). Open, Done or Snooze 1 hour each; × hides the panel until another comes due.
 */
export function OverdueReminders({ notes, onOpen, canChange, onReschedule }: Props) {
  const { t } = useI18n()
  const [seen, setSeen] = useState(readAck)
  // The time it was opened: a reminder coming due later rings as usual (a toast), not here.
  const [now] = useState(() => Date.now())
  const due = useMemo(() => overdueReminders(notes, now, seen), [notes, now, seen])
  if (!due.length) return null

  const dismiss = () => {
    const next = new Set([...seen, ...due.map((n) => `${n.id}:${n.reminder}`)])
    try {
      localStorage.setItem(ACK_KEY, JSON.stringify([...next].slice(-500)))
    } catch {
      /* storage blocked: hidden until the app closes */
    }
    setSeen(next)
  }

  return (
    <section aria-labelledby="overdue-title" className="mb-4 rounded-surface border bg-surface p-4 shadow-card animate-in fade-in-0 duration-300 desk:p-5">
      <div className="mb-2 flex items-center gap-2">
        <BellRing className="size-5 text-destructive" aria-hidden />
        <h2 id="overdue-title" className="font-semibold">
          {t('rem.overdueTitle', { n: due.length })}
        </h2>
        <Tooltip label={t('common.close')}>
          <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label={t('rem.overdueDismiss')} onClick={dismiss}>
            <X />
          </Button>
        </Tooltip>
      </div>
      <ul className="grid gap-1">
        {due.slice(0, 8).map((n) => {
          const name = cardName(n, t('rem.untitled'))
          return (
            <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{name}</span>
                <span className="text-xs text-muted-foreground">{formatReminder(n.reminder!)}</span>
              </span>
              <span className="flex gap-1">
                <Button size="sm" variant="outline" onClick={() => onOpen(n.id)} aria-label={t('rem.openNamed', { name })}>
                  {t('rem.open')}
                </Button>
                {canChange(n) && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => onReschedule(n, null)} aria-label={t('rem.doneNamed', { name })}>
                      <Check /> {t('rem.done')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onReschedule(n, Date.now() + 3_600_000)} aria-label={t('rem.snoozeNamed', { name })}>
                      <AlarmClock /> {t('rem.snooze')}
                    </Button>
                  </>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
