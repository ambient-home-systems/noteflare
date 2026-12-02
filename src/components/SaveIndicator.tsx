import { useEffect, useRef, useState, type ReactElement } from 'react'
import { CircleAlert, CloudCheck, CloudOff, CloudUpload, KeyRound, RefreshCw } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { dateLocale, useI18n } from '@/i18n'
import { Tooltip } from '@/components/ui/tooltip'
import type { SyncStatus } from '@/lib/notes'
import { useVault } from '@/lib/vault'

interface Props {
  status: SyncStatus
  onSignIn: () => void
  /** Ask the server for changes now. */
  onSync: () => void
}

const MINUTE = 60_000

/**
 * The sync state in words: what is happening now, or when the server last confirmed
 * everything. Shared by the header indicator and the account menu.
 */
export function useSyncLabel(status: SyncStatus): string {
  const { t } = useI18n()
  // "2 min ago" has to keep counting while nothing else re-renders.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE / 2)
    return () => window.clearInterval(timer)
  }, [])

  if (status.authExpired) return status.pending ? t('save.signInPending', { n: status.pending }) : t('save.signIn')
  if (!status.online) return status.pending ? t('save.offlinePending', { n: status.pending }) : t('save.offline')
  if (status.syncing) return t('save.syncing')
  if (status.pending) return t('save.encrypting')
  if (status.rejected.length) return t('save.notSaved', { n: status.rejected.length })
  if (status.lastSyncedAt === null) return t('save.e2e')
  const minutes = Math.floor(Math.max(0, now - status.lastSyncedAt) / MINUTE)
  if (minutes < 1) return t('save.syncedNow')
  if (minutes < 60) return t('save.syncedMin', { n: minutes })
  return t('save.syncedAt', { time: new Date(status.lastSyncedAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) })
}

/**
 * Sync state in the header. A cloud (not a lock, so it isn't mistaken for Lock now beside it)
 * with a check when everything is saved, an upload arrow that breathes while encrypting and
 * pushing, and a spark when it's done; offline and expired-session states take over when they
 * apply. Clicking it shows the details and Sync now (HDR-01).
 */
export function SaveIndicator({ status, onSignIn, onSync }: Props) {
  const { t } = useI18n()
  const { login } = useVault()
  const label = useSyncLabel(status)
  const busy = status.syncing || status.pending > 0
  const [justSaved, setJustSaved] = useState(false)
  const wasBusy = useRef(busy)

  const rejected = status.rejected.length > 0
  useEffect(() => {
    let timer: number | undefined
    // A change the server refused also stops being "busy": that is not a save.
    if (wasBusy.current && !busy && status.online && !status.authExpired && !rejected) {
      setJustSaved(true)
      timer = window.setTimeout(() => setJustSaved(false), 1800)
    } else if (busy || rejected) {
      // A new save (or a refusal) ends the "saved" moment; its timer may have been cleared already.
      setJustSaved(false)
    }
    wasBusy.current = busy
    return () => window.clearTimeout(timer)
  }, [busy, status.online, status.authExpired, rejected])

  if (status.authExpired) {
    return (
      <Tooltip label={t(login === 'builtin' ? 'save.signInHintBuiltin' : 'save.signInHint')}>
        <button
          type="button"
          onClick={onSignIn}
          className="flex h-9 min-w-9 items-center justify-center gap-2 rounded-full phone:h-11 phone:min-w-11 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 bg-flare/15 px-3 text-xs font-medium text-foreground outline-none hover:bg-flare/25 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <KeyRound className="size-4 text-flare" />
          <span className="max-md:sr-only">{t('save.signIn')}</span>
          {status.pending > 0 && <span className="tabular-nums text-muted-foreground">{status.pending}</span>}
        </button>
      </Tooltip>
    )
  }

  // The details, and Sync now: what's waiting, what the server refused, and when it last confirmed.
  const menu = (trigger: ReactElement, tip: string) => (
    <DropdownMenu>
      <Tooltip label={tip}>
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <span className="block font-medium">{label}</span>
          {!status.online && <span className="block text-xs text-muted-foreground">{t('save.offlineHint')}</span>}
          {status.pending > 0 && <span className="block text-xs text-muted-foreground">{t('save.waiting', { n: status.pending })}</span>}
          {rejected && <span className="block text-xs text-destructive">{t('save.notSaved', { n: status.rejected.length })}</span>}
          <span className="block text-xs text-muted-foreground">{t('save.e2e')}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSync} disabled={busy}>
          <RefreshCw className={busy ? 'motion-safe:animate-spin' : undefined} /> {t('save.syncNow')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  if (!status.online) {
    return menu(
        <button
          type="button"
          aria-label={label}
          aria-live="polite"
          className="flex h-9 min-w-9 items-center justify-center gap-2 rounded-full phone:h-11 phone:min-w-11 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 bg-muted px-3 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <CloudOff className="size-4" />
          <span className="max-md:sr-only">{label}</span>
          {status.pending > 0 && <span className="tabular-nums md:hidden">{status.pending}</span>}
        </button>,
      t('save.offlineHint'),
    )
  }

  return menu(
      <button
        type="button"
        aria-label={label}
        aria-live="polite"
        className="flex h-9 min-w-9 items-center justify-center gap-2 rounded-full phone:h-11 phone:min-w-11 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 px-2 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="relative grid size-5 place-items-center">
          {rejected && !busy ? (
            <CircleAlert className="size-4 text-destructive" />
          ) : busy ? (
            <CloudUpload className="breathe size-4 text-flare" />
          ) : (
            <CloudCheck className="size-4" />
          )}
          {justSaved && (
            <svg viewBox="0 0 12 12" className="glint absolute -top-1 -right-1.5 size-3 text-flare" aria-hidden>
              <path d="M6 0c.4 2.4 1.6 3.6 6 6-4.4 2.4-5.6 3.6-6 6-.4-2.4-1.6-3.6-6-6 4.4-2.4 5.6-3.6 6-6z" fill="currentColor" />
            </svg>
          )}
        </span>
        <span className="max-md:sr-only" aria-hidden>{justSaved ? t('save.saved') : label}</span>
      </button>,
    label,
  )
}
