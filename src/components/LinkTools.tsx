import { useEffect, useState } from 'react'
import { Download, KeyRound, QrCode } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { useI18n } from '@/i18n'
import { downloadFile } from '@/lib/exportNotes'

/**
 * What a share dialog or Shared links offers beside a link (docs/PLAN.md section 19): its QR code and,
 * for a password link the owner still has the password of, "Copy link and password".
 */
export function LinkTools({ url, password, name, compact = false }: { url: string; password?: string; name?: string; compact?: boolean }) {
  const { t } = useI18n()
  const look = compact ? ({ variant: 'ghost', size: 'icon-sm' } as const) : ({ variant: 'outline', size: 'icon' } as const)
  const [qr, setQr] = useState(false)
  const copyBoth = async () => {
    try {
      await navigator.clipboard.writeText(`${url}\n${t('share.passwordLine', { password: password! })}`)
      toast(t('share.copiedBoth'))
    } catch {
      toast.error(t('share.copyFailed'))
    }
  }
  return (
    <>
      {password && (
        <Button {...look} aria-label={t('share.copyBoth')} title={t('share.copyBoth')} onClick={() => void copyBoth()}>
          <KeyRound />
        </Button>
      )}
      <Button {...look} aria-label={t('share.qr')} title={t('share.qr')} aria-haspopup="dialog" onClick={() => setQr(true)}>
        <QrCode />
      </Button>
      <QrDialog open={qr} onOpenChange={setQr} url={url} keyed={url.includes('#')} name={name} />
    </>
  )
}

type Qr = typeof import('@/lib/qr')

/** The link as a QR code, black on white, with Download (PNG). */
function QrDialog({ open, onOpenChange, url, keyed, name }: { open: boolean; onOpenChange: (o: boolean) => void; url: string; keyed: boolean; name?: string }) {
  const { t } = useI18n()
  const [lib, setLib] = useState<Qr | null>(null)
  useEffect(() => {
    if (open && !lib) void import('@/lib/qr').then(setLib)
  }, [open, lib])
  const modules = open && lib ? lib.qrModules(url) : null
  const save = async () => {
    if (!lib || !modules) return
    downloadFile(`${(name || 'noteflare-link').replace(/[\\/:*?"<>|]/g, '-').slice(0, 60)} QR.png`, await lib.qrPng(modules), 'image/png')
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Clicks and keys stay in here: they mustn't reach the share dialog or the note around it. */}
      <DialogContent className="max-w-sm gap-3" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <DialogTitle>{t('share.qrTitle')}</DialogTitle>
        <DialogDescription>{keyed ? t('share.qrKeyed') : t('share.qrPassword')}</DialogDescription>
        <div className="grid place-items-center">
          {modules ? (
            <svg
              role="img"
              aria-label={t('share.qrTitle')}
              viewBox={`0 0 ${modules.length} ${modules.length}`}
              shapeRendering="crispEdges"
              className="aspect-square w-full max-w-72 rounded-md"
            >
              <rect width={modules.length} height={modules.length} fill="#fff" />
              <path d={lib!.qrPath(modules)} fill="#000" />
            </svg>
          ) : (
            <div className="aspect-square w-full max-w-72 animate-pulse rounded-md bg-muted" />
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={!modules} onClick={() => void save()}>
            <Download /> {t('share.qrDownload')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
