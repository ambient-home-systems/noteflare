import { useId, useState, type FormEvent } from 'react'
import { Copy, Download, KeyRound, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useI18n } from '@/i18n'
import { WrongSecretError } from '@/lib/crypto'
import { useVault } from '@/lib/vault'
import { PassphraseInput } from './PassphraseInput'

/**
 * A recovery code to store: shown once, with Copy, Download .txt and "I've stored this" before you
 * can go on. Used at setup and for a new code. The code is only ever on screen, on the clipboard
 * when you copy it, and in the file you download: never in a toast, a log or storage.
 */
export function RecoveryCodeSave({ code, email, doneLabel, onDone }: { code: string; email: string | null; doneLabel: string; onDone: () => void }) {
  const { t } = useI18n()
  const [saved, setSaved] = useState(false)
  const checkId = useId()
  const download = () => {
    const blob = new Blob([t('unlock.recoveryFile', { email: email ?? '', code })], { type: 'text/plain' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = t('unlock.recoveryFileName')
    a.click()
    URL.revokeObjectURL(a.href)
  }
  return (
    <div className="grid gap-3">
      <output className="block rounded-xl border-2 border-dashed border-primary/60 bg-surface px-4 py-5 text-center font-mono text-lg tracking-wider break-all select-all">
        {code}
      </output>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => navigator.clipboard.writeText(code).then(() => toast(t('unlock.copied')))}>
          <Copy /> {t('unlock.copy')}
        </Button>
        <Button variant="outline" onClick={download}>
          <Download /> {t('unlock.download')}
        </Button>
      </div>
      <label htmlFor={checkId} className="mt-3 flex items-start gap-3 text-sm">
        <input id={checkId} type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
        {t('unlock.savedConfirm')}
      </label>
      <Button size="lg" className="mt-3 w-full" disabled={!saved} onClick={onDone}>
        {doneLabel}
      </Button>
    </div>
  )
}

/**
 * Settings → New recovery code. Your passphrase proves it's you; a new code is made and saved, the old
 * one stops working, and the new one is shown once to store, as at setup. Until it's stored, the
 * dialog can't be closed by accident (no ✕, no Escape, no click outside): the code isn't shown again.
 */
export function NewRecoveryCodeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n()
  const { email, newRecoveryCode } = useVault()
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const passId = useId()

  const close = () => {
    setPass('')
    setError(null)
    setCode(null)
    onOpenChange(false)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!pass) return setError(t('unlock.enterPassphrase'))
    setBusy(true)
    setError(null)
    try {
      const fresh = await newRecoveryCode(pass)
      setPass('')
      setCode(fresh)
    } catch (err) {
      setError(err instanceof WrongSecretError ? t('unlock.wrongPassphrase') : t('rc.failed'))
    } finally {
      setBusy(false)
    }
  }

  const holding = code !== null
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !holding && close()}>
      <DialogContent
        showClose={!holding}
        onEscapeKeyDown={(e) => holding && e.preventDefault()}
        onInteractOutside={(e) => holding && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{holding ? t('rc.savedTitle') : t('rc.title')}</DialogTitle>
          <DialogDescription>{holding ? t('rc.savedBody') : t('rc.body')}</DialogDescription>
        </DialogHeader>
        {holding ? (
          <RecoveryCodeSave
            code={code}
            email={email}
            doneLabel={t('rc.done')}
            onDone={() => {
              toast(t('rc.made'))
              close()
            }}
          />
        ) : (
          <form onSubmit={submit} className="grid gap-3">
            <p className="flex gap-2 rounded-lg bg-muted px-3 py-2.5 text-sm text-muted-foreground">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-link" aria-hidden />
              {t('rc.backups')}
            </p>
            <div className="grid gap-1.5">
              <label htmlFor={passId} className="text-sm font-medium">
                {t('rc.passphrase')}
              </label>
              <PassphraseInput id={passId} autoComplete="current-password" autoFocus value={pass} onChange={(e) => setPass(e.target.value)} />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter className="mt-2">
              <Button type="button" variant="outline" onClick={close}>
                {t('common.cancel')}
              </Button>
              <Button aria-busy={busy || undefined} type="submit" disabled={busy || !pass}>
                <KeyRound /> {busy ? t('rc.making') : t('rc.make')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
