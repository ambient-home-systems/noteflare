import { BellRing } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { turnOnNotifications, usePushStatus } from '@/lib/push'
import { cn } from '@/lib/utils'

/**
 * What to tell someone about how their reminders will reach them:
 * - `ask`: notifications aren't allowed yet; offer to turn them on.
 * - `blocked`: the browser blocks them; say where to allow them.
 * - `whileOpen`: allowed, but only the open app can alert (no push on the server or in this browser).
 * - `on`: pushes arrive even when NoteFlare is closed; nothing to say.
 * `whileOpen` is also true for `ask` when, once allowed, alerts would still need the app open.
 */
export function useNotifyPrompt(): { state: 'ask' | 'blocked' | 'whileOpen' | 'on'; whileOpen: boolean } {
  const { permission, serverPush, browserPush } = usePushStatus()
  // Unknown yet (still asking the server): assume push works rather than flash the "while open" line.
  const push = browserPush && serverPush !== false
  if (permission === 'unsupported') return { state: 'whileOpen', whileOpen: true }
  if (permission === 'denied') return { state: 'blocked', whileOpen: !push }
  if (permission === 'default') return { state: 'ask', whileOpen: !push }
  return push ? { state: 'on', whileOpen: false } : { state: 'whileOpen', whileOpen: true }
}

/**
 * The notice under reminders: "Turn on notifications" with a button, how to unblock them, or that
 * reminders only ring while NoteFlare is open. Renders nothing once pushes are on. For a menu, see
 * ReminderOptions, which shows the same states as menu items.
 */
export function NotifyPrompt({ className }: { className?: string }) {
  const { t } = useI18n()
  const { state, whileOpen } = useNotifyPrompt()
  if (state === 'on') return null
  return (
    <div className={cn('grid justify-items-center gap-2 text-center text-sm text-pretty text-muted-foreground', className)} role="status">
      {state === 'ask' && (
        <>
          <p>{t('rem.notifyOff')}</p>
          {/* Straight from the click: browsers show the permission prompt only for a user gesture. */}
          <Button size="sm" variant="outline" onClick={() => void turnOnNotifications()}>
            <BellRing /> {t('rem.notifyTurnOn')}
          </Button>
        </>
      )}
      {state === 'blocked' && <p>{t('rem.notifyBlocked')}</p>}
      {whileOpen && <p>{t('rem.whileOpen')}</p>}
    </div>
  )
}
