import type { ReactNode } from 'react'
import { CircleCheck, Fingerprint, HardDriveDownload, Import, MonitorSmartphone, Users, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import type { OnboardingStep } from '@/lib/onboarding'
import { cn } from '@/lib/utils'

/**
 * After first setup, where passkeys work: "Unlock faster with Face ID, Touch ID or Windows Hello", once.
 * Set up opens Passkeys; Not now puts it away for good on this device.
 */
export function PasskeyPrompt({ onSetUp, onNotNow }: { onSetUp: () => void; onNotNow: () => void }) {
  const { t } = useI18n()
  return (
    <section aria-labelledby="passkey-prompt" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-surface border bg-surface p-4 shadow-card animate-in fade-in-0 duration-300 desk:p-5">
      <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/15 text-link [&_svg]:size-5">
        <Fingerprint />
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="passkey-prompt" className="font-semibold">
          {t('start.passkeyPrompt')}
        </h2>
        <p className="text-sm text-pretty text-muted-foreground">{t('start.passkeyBody')}</p>
      </div>
      <div className="flex shrink-0 gap-2 phone:w-full phone:justify-end">
        <Button variant="ghost" onClick={onNotNow}>
          {t('start.notNow')}
        </Button>
        <Button onClick={onSetUp}>{t('start.setUp')}</Button>
      </div>
    </section>
  )
}

/**
 * "Get started", at the top of Notes after first setup: add a passkey, import notes, make a backup.
 * Each step opens what it names; done ones are ticked. ✕ hides it for good, and so does finishing.
 */
export function GettingStarted({ steps, onStep, onDismiss }: { steps: { step: OnboardingStep; done: boolean }[]; onStep: (step: OnboardingStep) => void; onDismiss: () => void }) {
  const { t } = useI18n()
  const info: Record<OnboardingStep, { icon: ReactNode; title: string; body: string }> = {
    passkey: { icon: <Fingerprint />, title: t('start.passkey'), body: t('start.passkeyBody') },
    import: { icon: <Import />, title: t('start.import'), body: t('start.importBody') },
    backup: { icon: <HardDriveDownload />, title: t('start.backup'), body: t('start.backupBody') },
    install: { icon: <MonitorSmartphone />, title: t('start.install'), body: t('start.installBody') },
    family: { icon: <Users />, title: t('start.family'), body: t('start.familyBody') },
  }
  const left = steps.filter((s) => !s.done).length
  return (
    <section aria-labelledby="getting-started" className="mb-6 rounded-surface border bg-surface p-4 shadow-card animate-in fade-in-0 duration-300 desk:p-5">
      <div className="mb-3 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="getting-started" className="font-semibold">
            {t('start.title')}
          </h2>
          <p className="text-sm text-muted-foreground">{left === 1 ? t('start.leftOne') : t('start.left', { n: left })}</p>
        </div>
        <Tooltip label={t('start.dismiss')}>
          <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-1" aria-label={t('start.dismiss')} onClick={onDismiss}>
            <X />
          </Button>
        </Tooltip>
      </div>
      <ol className="grid gap-2 desk:grid-cols-2 xl:grid-cols-4">
        {steps.map(({ step, done }) => (
          <li key={step}>
            <button
              type="button"
              disabled={done}
              onClick={() => onStep(step)}
              className={cn(
                'flex h-full w-full items-start gap-3 rounded-xl border p-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                done ? 'border-transparent bg-muted/60' : 'hover:border-foreground/20 hover:bg-accent',
              )}
            >
              <span aria-hidden className={cn('mt-0.5 grid size-5 shrink-0 place-items-center [&_svg]:size-5', done ? 'text-success' : 'text-link')}>
                {done ? <CircleCheck /> : info[step].icon}
              </span>
              <span className="grid min-w-0 gap-0.5">
                <span className={cn('text-sm font-medium', done && 'text-muted-foreground line-through decoration-foreground/30')}>
                  {info[step].title}
                  {done && <span className="sr-only"> ({t('start.done')})</span>}
                </span>
                {!done && <span className="text-xs text-pretty text-muted-foreground">{info[step].body}</span>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
