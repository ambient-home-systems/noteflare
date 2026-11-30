import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useI18n } from '@/i18n'
import { MAX_FORMULA } from '@/lib/math'

/**
 * Formulas in a note (docs/PLAN.md section 15). KaTeX (src/lib/mathRender.ts, with its styles and
 * fonts) is fetched the first time one is drawn; until it's in, or when it can't be fetched
 * (offline before it ever was), a formula shows as written.
 */
type RenderMath = typeof import('@/lib/mathRender').renderMath
let render: RenderMath | null = null
let loading: Promise<void> | null = null
const ready = new Set<() => void>()
const onReady = (fn: () => void) => (ready.add(fn), () => void ready.delete(fn))

/** Fetch KaTeX now (once). A failure is tried again by the next formula drawn. */
// eslint-disable-next-line react-refresh/only-export-components -- a loader beside the component it serves
export function preloadMath(): Promise<void> {
  loading ??= import('@/lib/mathRender')
    .then((m) => {
      render = m.renderMath
      ready.forEach((fn) => fn())
    })
    .catch(() => {
      loading = null
    })
  return loading ?? Promise.resolve()
}

type Drawn = { html: string } | { error: string } | null

function useFormula(tex: string, display: boolean): Drawn {
  const { t } = useI18n()
  const fn = useSyncExternalStore(onReady, () => render, () => render)
  useEffect(() => {
    if (!render) void preloadMath()
  }, [])
  return useMemo(() => {
    if (tex.length > MAX_FORMULA) return { error: t('math.tooLong') }
    if (!fn) return null
    try {
      return { html: fn(tex, display) }
    } catch (err) {
      // KaTeX's reason, without its "KaTeX parse error: " prefix.
      const reason = (err instanceof Error ? err.message : String(err)).replace(/^KaTeX parse error:\s*/, '')
      return { error: t('math.invalid', { reason }) }
    }
  }, [fn, tex, display, t])
}

interface Props {
  'data-tex'?: string
  'data-display'?: string
}

/** `$…$` in a line (or `$$…$$` with text around it). */
export function MathInline(props: Props) {
  const tex = props['data-tex'] ?? ''
  const display = props['data-display'] !== undefined
  const drawn = useFormula(tex, false)
  const written = display ? `$$${tex}$$` : `$${tex}$`
  // data-tex: a tap on it starts editing at its source (NoteEditor).
  if (drawn && 'html' in drawn) return <span className="math" data-drawn data-tex={tex} dangerouslySetInnerHTML={{ __html: drawn.html }} />
  return (
    <code className={drawn ? 'math-error' : undefined} title={drawn?.error}>
      {written}
    </code>
  )
}

/** `$$…$$` as a paragraph of its own, or a fenced `math` block. */
export function MathBlock(props: Props) {
  const tex = props['data-tex'] ?? ''
  const drawn = useFormula(tex, true)
  if (drawn && 'html' in drawn) return <div className="math-block" data-drawn data-tex={tex} dangerouslySetInnerHTML={{ __html: drawn.html }} />
  return (
    <div className="drawn-fallback">
      {drawn && <p className="drawn-error">{drawn.error}</p>}
      <pre>
        <code>{tex}</code>
      </pre>
    </div>
  )
}
