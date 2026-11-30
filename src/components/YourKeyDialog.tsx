import { Copy, KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useIdentity } from '@/lib/identity'
import { useI18n } from '@/i18n'

/**
 * Your identity key's fingerprint. People you share notebooks with see the same fingerprint for
 * you; comparing them in person or on a call shows that no one handed out a different key.
 */
export function YourKeyDialog({ open, onOpenChange, email }: { open: boolean; onOpenChange: (open: boolean) => void; email: string | null }) {
  const { t } = useI18n()
  const identity = useIdentity()

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast(t('key.copied'))
    } catch {
      /* it stays selectable */
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="desk:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-5" aria-hidden /> {t('key.title')}
          </DialogTitle>
          <DialogDescription>{t('key.lead')}</DialogDescription>
        </DialogHeader>
        {identity.status === 'ready' ? (
          <div className="grid gap-3">
            <div className="rounded-xl bg-foreground/[0.05] px-4 py-3">
              <p className="text-xs text-muted-foreground">{email}</p>
              <p className="mt-1 grid grid-cols-4 gap-x-3 gap-y-1 font-mono text-lg font-medium tracking-wider select-all" aria-label={t('key.fingerprint')}>
                {identity.fingerprint.split(' ').map((g, i) => (
                  <span key={i}>{g}</span>
                ))}
              </p>
            </div>
            <p className="text-sm text-muted-foreground">{t('key.how')}</p>
            <div>
              <Button variant="outline" size="sm" onClick={() => void copy(identity.fingerprint)}>
                <Copy /> {t('key.copy')}
              </Button>
            </div>
          </div>
        ) : identity.status === 'loading' ? (
          <div className="skeleton skeleton-flat h-20 rounded-xl" aria-busy />
        ) : (
          <p className="text-sm text-muted-foreground">{identity.reason === 'offline' ? t('key.offline') : t('key.failed')}</p>
        )}
      </DialogContent>
    </Dialog>
  )
}
