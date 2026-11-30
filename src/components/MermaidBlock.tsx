import { useEffect, useState } from 'react'
import { Workflow } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useDarkMode } from '@/hooks/useDarkMode'
import { cachedDiagram, DiagramError, drawDiagram, type Drawing } from '@/lib/mermaid'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

interface Props {
  'data-source'?: string
}

type State = { drawing: Drawing } | { error: DiagramError } | null

/**
 * A fenced `mermaid` block in a note open to read (docs/PLAN.md section 15): drawn as a picture,
 * in the note's light or dark. Until Mermaid is in, and when it can't be, it shows its source; a
 * diagram that can't be drawn shows the reason too. A click opens it large.
 */
export function MermaidBlock(props: Props) {
  const source = props['data-source'] ?? ''
  const { t } = useI18n()
  const dark = useDarkMode()
  const [state, setState] = useState<{ key: string; value: State }>(() => {
    const hit = cachedDiagram(source, dark)
    return { key: `${dark}${source}`, value: hit && { drawing: hit } }
  })
  const [open, setOpen] = useState(false)
  const key = `${dark}${source}`
  // A new source or theme: what was drawn for the old one is kept on screen until the new one is in.
  const current = state.key === key ? state.value : (state.value && 'drawing' in state.value ? state.value : null)

  useEffect(() => {
    let live = true
    drawDiagram(source, dark).then(
      (drawing) => live && setState({ key, value: { drawing } }),
      (err: unknown) => live && setState({ key, value: { error: err instanceof DiagramError ? err : new DiagramError('invalid', String(err)) } }),
    )
    return () => {
      live = false
    }
  }, [source, dark, key])

  if (current && 'drawing' in current) {
    const { drawing } = current
    return (
      // The dialog is portalled, but React passes its events up through here: a click or Esc in it
      // must not reach the note around (start editing, close the note).
      <div className="diagram" data-drawn onClick={(e) => e.stopPropagation()} onKeyDown={(e) => open && e.stopPropagation()}>
        <button type="button" onClick={() => setOpen(true)} aria-label={t('diagram.open')} title={t('diagram.open')}>
          <img src={drawing.url} alt={t('diagram.name')} width={drawing.width} height={drawing.height} draggable={false} />
        </button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-w-[min(96vw,80rem)] gap-3 p-4">
            <DialogTitle className="text-base">{t('diagram.name')}</DialogTitle>
            <div className="grid min-h-40 place-items-center overflow-auto">
              <img src={drawing.url} alt={t('diagram.name')} width={drawing.width} height={drawing.height} className="h-auto max-h-[75dvh] w-full object-contain" />
            </div>
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">{t('diagram.source')}</summary>
              <pre className="mt-2 max-h-60 overflow-auto rounded-md bg-foreground/[0.07] p-3 font-mono text-[0.8125rem] whitespace-pre">{source}</pre>
            </details>
          </DialogContent>
        </Dialog>
      </div>
    )
  }

  const error = current && 'error' in current ? current.error : null
  return (
    <div className="drawn-fallback" aria-busy={!current}>
      {error && <p className={error.reason === 'unavailable' ? 'drawn-note' : 'drawn-error'}>{reasonText(error, t)}</p>}
      <pre>
        <code>{source}</code>
      </pre>
    </div>
  )
}

function reasonText(error: DiagramError, t: ReturnType<typeof useI18n>['t']): string {
  switch (error.reason) {
    case 'tooLarge':
      return t('diagram.tooLarge')
    case 'timeout':
      return t('diagram.timeout')
    case 'unavailable':
      return t('diagram.unavailable')
    default:
      return t('diagram.invalid', { reason: error.message })
  }
}

/** A diagram on a card: a small tile. The board never loads Mermaid. */
export function DiagramTile() {
  const { t } = useI18n()
  return (
    <div className="diagram-tile" data-drawn>
      <Workflow className="size-4" aria-hidden />
      {t('diagram.name')}
    </div>
  )
}
