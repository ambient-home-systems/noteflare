import { Fragment, useLayoutEffect, useState, type RefObject } from 'react'
import { useI18n } from '@/i18n'
import { personName } from '@/lib/spaces'
import { cn } from '@/lib/utils'

/** A steady color for each person, from their address. */
export function personColor(user: string) {
  let h = 0
  for (let i = 0; i < user.length; i++) h = (h * 31 + user.charCodeAt(i)) >>> 0
  return `hsl(${h % 360} 70% 45%)`
}

/** Styles a mirror needs to lay text out exactly as the textarea does. */
const COPIED = [
  'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth',
  'borderLeftWidth', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'letterSpacing', 'lineHeight', 'textTransform',
  'textIndent', 'tabSize', 'wordSpacing', 'textAlign',
] as const

/** A hidden copy of a textarea's text, laid out exactly as the textarea lays it out. */
function mirrorOf(style: CSSStyleDeclaration) {
  const mirror = document.createElement('div')
  for (const p of COPIED) mirror.style[p] = style[p]
  Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px' })
  return mirror
}

/**
 * Where character `index` of a textarea is drawn, relative to the textarea's top left: a hidden
 * copy of its text up to there, laid out the same way, with a marker at the end.
 */
export function caretPosition(el: HTMLTextAreaElement, index: number): { top: number; left: number; height: number } {
  const style = getComputedStyle(el)
  const mirror = mirrorOf(style)
  mirror.textContent = el.value.slice(0, index)
  const mark = document.createElement('span')
  mark.textContent = el.value.slice(index, index + 1) || '.'
  mirror.appendChild(mark)
  document.body.appendChild(mirror)
  const out = { top: mark.offsetTop - el.scrollTop, left: mark.offsetLeft - el.scrollLeft, height: parseFloat(style.lineHeight) || mark.offsetHeight }
  mirror.remove()
  return out
}

export type Box = { top: number; left: number; width: number; height: number }

/**
 * The boxes each range of a textarea's text fills (one per line it runs over), relative to its top
 * left. One hidden copy of the text, measured once per range, so many matches cost one layout.
 */
export function rangesRects(el: HTMLTextAreaElement, ranges: readonly { start: number; end: number }[]): Box[][] {
  if (!ranges.length) return []
  const style = getComputedStyle(el)
  const mirror = mirrorOf(style)
  const text = document.createTextNode(el.value)
  mirror.append(text)
  document.body.appendChild(mirror)
  const box = mirror.getBoundingClientRect()
  const x = box.left + (parseFloat(style.borderLeftWidth) || 0) + el.scrollLeft
  const y = box.top + (parseFloat(style.borderTopWidth) || 0) + el.scrollTop
  const len = el.value.length
  const range = document.createRange()
  const out = ranges.map(({ start, end }) => {
    const a = Math.min(start, len)
    const b = Math.min(end, len)
    if (b <= a) return []
    range.setStart(text, a)
    range.setEnd(text, b)
    return [...range.getClientRects()].filter((r) => r.width > 0).map((r) => ({ top: r.top - y, left: r.left - x, width: r.width, height: r.height }))
  })
  mirror.remove()
  return out
}

/** The boxes text from `start` to `end` fills in a textarea (one per line it runs over), relative to its top left. */
export function rangeRects(el: HTMLTextAreaElement, start: number, end: number): Box[] {
  if (end <= start) return []
  return rangesRects(el, [{ start, end }])[0]
}

type RemoteCursor = { conn: string; user: string; at: { field: string; anchor: number; head: number } }

/**
 * Others' cursors in the note's text, drawn over the textarea with their names, and what they've
 * selected as a tinted box in their color. `self` is you: your other devices are labelled so.
 */
export function LiveCarets({ textarea, cursors, self }: { textarea: RefObject<HTMLTextAreaElement | null>; cursors: RemoteCursor[]; self?: string | null }) {
  const { t } = useI18n()
  const [spots, setSpots] = useState<{ conn: string; user: string; top: number; left: number; height: number; rects: ReturnType<typeof rangeRects> }[]>([])
  const [scrolled, setScrolled] = useState(0)
  useLayoutEffect(() => {
    const el = textarea.current
    if (!el) return
    const onScroll = () => setScrolled((n) => n + 1)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [textarea])
  useLayoutEffect(() => {
    const el = textarea.current
    if (!el) return setSpots([])
    const len = el.value.length
    setSpots(
      cursors
        .filter((c) => c.at.field === 'body')
        .map((c) => {
          const head = Math.min(c.at.head, len)
          const anchor = Math.min(c.at.anchor ?? head, len)
          return { conn: c.conn, user: c.user, ...caretPosition(el, head), rects: rangeRects(el, Math.min(anchor, head), Math.max(anchor, head)) }
        }),
    )
  }, [cursors, textarea, scrolled])
  if (!spots.length) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {spots.map((s) => (
        <Fragment key={s.conn}>
          {s.rects.map((r, i) => (
            <span key={i} className="absolute rounded-sm opacity-25" style={{ top: r.top, left: r.left, width: r.width, height: r.height, background: personColor(s.user) }} />
          ))}
          <span className="absolute" style={{ top: s.top, left: s.left, height: s.height }}>
            <span className="absolute inset-y-0 left-0 w-0.5 rounded" style={{ background: personColor(s.user) }} />
            <span
              className={cn('absolute bottom-full left-0 mb-px whitespace-nowrap rounded px-1 py-px text-[10px] font-medium text-white')}
              style={{ background: personColor(s.user) }}
            >
              {s.user === self ? t('live.device') : personName(s.user)}
            </span>
          </span>
        </Fragment>
      ))}
    </div>
  )
}
