import { memo, useContext, useEffect, useSyncExternalStore, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import { Markdown, type MarkdownComponents } from '@tanstack/markdown/react'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import type { highlightCode as HighlightCode } from '@/lib/highlight'
import { AttachmentFile, AttachmentMedia, attachmentRef } from '@/lib/attachments'
import { HERE, NoteLinksContext, noteHref, parseNoteHref, type NoteRef } from '@/lib/noteLinks'
import { DIAGRAM_TAG, MARKDOWN_EXTENSIONS, MATH_BLOCK_TAG, MATH_TAG } from '@/lib/math'
import { MathBlock, MathInline } from './MathFormula'
import { DiagramTile, MermaidBlock } from './MermaidBlock'

const BASE = import.meta.env.BASE_URL

/** A link outside NoteFlare: a new tab, and a click that doesn't open the card underneath. */
const ExternalLink = (props: ComponentProps<'a'>) => <a {...props} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()} />

/**
 * A link to another note: opens it in the app, or in a new tab with a modifier key. It reads the
 * links' context itself, so when a target is trashed or loads only these few links redraw, not the
 * memoized Markdown around them or the cards that hold it.
 */
function NoteLink({ to: target, href, children }: { to: NoteRef; href?: string; children?: ReactNode }) {
  const links = useContext(NoteLinksContext)
  const { t } = useI18n()
  if (!links) return <ExternalLink href={href}>{children}</ExternalLink>
  const state = links.state(target)
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    // A card or the editor's reading mode must not act on the click as well.
    e.stopPropagation()
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return // the browser's: a new tab or window
    e.preventDefault()
    links.open(target)
  }
  return (
    <a href={BASE.slice(0, -1) + noteHref(target)} className="note-link" data-state={state} onClick={onClick}>
      {children}
      {(state === 'trash' || state === 'gone') && <span className="note-link-state">{t(state === 'trash' ? 'links.inTrash' : 'links.gone')}</span>}
    </a>
  )
}

/**
 * The syntax highlighter (≈45 KB) is fetched only when a note with a fenced code block is drawn
 * (PERF-01); until it arrives, code shows as plain text, then it's coloured.
 */
let highlighter: typeof HighlightCode | null = null
let loading: Promise<void> | null = null
const ready = new Set<() => void>()
const onHighlighter = (fn: () => void) => (ready.add(fn), () => void ready.delete(fn))
/** Fetch the highlighter now (once). Resolves when it's in, or failed (then code stays plain). */
// eslint-disable-next-line react-refresh/only-export-components -- a loader beside the component it serves
export function preloadHighlighter(): Promise<void> {
  loading ??= import('@/lib/highlight')
    .then((m) => {
      highlighter = m.highlightCode
      ready.forEach((fn) => fn())
    })
    .catch(() => {
      loading = null
    })
  return loading ?? Promise.resolve()
}
const hasCode = (source: string) => source.includes('```') || source.includes('~~~')

interface Props {
  source: string
  /** When set, checkboxes are clickable and report their index. */
  onToggleTask?: (index: number) => void
  className?: string
  /**
   * False for text that comes from outside the user's own notes (release notes from GitHub):
   * images are shown as their alt text, so rendering never contacts a third-party server,
   * links to attachments stay plain links, and formulas and diagrams stay as written.
   */
  images?: boolean
  /**
   * On a card: animated images and videos show a still frame and play while hovered, and a
   * diagram is a small tile (the board never loads Mermaid).
   */
  preview?: boolean
}

/**
 * Renders Markdown with TanStack Markdown. The library escapes raw HTML and drops
 * executable URLs (javascript:…) by default, so no extra sanitizing step is needed.
 *
 * `frontmatter` is off: left on (the library's default), a note whose first line is `---` is drawn
 * without everything up to the next `---`. A note's body is all text to show, so a leading `---`
 * is a rule like any other. src/lib/outline.ts and its test rely on the same setting.
 *
 * Formulas (`$…$`, `$$…$$`, a `math` block) and diagrams (a `mermaid` block) come from
 * src/lib/math.ts; KaTeX and Mermaid are fetched the first time one is drawn.
 */
export const NoteMarkdown = memo(function NoteMarkdown({ source, onToggleTask, className, images = true, preview = false }: Props) {
  const { t } = useI18n()
  let taskIndex = 0 // render order matches source order

  const components: MarkdownComponents = {
    a: (props: ComponentProps<'a'>) => {
      const file = images ? attachmentRef(props.href) : null
      if (file)
        return (
          <AttachmentFile id={file.id} v2={file.v2} shareable={!preview}>
            {props.children}
          </AttachmentFile>
        )
      // Text from outside the vault (images={false}) keeps every link a plain one.
      const ref = images && props.href ? parseNoteHref(props.href, HERE) : null
      if (ref) return <NoteLink to={ref} href={props.href}>{props.children}</NoteLink>
      return <ExternalLink {...props} />
    },
    input: (props: ComponentProps<'input'>) => {
      if (props.type !== 'checkbox') return <input {...props} />
      const index = taskIndex++
      return (
        <input
          type="checkbox"
          checked={!!props.checked}
          disabled={!onToggleTask}
          aria-label={props.checked ? t('card.markUndone') : t('card.markDone')}
          onClick={(e) => e.stopPropagation()}
          onChange={() => onToggleTask?.(index)}
        />
      )
    },
    img: (props: ComponentProps<'img'>) =>
      images && attachmentRef(props.src) ? (
        <AttachmentMedia src={props.src!} alt={props.alt} preview={preview} shareable={!preview} />
      ) : images ? (
        <img {...props} loading="lazy" referrerPolicy="no-referrer" draggable={false} />
      ) : props.alt ? (
        <span className="text-muted-foreground">[{props.alt}]</span>
      ) : null,
  }
  if (images) {
    components[MATH_TAG] = MathInline
    components[MATH_BLOCK_TAG] = MathBlock
    components[DIAGRAM_TAG] = preview ? DiagramTile : MermaidBlock
  }

  const code = hasCode(source)
  const hl = useSyncExternalStore(onHighlighter, () => highlighter, () => highlighter)
  useEffect(() => {
    if (code && !highlighter) void preloadHighlighter()
  }, [code])

  return (
    <div className={cn('md', className)}>
      <Markdown frontmatter={false} extensions={images ? MARKDOWN_EXTENSIONS : undefined} components={components} highlighter={code && hl ? hl : undefined}>
        {source}
      </Markdown>
    </div>
  )
})
