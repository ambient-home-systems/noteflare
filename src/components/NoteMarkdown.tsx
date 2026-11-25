import { memo, useEffect, useSyncExternalStore, type ComponentProps } from 'react'
import { Markdown, type MarkdownComponents } from '@tanstack/markdown/react'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import type { highlightCode as HighlightCode } from '@/lib/highlight'
import { AttachmentFile, AttachmentMedia, attachmentRef } from '@/lib/attachments'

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
   * and links to attachments stay plain links.
   */
  images?: boolean
  /** On a card: animated images and videos show a still frame and play while hovered. */
  preview?: boolean
}

/**
 * Renders Markdown with TanStack Markdown. The library escapes raw HTML and drops
 * executable URLs (javascript:…) by default, so no extra sanitizing step is needed.
 */
export const NoteMarkdown = memo(function NoteMarkdown({ source, onToggleTask, className, images = true, preview = false }: Props) {
  const { t } = useI18n()
  let taskIndex = 0 // render order matches source order

  const components: MarkdownComponents = {
    a: (props: ComponentProps<'a'>) => {
      const file = images ? attachmentRef(props.href) : null
      return file ? (
        <AttachmentFile id={file.id} v2={file.v2} shareable={!preview}>
          {props.children}
        </AttachmentFile>
      ) : (
        <a {...props} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()} />
      )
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

  const code = hasCode(source)
  const hl = useSyncExternalStore(onHighlighter, () => highlighter, () => highlighter)
  useEffect(() => {
    if (code && !highlighter) void preloadHighlighter()
  }, [code])

  return (
    <div className={cn('md', className)}>
      <Markdown components={components} highlighter={code && hl ? hl : undefined}>
        {source}
      </Markdown>
    </div>
  )
})
