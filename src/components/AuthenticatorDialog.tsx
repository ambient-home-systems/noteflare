import { useEffect, useId, useState, type FormEvent } from 'react'
import { Copy, KeyRound, Smartphone, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { ApiError, api, apiErrorCode } from '@/lib/api'
import { WrongSecretError } from '@/lib/crypto'
import { useVault } from '@/lib/vault'
import { PassphraseInput } from './PassphraseInput'

type Qr = typeof import('@/lib/qr')

/**
 * Settings → Security → Authenticator app (built-in sign-in, docs/LOGIN-PLAN.md): a 6-digit code
 * from an app on your phone, asked when the passphrase signs in on a browser the account hasn't used.
 * Set up with a QR code (drawn in the browser) or the secret as text, and confirmed with one code
 * before it counts. Replacing or removing it needs the passphrase. Works while NoteFlare is still
 * behind Cloudflare Access, so an account is ready before the switch.
 */
export function AuthenticatorDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n()
  const { signInStatus, refreshSignInStatus, passphraseKey } = useVault()
  const enabled = !!signInStatus?.totp
  const [step, setStep] = useState<'status' | 'setup' | 'remove'>('status')
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null)
  const [lib, setLib] = useState<Qr | null>(null)
  const [code, setCode] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const codeId = useId()
  const passId = useId()

  useEffect(() => {
    if (open) void refreshSignInStatus().catch(() => {})
  }, [open, refreshSignInStatus])
  useEffect(() => {
    if (setup && !lib) void import('@/lib/qr').then(setLib)
  }, [setup, lib])

  const close = () => {
    setStep('status')
    setSetup(null)
    setCode('')
    setPass('')
    setError(null)
    onOpenChange(false)
  }

  const failed = (err: unknown) => {
    if (err instanceof WrongSecretError || apiErrorCode(err) === 'wrong_key') return setError(t('unlock.wrongPassphrase'))
    if (apiErrorCode(err) === 'invalid_code') return setError(t('totp.wrongCode'))
    setError(err instanceof TypeError || err instanceof ApiError ? t('unlock.networkError') : t('unlock.unexpectedError'))
  }

  const start = async () => {
    setBusy(true)
    setError(null)
    try {
      setSetup(await api.startTotp())
      setStep('setup')
    } catch (err) {
      failed(err)
    } finally {
      setBusy(false)
    }
  }

  const confirm = async (e: FormEvent) => {
    e.preventDefault()
    const digits = code.replace(/\s/g, '')
    if (!/^\d{6}$/.test(digits)) return setError(t('signin.enterCode'))
    if (enabled && !pass) return setError(t('unlock.enterPassphrase'))
    setBusy(true)
    setError(null)
    try {
      // Replacing one that works: the passphrase proves it's you (its sign-in key, never the passphrase).
      await api.confirmTotp(digits, enabled ? await passphraseKey(pass) : undefined)
      await refreshSignInStatus()
      toast(t('totp.done'))
      close()
    } catch (err) {
      failed(err)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (e: FormEvent) => {
    e.preventDefault()
    if (!pass) return setError(t('unlock.enterPassphrase'))
    setBusy(true)
    setError(null)
    try {
      await api.removeTotp(await passphraseKey(pass))
      await refreshSignInStatus()
      toast(t('totp.removed'))
      close()
    } catch (err) {
      failed(err)
    } finally {
      setBusy(false)
    }
  }

  const modules = setup && lib ? lib.qrModules(setup.uri) : null
  const grouped = setup?.secret.match(/.{1,4}/g)?.join(' ') ?? ''
  const passField = (
    <div className="grid gap-1.5">
      <label htmlFor={passId} className="text-sm font-medium">
        {t('rc.passphrase')}
      </label>
      <PassphraseInput id={passId} autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} />
    </div>
  )
  const errorText = error && (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  )

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('totp.title')}</DialogTitle>
          <DialogDescription>{step === 'setup' ? t('totp.scan') : t('totp.body')}</DialogDescription>
        </DialogHeader>

        {step === 'status' && (
          <div className="grid gap-4">
            <p className="flex gap-2.5 rounded-lg bg-muted px-3 py-2.5 text-sm text-muted-foreground">
              <Smartphone className="mt-0.5 size-4 shrink-0" aria-hidden />
              {enabled ? t('totp.on') : t('totp.off')}
            </p>
            {errorText}
            <DialogFooter>
              {enabled && (
                <Button type="button" variant="outline" onClick={() => (setError(null), setStep('remove'))}>
                  <Trash2 /> {t('totp.remove')}
                </Button>
              )}
              <Button type="button" aria-busy={busy || undefined} disabled={busy} onClick={() => void start()}>
                <KeyRound /> {enabled ? t('totp.again') : t('totp.setUp')}
              </Button>
            </DialogFooter>
          </div>
        )}

        {step === 'setup' && setup && (
          <form onSubmit={confirm} className="grid gap-4">
            <div className="grid place-items-center">
              {modules ? (
                <svg
                  role="img"
                  aria-label={t('totp.qr')}
                  viewBox={`0 0 ${modules.length} ${modules.length}`}
                  shapeRendering="crispEdges"
                  className="aspect-square w-full max-w-56 rounded-md"
                >
                  <rect width={modules.length} height={modules.length} fill="#fff" />
                  <path d={lib!.qrPath(modules)} fill="#000" />
                </svg>
              ) : (
                <div className="aspect-square w-full max-w-56 animate-pulse rounded-md bg-muted" />
              )}
            </div>
            <div className="grid gap-1.5">
              <p className="text-sm text-muted-foreground">{t('totp.orType')}</p>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 rounded-md bg-muted px-3 py-2 font-mono text-sm break-all">{grouped}</code>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t('totp.copy')}
                  onClick={() => void navigator.clipboard.writeText(setup.secret).then(() => toast(t('totp.copied')))}
                >
                  <Copy />
                </Button>
              </div>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor={codeId} className="text-sm font-medium">
                {t('signin.code')}
              </label>
              <Input
                id={codeId}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                className="font-mono tracking-widest"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            {enabled && passField}
            {errorText}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" aria-busy={busy || undefined} disabled={busy}>
                {t('totp.confirm')}
              </Button>
            </DialogFooter>
          </form>
        )}

        {step === 'remove' && (
          <form onSubmit={remove} className="grid gap-4">
            <p className="text-sm text-muted-foreground">{t('totp.removeBody')}</p>
            {passField}
            {errorText}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => (setError(null), setStep('status'))}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="destructive" aria-busy={busy || undefined} disabled={busy}>
                <Trash2 /> {t('totp.remove')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
