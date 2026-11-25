import { useState } from 'react'
import { Paperclip, Play, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useI18n } from '@/i18n'
import { attachmentMotion, attachmentRef, AttachmentImage } from '@/lib/attachments'
import { attachmentLines, removeAttachment } from '@/lib/attachmentLines'

/**
 * Under the text while editing: each picture or file the note refers to, in order, as a thumbnail
 * or a chip with its name and size. Remove takes out its line from the text; a picture opens larger.
 * The text itself keeps the raw reference (there's no rich editor), so this is how to see what it is.
 */
export function AttachmentStrip({ body, onChange, readOnly }: { body: string; onChange: (body: string) => void; readOnly?: boolean }) {
  const { t } = useI18n()
  const [viewing, setViewing] = useState<{ id: string; v2: boolean; name: string } | null>(null)
  const lines = attachmentLines(body)
  if (!lines.length) return null
  return (
    <section aria-label={t('att.strip')} className="mt-3 border-t pt-3">
      <h3 className="mb-2 text-xs font-medium text-muted-foreground">{t('att.strip')}</h3>
      <ul className="flex flex-wrap gap-2">
        {lines.map((line, i) => {
          const ref = attachmentRef(line.src)
          if (!ref) return null
          const name = line.name || (line.kind === 'image' ? t('att.image') : t('att.unnamed'))
          const video = line.kind === 'image' && attachmentMotion(line.src) === 'video'
          return (
            <li key={`${ref.id}-${i}`} className="group/att relative">
              {line.kind === 'image' && !video ? (
                <button
                  type="button"
                  aria-label={t('att.viewNamed', { name })}
                  onClick={() => setViewing({ id: ref.id, v2: ref.v2, name })}
                  className="block size-16 overflow-hidden rounded-lg border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring [&_img]:size-full [&_img]:object-cover"
                >
                  <AttachmentImage id={ref.id} v2={ref.v2} alt={name} />
                </button>
              ) : (
                <span className="flex h-16 max-w-56 items-center gap-2 rounded-lg border bg-surface px-3 pr-8 text-sm">
                  {video ? <Play aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <Paperclip aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
                  <span className="grid min-w-0">
                    <span className="truncate">{name}</span>
                    {line.size && <span className="text-xs text-muted-foreground">{line.size}</span>}
                  </span>
                </span>
              )}
              {!readOnly && (
                <button
                  type="button"
                  aria-label={t('att.removeNamed', { name })}
                  title={t('att.removeNamed', { name })}
                  onClick={() => onChange(removeAttachment(body, line))}
                  className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full border bg-surface text-muted-foreground shadow-card outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:size-8"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <Dialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="max-w-3xl">
          <DialogTitle className="truncate pr-8">{viewing?.name}</DialogTitle>
          <DialogDescription className="sr-only">{t('att.strip')}</DialogDescription>
          {viewing && (
            <div className="grid max-h-[70dvh] place-items-center overflow-auto [&_img]:max-h-[68dvh] [&_img]:w-auto [&_img]:max-w-full [&_img]:object-contain">
              <AttachmentImage id={viewing.id} v2={viewing.v2} alt={viewing.name} />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
