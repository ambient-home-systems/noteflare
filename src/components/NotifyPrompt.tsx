import { BellRing, SquarePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { turnOnNotifications, usePushStatus } from '@/lib/push'
import { notifyAdvice, type NotifyAdvice } from '@/lib/notifyAdvice'
import { isIos, isStandalone, setInstallHelpOpen } from '@/lib/pwa'
import { cn } from '@/lib/utils'

/** How reminders will reach this person, and what to tell them (see `notifyAdvice`). */
export function useNotifyPrompt(): NotifyAdvice {
  const status = usePushStatus()
  return notifyAdvice({ ...status, ios: isIos(), standalone: isStandalone() })
}

/** Where to allow blocked notifications: the browser's site settings, or on an installed iPhone app, the Settings app. */
export const blockedKey = (a: NotifyAdvice) => (a.blockedIn === 'iosSettings' ? 'rem.notifyBlockedIos' : 'rem.notifyBlocked')

/**
 * The notice under reminders: "Turn on notifications" with a button, how to unblock them, or that
 * reminders only ring while NoteFlare is open (on an iPhone in Safari: add it to the Home Screen first). Renders nothing once pushes are on. For a menu, see
 * ReminderOptions, which shows the same states as menu items.
 */
export function NotifyPrompt({ className }: { className?: string }) {
  const { t } = useI18n()
  const advice = useNotifyPrompt()
  const { state, whileOpen } = advice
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
      {state === 'blocked' && <p>{t(blockedKey(advice))}</p>}
      {state === 'install' && (
        <>
          <p>{t('rem.installFirst')}</p>
          <Button size="sm" variant="outline" onClick={() => setInstallHelpOpen(true)}>
            <SquarePlus /> {t('rem.installHow')}
          </Button>
        </>
      )}
      {whileOpen && <p>{t('rem.whileOpen')}</p>}
    </div>
  )
}
