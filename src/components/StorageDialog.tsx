import { useEffect, useState } from 'react'
import { HardDrive, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import type { StorageInfo } from '../../shared/types'

/** From this share of the free tier on, the meter warns. */
export const STORAGE_WARN_AT = 0.8

/** The upload limit, as MAX_UPLOAD_MB set it. */
const formatMb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`

/** Sizes as Cloudflare bills them: 1 GB is 10⁹ bytes. */
export function formatStorage(n: number) {
  const short = (v: number, digits: number) => (digits ? v.toFixed(digits).replace(/\.?0+$/, '') : String(Math.round(v)))
  if (n < 1e3) return `${n} B`
  if (n < 1e6) return `${short(n / 1e3, 0)} KB`
  if (n < 1e9) return `${short(n / 1e6, 1)} MB`
  return `${short(n / 1e9, 2)} GB`
}

/** How full the attachment storage is, against what Cloudflare's free tier includes. */
export function StorageDialog({ open, onOpenChange, maxUploadBytes }: { open: boolean; onOpenChange: (o: boolean) => void; maxUploadBytes: number }) {
  const { t } = useI18n()
  const [info, setInfo] = useState<StorageInfo | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!open) return
    let live = true
    setState('loading')
    api.storage().then(
      (s) => live && (setInfo(s), setState('ready')),
      () => live && setState('failed'),
    )
    return () => {
      live = false
    }
  }, [open, attempt])

  const share = info ? Math.min(1, info.bucket / info.freeTier) : 0
  const warn = share >= STORAGE_WARN_AT

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HardDrive className="size-5" aria-hidden /> {t('st.title')}
          </DialogTitle>
          <DialogDescription>{t('st.lead', { max: formatMb(maxUploadBytes) })}</DialogDescription>
        </DialogHeader>

        {state === 'failed' ? (
          <div className="grid justify-items-start gap-2 text-sm">
            <p className="text-muted-foreground">{t('st.failed')}</p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              <RefreshCw /> {t('att.retry')}
            </Button>
          </div>
        ) : (
          <div className="grid gap-3" aria-busy={state === 'loading'}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium tabular-nums">{info ? formatStorage(info.bucket) : '…'}</span>
              <span className="text-muted-foreground tabular-nums">{t('st.ofFree', { total: formatStorage(info?.freeTier ?? 10e9) })}</span>
            </div>
            <div
              className="h-2.5 overflow-hidden rounded-full bg-foreground/10"
              role="meter"
              aria-label={t('st.title')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(share * 100)}
            >
              <div
                className={cn('h-full rounded-full transition-[width] duration-500', warn ? 'bg-destructive' : 'bg-primary', state === 'loading' && 'skeleton')}
                style={{ width: `${Math.max(share * 100, info ? 1 : 0)}%` }}
              />
            </div>
            {info && (
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">{t('st.yours')}</dt>
                <dd className="text-right tabular-nums">{formatStorage(info.used)}</dd>
                <dt className="text-muted-foreground">{t('st.rest')}</dt>
                <dd className="text-right tabular-nums">{formatStorage(Math.max(0, info.bucket - info.used))}</dd>
              </dl>
            )}
            {info && info.limit !== null && <Allowance used={info.used} limit={info.limit} />}
            {warn && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{t('st.warn')}</p>}
            {info?.partial && <p className="text-xs text-muted-foreground">{t('st.partial')}</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Your own allowance, when the deployment sets one (MAX_STORAGE_MB_PER_USER). */
function Allowance({ used, limit }: { used: number; limit: number }) {
  const { t } = useI18n()
  const share = Math.min(1, used / limit)
  const near = share >= 0.9
  return (
    <div className="mt-2 grid gap-2 border-t pt-3">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{t('st.allowance')}</span>
        <span className="text-muted-foreground tabular-nums">{t('st.allowanceOf', { used: formatStorage(used), limit: formatStorage(limit) })}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-foreground/10" role="meter" aria-label={t('st.allowance')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
        <div className={cn('h-full rounded-full', near ? 'bg-destructive' : 'bg-primary')} style={{ width: `${Math.max(share * 100, 1)}%` }} />
      </div>
      {near && <p className="text-sm text-destructive">{used >= limit ? t('st.allowanceFull') : t('st.allowanceNear')}</p>}
    </div>
  )
}
