import { useEffect, useRef, useState, type RefObject } from 'react'
import { ChevronRight } from 'lucide-react'
import { useI18n } from '@/i18n'
import { alignHeadings, type Heading, type OutlineRow } from '@/lib/outline'
import { cn } from '@/lib/utils'

/*
 * Contents in the editor (docs/PLAN.md section 11): the parts that touch the page. The headings
 * themselves come from src/lib/outline.ts, which stays free of the DOM.
 */

/** The top-level headings drawn in reading mode, inside `text` (the wrapper around NoteMarkdown). */
const drawn = (text: HTMLElement | null) => (text ? Array.from(text.querySelectorAll<HTMLElement>(':scope > .md > :is(h1, h2, h3, h4, h5, h6)')) : [])
const described = (nodes: HTMLElement[]) => nodes.map((n) => ({ level: Number(n.tagName[1]), text: n.textContent ?? '' }))

/** The element a heading is drawn as in reading mode, or null. */
export function drawnHeading(text: HTMLElement | null, headings: readonly Heading[], heading: Heading): HTMLElement | null {
  const nodes = drawn(text)
  const at = alignHeadings(headings, described(nodes))[heading.index]
  return at === undefined || at < 0 ? null : nodes[at]
}

/** A heading this close below the top of the text counts as the one being read. */
const READ_LINE = 24

/**
 * The section being read: the index of the last heading at or above the top of the text (the last
 * one once the text is scrolled to its end), or null above the first. `hold` marks a heading at
 * once and keeps it marked until the person scrolls again, so a smooth scroll doesn't run the mark
 * through every section on its way.
 */
export function useSectionInView({
  enabled,
  scroller,
  text,
  headings,
}: {
  enabled: boolean
  scroller: RefObject<HTMLElement | null>
  text: RefObject<HTMLElement | null>
  headings: readonly Heading[]
}): { active: number | null; hold: (index: number) => void } {
  const [active, setActive] = useState<number | null>(null)
  const held = useRef(false)

  useEffect(() => {
    const box = scroller.current
    if (!enabled || !box) {
      setActive(null)
      return
    }
    held.current = false
    const measure = () => {
      if (held.current) return
      if (box.scrollHeight <= box.clientHeight + 1) return setActive(null)
      const nodes = drawn(text.current)
      const at = alignHeadings(headings, described(nodes))
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) {
        const last = [...headings].reverse().find((h) => at[h.index] >= 0)
        return setActive(last ? last.index : null)
      }
      const line = box.getBoundingClientRect().top + READ_LINE
      let found: number | null = null
      for (const h of headings) {
        const node = nodes[at[h.index]]
        if (!node) continue
        if (node.getBoundingClientRect().top > line) break
        found = h.index
      }
      setActive(found)
    }
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    }
    // The person scrolls on their own again: the mark follows the text once more.
    const release = () => {
      if (!held.current) return
      held.current = false
      schedule()
    }
    measure()
    box.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const released = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const
    for (const type of released) box.addEventListener(type, release, { passive: true })
    // Pictures and highlighted code change heights after the first paint.
    const observer = typeof ResizeObserver === 'undefined' || !text.current ? null : new ResizeObserver(schedule)
    if (observer && text.current) observer.observe(text.current)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      box.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      for (const type of released) box.removeEventListener(type, release)
      observer?.disconnect()
    }
  }, [enabled, headings, scroller, text])

  const hold = (index: number) => {
    held.current = true
    setActive(index)
  }
  return { active: enabled ? active : null, hold }
}

/** Contents: a note's headings, indented by nesting, with branches that fold. Used by the column and the sheet. */
export function NoteOutline({
  id,
  rows,
  marked,
  onPick,
  onToggle,
  className,
}: {
  id?: string
  rows: OutlineRow[]
  /** The key of the row to mark as the section being read. */
  marked: string | null
  onPick: (heading: Heading) => void
  onToggle: (key: string) => void
  className?: string
}) {
  const { t } = useI18n()
  const list = useRef<HTMLUListElement>(null)
  // The marked row stays in view inside the list as the reading moves on.
  useEffect(() => {
    if (marked) list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }, [marked])
  return (
    <nav aria-label={t('outline.contents')} id={id} className={className}>
      <ul ref={list} className="grid gap-px">
        {rows.map((row) => {
          const current = row.key === marked
          return (
            <li key={row.key} className="flex items-start" style={{ paddingInlineStart: row.depth * 12 }}>
              {row.parent ? (
                <button
                  type="button"
                  className="grid size-7 shrink-0 place-items-center rounded-control text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:size-11"
                  aria-expanded={!row.folded}
                  aria-label={t('outline.under', { title: row.heading.text })}
                  onClick={() => onToggle(row.key)}
                >
                  <ChevronRight className={cn('size-3.5 transition-transform duration-150 motion-reduce:transition-none', !row.folded && 'rotate-90')} aria-hidden />
                </button>
              ) : (
                <span className="size-7 shrink-0 [@media(pointer:coarse)]:w-11" aria-hidden />
              )}
              <button
                type="button"
                title={row.heading.text}
                aria-current={current ? 'location' : undefined}
                className={cn(
                  'min-h-7 min-w-0 flex-1 rounded-control px-1 py-1 text-left text-sm leading-snug outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11',
                  current ? 'bg-foreground/[0.06] font-medium text-foreground' : 'text-foreground/80 hover:text-foreground',
                )}
                onClick={() => onPick(row.heading)}
              >
                <span className="line-clamp-2 [overflow-wrap:anywhere]">{row.heading.text}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
