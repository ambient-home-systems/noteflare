import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useVault } from '@/lib/vault'
import { WrongSecretError } from '@/lib/crypto'
import { useI18n } from '@/i18n'
import { MIN_PASSPHRASE, newPassphraseProblem } from '@/lib/passphrase'
import { PassphraseInput } from './PassphraseInput'

export function ChangePassphraseDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useI18n()
  const { changePassphrase } = useVault()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = () => {
    setCurrent('')
    setNext('')
    setConfirm('')
    setError(null)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!current) return setError(t('unlock.enterPassphrase'))
    const problem = newPassphraseProblem(next, confirm)
    if (problem === 'tooShort') return setError(t('unlock.newTooShort', { n: MIN_PASSPHRASE }))
    if (problem === 'mismatch') return setError(t('pw.mismatch'))
    setBusy(true)
    setError(null)
    try {
      await changePassphrase(current, next)
      toast(t('pw.changed'))
      reset()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof WrongSecretError ? t('pw.wrongCurrent') : t('pw.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset()
        onOpenChange(o)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('pw.title')}</DialogTitle>
          <DialogDescription>{t('pw.body')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <Labelled label={t('pw.current')}>
            {(id) => <PassphraseInput id={id} autoComplete="current-password" autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} />}
          </Labelled>
          <Labelled label={t('pw.new')} hint={t('unlock.passphraseHint', { n: MIN_PASSPHRASE })}>
            {(id, hintId) => <PassphraseInput id={id} aria-describedby={hintId} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}
          </Labelled>
          <Labelled label={t('pw.repeat')}>
            {(id) => <PassphraseInput id={id} autoComplete="new-password" repeatOf={next} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
          </Labelled>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="mt-2">
            <Button aria-busy={busy || undefined} type="submit" disabled={busy || !current}>
              {busy ? t('pw.changing') : t('pw.title')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A field with its label above it, and a hint under it. */
function Labelled({ label, hint, children }: { label: string; hint?: string; children: (id: string, hintId?: string) => ReactNode }) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}
