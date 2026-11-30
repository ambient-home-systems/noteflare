import { useEffect, useRef } from 'react'
import { BookmarkPlus, Copy, Download } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useI18n } from '@/i18n'
import { bookmarkletCode } from '@/lib/bookmarks'
import { iosShortcutUrl } from '@/lib/deployConfig'

/** How to save links from a browser, Android's share sheet and an iOS Shortcut. */
export function CaptureDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n()
  const app = new URL(import.meta.env.BASE_URL, location.origin).href
  /** What the iPhone shortcut opens, followed by the shared link (encoded). */
  const address = `${app}?bookmark=`
  const code = bookmarkletCode(app)
  const shortcut = iosShortcutUrl()
  const link = useRef<HTMLAnchorElement>(null)
  // React won't render a javascript: href (rightly, for content); this one is ours, so it's set by hand.
  useEffect(() => {
    if (open) requestAnimationFrame(() => link.current?.setAttribute('href', code))
  }, [open, code])

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('rej.copied'))
    } catch {
      toast.error(t('rej.copyFailed'))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(var(--vvh,100dvh)-2rem)] overflow-y-auto desk:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('bm.captureTitle')}</DialogTitle>
          <DialogDescription>{t('bm.captureLead')}</DialogDescription>
        </DialogHeader>

        <section className="grid gap-2">
          <h3 className="text-sm font-semibold">{t('bm.desktopTitle')}</h3>
          <p className="text-sm text-muted-foreground">{t('bm.desktopBody')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <a
              ref={link}
              onClick={(e) => (e.preventDefault(), toast(t('bm.dragHint')))}
              className="inline-flex h-9 cursor-grab items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground shadow-sm active:cursor-grabbing"
            >
              <BookmarkPlus className="size-4" /> {t('bm.bookmarkletName')}
            </a>
            <Button variant="ghost" size="sm" onClick={() => void copy(code)}>
              <Copy /> {t('bm.copyCode')}
            </Button>
          </div>
        </section>

        <section className="grid gap-2">
          <h3 className="text-sm font-semibold">{t('bm.androidTitle')}</h3>
          <p className="text-sm text-muted-foreground">{t('bm.androidBody')}</p>
        </section>

        <section className="grid gap-2">
          <h3 className="text-sm font-semibold">{t('bm.iosTitle')}</h3>
          {/* The owner made the Shortcut once and shared it (IOS_SHORTCUT_URL): one button, one line (BM-02). */}
          {shortcut && (
            <>
              <Button asChild className="w-fit">
                <a href={shortcut} target="_blank" rel="noreferrer">
                  <Download /> {t('bm.iosGet')}
                </a>
              </Button>
              <p className="text-sm text-muted-foreground">{t('bm.iosGetBody')}</p>
            </>
          )}
          <details open={!shortcut} className="group grid gap-2">
            <summary className="cursor-pointer text-sm font-medium text-link">{t('bm.iosBuild')}</summary>
            <div className="mt-2 grid gap-2">
          <ol className="grid list-decimal gap-1.5 pl-5 text-sm text-muted-foreground">
            <li>{t('bm.ios1')}</li>
            <li>{t('bm.ios2')}</li>
            <li>{t('bm.ios3')}</li>
            <li>
              {t('bm.ios4')}{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs break-all text-foreground">{address}</code>{' '}
              <button type="button" className="inline-flex items-center gap-1 align-middle text-xs font-medium text-link underline" onClick={() => void copy(address)}>
                <Copy className="size-3" /> {t('bm.copy')}
              </button>{' '}
              {t('bm.iosAfterAddress')}
            </li>
            <li>{t('bm.ios5')}</li>
          </ol>
          {/* What the finished shortcut looks like in the editor, block by block. */}
          <div className="grid gap-1.5">
            <p className="text-sm text-muted-foreground">{t('bm.iosPreview')}</p>
            <ol className="grid gap-1 rounded-xl bg-foreground/[0.04] p-2 text-sm" aria-label={t('bm.iosPreview')}>
              {[t('bm.iosRow1'), t('bm.iosRow2')].map((row) => (
                <li key={row} className="rounded-lg bg-background px-3 py-2 shadow-xs">{row}</li>
              ))}
              <li className="rounded-lg bg-background px-3 py-2 shadow-xs">
                {t('bm.iosRowText')}{' '}
                <span className="font-mono text-xs break-all text-muted-foreground">{address}</span>
                <span className="ml-0.5 rounded-md bg-link/15 px-1.5 py-0.5 text-xs font-medium text-link">{t('bm.iosToken')}</span>
              </li>
              <li className="rounded-lg bg-background px-3 py-2 shadow-xs">{t('bm.iosRow4')}</li>
            </ol>
          </div>
            </div>
          </details>
          <p className="text-sm text-muted-foreground">{t('bm.iosUse')}</p>
          <p className="text-xs text-muted-foreground">{t('bm.iosNote')}</p>
        </section>
      </DialogContent>
    </Dialog>
  )
}
