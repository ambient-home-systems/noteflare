import { useEffect, useId, useState, type FormEvent } from 'react'
import { Fingerprint, Lock, LockOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useI18n } from '@/i18n'
import { WrongSecretError } from '@/lib/crypto'
import { PasskeyCancelledError } from '@/lib/passkeys'
import { useVault } from '@/lib/vault'
import { PassphraseInput } from './PassphraseInput'

/**
 * Prove it's you again to open Protected: your passphrase, or one of your passkeys. Nothing in
 * Protected is fetched or decrypted before this succeeds.
 */
export function ProtectedUnlockDialog({ open, onOpenChange, onOpened }: { open: boolean; onOpenChange: (open: boolean) => void; onOpened: () => void }) {
  const { t } = useI18n()
  const ids = useId()
  const { verify, passkeys, passkeySupport, offline } = useVault()
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canPasskey = passkeySupport && passkeys.length > 0

  useEffect(() => {
    if (open) return
    setPass('')
    setError(null)
  }, [open])

  const attempt = async (passphrase?: string) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await verify(passphrase)
      setPass('')
      onOpened()
    } catch (err) {
      if (err instanceof PasskeyCancelledError) return
      setError(err instanceof WrongSecretError ? t(passphrase === undefined ? 'pr.wrongPasskey' : 'pr.wrongPassphrase') : offline ? t('pr.offline') : t('pr.failed'))
    } finally {
      setBusy(false)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (pass) void attempt(pass)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="size-5" aria-hidden /> {t('pr.openTitle')}
          </DialogTitle>
          <DialogDescription>{t('pr.openLead')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-3">
          <label htmlFor={`${ids}-pass`} className="sr-only">
            {t('pr.passphrase')}
          </label>
          <PassphraseInput
            id={`${ids}-pass`}
            autoFocus
            autoComplete="current-password"
            placeholder={t('pr.passphrase')}
            value={pass}
            aria-invalid={!!error || undefined}
            onChange={(e) => (setPass(e.target.value), setError(null))}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button aria-busy={busy || undefined} type="submit" disabled={!pass || busy}>
            <LockOpen /> {busy ? t('pr.checking') : t('pr.open')}
          </Button>
          {canPasskey && (
            <>
              <p className="text-center text-xs text-muted-foreground">{t('pr.or')}</p>
              <Button type="button" variant="outline" disabled={busy} onClick={() => void attempt()}>
                <Fingerprint /> {t('pr.usePasskey')}
              </Button>
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** The top of the board in Protected: what it is, and the way to lock it now. */
export function ProtectedBanner({ onLock }: { onLock: () => void }) {
  const { t } = useI18n()
  return (
    <div className="mb-6 flex items-center gap-3 rounded-surface border bg-surface px-4 py-3 shadow-card animate-in fade-in-0 duration-200">
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/[0.08] [&_svg]:size-4.5">
        <LockOpen />
      </span>
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-semibold">{t('pr.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('pr.bannerLead')}</p>
      </div>
      <Button variant="outline" size="sm" onClick={onLock}>
        <Lock /> <span className="max-sm:sr-only">{t('pr.lockNow')}</span>
      </Button>
    </div>
  )
}
