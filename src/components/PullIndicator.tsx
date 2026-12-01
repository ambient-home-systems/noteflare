import { RefreshCw } from 'lucide-react'
import { useI18n } from '@/i18n'
import { prefersReducedMotion } from '@/lib/motion'
import { PULL_THRESHOLD, pullPhase } from '@/lib/pullToSync'
import { cn } from '@/lib/utils'

/**
 * What pull to sync shows under the header (M-16): "Pull to sync", then "Release to sync" once letting
 * go would sync, then "Syncing…". It comes down with the finger and its arrow turns; with reduced
 * motion it just appears, still, and doesn't spin.
 */
export function PullIndicator({ distance, syncing }: { distance: number; syncing: boolean }) {
  const { t } = useI18n()
  const phase = syncing ? 'syncing' : pullPhase(distance)
  const still = prefersReducedMotion()
  const progress = syncing ? 1 : Math.min(1, distance / PULL_THRESHOLD)
  const label = phase === 'syncing' ? t('pull.syncing') : phase === 'release' ? t('pull.release') : t('pull.pull')
  return (
    <div className="pointer-events-none absolute inset-x-0 top-full flex justify-center" role="status" aria-live="polite">
      {phase !== 'idle' && (
        <div
          data-pull={phase}
          className={cn(
            'mt-2 flex items-center gap-2 rounded-full border bg-background px-3 py-1.5 text-sm font-medium shadow-md',
            phase === 'pull' && 'text-muted-foreground',
            !still && !syncing && 'transition-none',
            !still && syncing && 'transition-transform duration-200',
          )}
          style={still ? undefined : { transform: `translateY(${Math.round((progress - 1) * 24)}px)`, opacity: Math.max(0.3, progress) }}
        >
          <RefreshCw
            aria-hidden
            className={cn('size-4', syncing && !still && 'animate-spin')}
            style={still || syncing ? undefined : { transform: `rotate(${Math.round(progress * 270)}deg)` }}
          />
          {label}
        </div>
      )}
    </div>
  )
}
