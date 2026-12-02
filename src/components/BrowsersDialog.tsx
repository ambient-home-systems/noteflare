import { useCallback, useEffect, useState } from 'react'
import { LogOut, MonitorSmartphone, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useI18n } from '@/i18n'
import { api, type DeviceInfo, type SessionInfo } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { shortDate } from '@/lib/time'
import { useVault } from '@/lib/vault'

/**
 * Settings → Security → Browsers (built-in sign-in, docs/LOGIN-PLAN.md): where you're signed in, with
 * Sign out and Sign out everywhere else; and the browsers trusted for your account (the passphrase
 * alone signs in there), with Forget. Browsers are named by family only: no IP address or device is kept.
 */
export function BrowsersDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n()
  const { login } = useVault()
  const builtin = login === 'builtin'
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null)
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const [s, d] = await Promise.all([builtin ? api.sessions() : Promise.resolve([]), api.devices()])
      setSessions(s)
      setDevices(d)
    } catch {
      setFailed(true)
    }
  }, [builtin])
  useEffect(() => {
    if (open) void load()
  }, [open, load])

  const run = async (action: () => Promise<void>, done: string) => {
    try {
      await action()
      toast(done)
      await load()
    } catch {
      toast.error(t('br.failed'))
    }
  }
  const others = (sessions ?? []).filter((s) => !s.current).length
  const name = (browser: string | null) => browser ?? t('br.unknown')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('br.title')}</DialogTitle>
          <DialogDescription>{t(builtin ? 'br.body' : 'br.bodyAccess')}</DialogDescription>
        </DialogHeader>
        {failed && <p role="alert" className="text-sm text-destructive">{t('br.failed')}</p>}

        {builtin && (
          <section className="grid gap-2" aria-labelledby="br-sessions">
            <h3 id="br-sessions" className="text-sm font-medium">
              {t('br.signedIn')}
            </h3>
            <ul className="grid gap-1.5">
              {(sessions ?? []).map((s) => (
                <li key={s.id} className="flex items-center gap-3 rounded-lg border px-3 py-2">
                  <MonitorSmartphone aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-sm font-medium">
                      {name(s.browser)}
                      {s.current && <span className="ml-2 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs font-normal">{t('br.thisOne')}</span>}
                    </span>
                    <span className="text-xs text-muted-foreground">{t('br.lastUsed', { date: shortDate(s.lastSeenAt) })}</span>
                  </span>
                  {!s.current && (
                    <Button variant="outline" size="sm" onClick={() => void run(() => api.endOneSession(s.id), t('br.signedOut'))}>
                      {t('nb.signOut')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {others > 0 && (
              <Button
                variant="outline"
                className="justify-self-start"
                onClick={() =>
                  void (async () => {
                    if (!(await confirm({ title: t('br.everywhereTitle'), message: t('br.everywhereBody', { n: others }), confirmLabel: t('br.everywhere') }))) return
                    await run(() => api.endOtherSessions(), t('br.everywhereDone'))
                  })()
                }
              >
                <LogOut /> {t('br.everywhere')}
              </Button>
            )}
          </section>
        )}

        <section className="grid gap-2" aria-labelledby="br-devices">
          <h3 id="br-devices" className="text-sm font-medium">
            {t('br.trusted')}
          </h3>
          <p className="text-xs text-muted-foreground">{t('br.trustedBody')}</p>
          {devices && !devices.length && <p className="text-sm text-muted-foreground">{t('br.noneTrusted')}</p>}
          <ul className="grid gap-1.5">
            {(devices ?? []).map((d) => (
              <li key={d.id} className="flex items-center gap-3 rounded-lg border px-3 py-2">
                <ShieldCheck aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-sm font-medium">
                    {name(d.browser)}
                    {d.current && <span className="ml-2 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs font-normal">{t('br.thisOne')}</span>}
                  </span>
                  <span className="text-xs text-muted-foreground">{t('br.trustedUntil', { date: shortDate(d.expiresAt) })}</span>
                </span>
                <Button variant="outline" size="sm" onClick={() => void run(() => api.forgetDevice(d.id), t('br.forgotten'))}>
                  {t('br.forget')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      </DialogContent>
    </Dialog>
  )
}
