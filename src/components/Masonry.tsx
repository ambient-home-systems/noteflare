import { useLayoutEffect, useRef, type HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'
import { columnCount, place, type Item } from '@/lib/masonry'

/** Columns at least this wide (in rem), this far apart; a label has half the space under it. */
const MIN_REM = 15
const GAP_REM = 1

/**
 * The board: cards in columns, each card in the shortest column so far (src/lib/masonry.ts), placed
 * by position in one box. The cards stay in their order in the page, so Tab and screen readers go
 * through them in order. Not CSS columns: Safari drew cards inside them blank, or not at all, as
 * they moved or the pointer went over them.
 *
 * Cards are laid out again when one changes height (a picture loads, a note is edited), when cards
 * come and go, and when the board's width changes. A child with the class `board-label` stays with
 * the card after it.
 */
export function Masonry({ max, className, children, ...rest }: { max?: number } & HTMLAttributes<HTMLDivElement>) {
  const box = useRef<HTMLDivElement>(null)
  const maxRef = useRef(max)
  maxRef.current = max
  const relayout = useRef<() => void>(() => {})

  useLayoutEffect(() => {
    const el = box.current!
    const sizer = el.firstElementChild as HTMLElement
    const items = () => Array.from(el.children).slice(1) as HTMLElement[]
    let laid = ''
    const layout = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      const gap = GAP_REM * rem
      const width = sizer.offsetWidth
      const kids = items()
      const cols = columnCount(width, MIN_REM * rem, gap, maxRef.current)
      const colWidth = (width - gap * (cols - 1)) / cols
      // Widths first: they decide the heights.
      for (const kid of kids) if (kid.style.width !== `${colWidth}px`) kid.style.width = `${colWidth}px`
      const list: Item[] = kids.map((kid) => {
        const label = kid.classList.contains('board-label')
        return { height: kid.offsetHeight, space: label ? gap / 2 : gap, label }
      })
      const { at, height } = place(list, width, cols, gap)
      const key = `${width}|${at.map((p) => `${p.left},${p.top}`).join(';')}|${height}`
      if (key === laid) return
      laid = key
      kids.forEach((kid, i) => {
        kid.style.left = `${at[i].left}px`
        kid.style.top = `${at[i].top}px`
      })
      el.style.height = `${height}px`
    }

    relayout.current = layout
    layout()
    // A card's height changed: lay out now, before it's drawn. (The box itself isn't watched: its
    // height is set here.)
    const heights = new ResizeObserver(layout)
    for (const kid of items()) heights.observe(kid)
    // The board's width changed (the window, the sidebar): lay out at the next frame, since the
    // cards' widths change with it.
    let frame = 0
    const width = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(layout)
    })
    width.observe(sizer)
    const added = new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) if (n instanceof HTMLElement) heights.observe(n)
        for (const n of r.removedNodes) if (n instanceof HTMLElement) heights.unobserve(n)
      }
      layout()
    })
    added.observe(el, { childList: true })
    return () => {
      cancelAnimationFrame(frame)
      heights.disconnect()
      width.disconnect()
      added.disconnect()
    }
  }, [])

  // A different most-columns lays out again (the cards themselves may not change).
  useLayoutEffect(() => relayout.current(), [max])

  return (
    <div ref={box} className={cn('board-columns', className)} {...rest}>
      <div aria-hidden data-board-sizer="" />
      {children}
    </div>
  )
}
