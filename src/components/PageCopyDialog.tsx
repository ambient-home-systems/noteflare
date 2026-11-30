import { useEffect, useState } from 'react'
import { ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useI18n } from '@/i18n'
import { useAttachments } from '@/lib/attachments'
import { hostOf } from '@/lib/bookmarks'
import { loadPageCopy } from '@/lib/bookmarkSave'
import type { Note } from '@/lib/notes'
import { useReadOnly } from '@/lib/spaces'
import { shortDate } from '@/lib/time'

/**
 * A bookmark's saved copy of its page, decrypted here and shown in a sandboxed frame: no scripts,
 * no same-origin access, nothing loaded from the site. Its links open in a new tab.
 */
export function PageCopyDialog({ bookmark, onClose, onUpdate }: { bookmark: Note | null; onClose: () => void; onUpdate: (b: Note) => Promise<void> }) {
  const { t } = useI18n()
  const dek = useAttachments()?.dek
  const readOnly = useReadOnly()
  const copy = typeof bookmark?.bookmark?.copy === 'string' ? bookmark.bookmark.copy : undefined
  const [state, setState] = useState<{ html?: string; failed?: boolean }>({})
  const [updating, setUpdating] = useState(false)

  useEffect(() => {
    setState({})
    if (!copy || !dek) return
    let live = true
    loadPageCopy(dek, copy).then(
      (html) => live && setState({ html }),
      () => live && setState({ failed: true }),
    )
    return () => {
      live = false
    }
  }, [copy, dek])

  const info = bookmark?.bookmark
  const savedAt = typeof info?.copiedAt === 'number' ? info.copiedAt : undefined
  return (
    <Dialog open={!!bookmark} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[calc(var(--vvh,100dvh)-2rem)] max-h-none flex-col gap-3 desk:max-w-3xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="truncate">{bookmark?.title || (info && hostOf(info.url))}</DialogTitle>
          <DialogDescription>{savedAt ? t('bm.copyNote', { date: shortDate(savedAt) }) : t('bm.copyNoteUndated')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          {info && (
            <Button variant="outline" size="sm" asChild>
              <a href={info.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink /> {t('bm.openOriginal')}
              </a>
            </Button>
          )}
          {bookmark && !readOnly && import.meta.env.VITE_DEMO !== '1' && (
            <Button
              variant="ghost"
              size="sm"
              disabled={updating}
              onClick={() => {
                setUpdating(true)
                void onUpdate(bookmark).finally(() => setUpdating(false))
              }}
            >
              {updating ? <Loader2 className="animate-spin" /> : <RefreshCw />} {t('bm.updateCopy')}
            </Button>
          )}
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border bg-[#fbfaf7] dark:bg-[#1c1b19]">
          {state.html ? (
            <iframe
              title={t('bm.copyTitle')}
              // No scripts, forms or same-origin access; links may open a new tab, outside the sandbox.
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              referrerPolicy="no-referrer"
              srcDoc={state.html}
              className="size-full"
            />
          ) : (
            <div className="grid size-full place-items-center text-sm text-muted-foreground">
              {state.failed ? t('bm.copyLoadFailed') : <Loader2 className="size-5 animate-spin" aria-label={t('bm.copyLoading')} />}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
