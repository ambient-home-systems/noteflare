import { useLayoutEffect, useState, type RefObject } from 'react'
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

/**
 * Where character `index` of a textarea is drawn, relative to the textarea's top left: a hidden
 * copy of its text up to there, laid out the same way, with a marker at the end.
 */
export function caretPosition(el: HTMLTextAreaElement, index: number): { top: number; left: number; height: number } {
  const style = getComputedStyle(el)
  const mirror = document.createElement('div')
  for (const p of COPIED) mirror.style[p] = style[p]
  Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px' })
  mirror.textContent = el.value.slice(0, index)
  const mark = document.createElement('span')
  mark.textContent = el.value.slice(index, index + 1) || '.'
  mirror.appendChild(mark)
  document.body.appendChild(mirror)
  const out = { top: mark.offsetTop - el.scrollTop, left: mark.offsetLeft - el.scrollLeft, height: parseFloat(style.lineHeight) || mark.offsetHeight }
  mirror.remove()
  return out
}

/** Others' cursors in the note's text, drawn over the textarea, with their names. */
export function LiveCarets({ textarea, cursors }: { textarea: RefObject<HTMLTextAreaElement | null>; cursors: { conn: string; user: string; at: { field: string; head: number } }[] }) {
  const [spots, setSpots] = useState<{ conn: string; user: string; top: number; left: number; height: number }[]>([])
  useLayoutEffect(() => {
    const el = textarea.current
    if (!el) return setSpots([])
    setSpots(
      cursors
        .filter((c) => c.at.field === 'body')
        .map((c) => ({ conn: c.conn, user: c.user, ...caretPosition(el, Math.min(c.at.head, el.value.length)) })),
    )
  }, [cursors, textarea])
  if (!spots.length) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {spots.map((s) => (
        <span key={s.conn} className="absolute" style={{ top: s.top, left: s.left, height: s.height }}>
          <span className="absolute inset-y-0 left-0 w-0.5 rounded" style={{ background: personColor(s.user) }} />
          <span
            className={cn('absolute bottom-full left-0 mb-px whitespace-nowrap rounded px-1 py-px text-[10px] font-medium text-white')}
            style={{ background: personColor(s.user) }}
          >
            {personName(s.user)}
          </span>
        </span>
      ))}
    </div>
  )
}
