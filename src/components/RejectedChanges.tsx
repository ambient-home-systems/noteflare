import { CircleAlert, Copy, RotateCcw, SquarePen, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { confirm } from '@/lib/confirm'
import type { Note } from '@/lib/notes'
import type { RejectedChange } from '@/lib/sync/engine'

interface Props {
  rejected: RejectedChange[]
  notes: Map<string, Note>
  onOpen: (id: string) => void
  onRetry: () => void
  onUndo: (id: string) => void
}

/** How many refused changes are listed by name; the rest are counted. */
const SHOWN = 3

/**
 * Changes the server refused, or too large to save. They stay on this device until the
 * note is edited, the user tries again, or undoes the change; this keeps them in sight.
 */
export function RejectedChanges({ rejected, notes, onOpen, onRetry, onUndo }: Props) {
  const { t } = useI18n()
  if (!rejected.length) return null

  const copy = async (note: Note) => {
    try {
      await navigator.clipboard.writeText(note.title ? `${note.title}\n\n${note.body}` : note.body)
      toast.success(t('rej.copied'))
    } catch {
      toast.error(t('rej.copyFailed'))
    }
  }
  const undo = async (id: string, title: string) => {
    const message = t('rej.undoConfirm', { title: title || t('card.untitled') })
    if (await confirm({ title: t('rej.undoTitle'), message, confirmLabel: t('rej.undo'), destructive: true })) onUndo(id)
  }

  return (
    <section
      role="alert"
      aria-labelledby="rejected-title"
      className="mb-6 rounded-xl border border-destructive/40 bg-destructive/[0.06] p-4 animate-in fade-in-0 slide-in-from-top-1 duration-300"
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 id="rejected-title" className="font-medium">
            {rejected.length === 1 ? t('rej.titleOne') : t('rej.titleMany', { n: rejected.length })}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('rej.body')}</p>
        </div>
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCcw /> {t('rej.retry')}
        </Button>
      </div>

      <ul className="mt-3 grid gap-2 pl-9">
        {rejected.slice(0, SHOWN).map((r) => {
          const note = notes.get(r.id)
          const title = note?.title.trim() ?? ''
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{title || t('card.untitled')}</span>
                <span className="block text-xs text-muted-foreground">
                  {r.reason === 'too_large' ? t('rej.tooLarge') : t('rej.refused', { status: r.status ?? '?' })}
                </span>
              </span>
              <span className="flex flex-wrap gap-1">
                {note && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => onOpen(r.id)}>
                      <SquarePen /> {t('rej.open')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void copy(note)}>
                      <Copy /> {t('rej.copy')}
                    </Button>
                  </>
                )}
                <Button size="sm" variant="ghost" onClick={() => void undo(r.id, title)}>
                  <Undo2 /> {t('rej.undo')}
                </Button>
              </span>
            </li>
          )
        })}
        {rejected.length > SHOWN && <li className="text-sm text-muted-foreground">{t('rej.more', { n: rejected.length - SHOWN })}</li>}
      </ul>
    </section>
  )
}
