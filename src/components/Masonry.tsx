import { useLayoutEffect, useRef, type HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'
import { columnCount, GAP_REM, MIN_REM, place, type Item } from '@/lib/masonry'

/**
 * The board: cards in columns, each card in the shortest column so far (src/lib/masonry.ts), placed
 * by position in one box. The cards stay in their order in the page, so Tab and screen readers go
 * through them in order. Not CSS columns: Safari drew cards inside them blank, or not at all, as
 * they moved or the pointer went over them.
 *
 * Cards are laid out again when one changes height (a picture loads, a note is edited), when cards
 * come and go, and when the board's width changes. A child with the class `board-label` stays with
 * the card after it. `data-capped` says the columns are limited to the number of cards, for
 * src/lib/dragPreview.ts, which works out the same layout with a dragged card somewhere else.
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
      // Each card gets its own place, every time: after a reorder the same places can belong to
      // other cards (a row of pinned notes swapped round), so "nothing moved" can't be told from
      // the places alone. Writing only what changed keeps this cheap.
      kids.forEach((kid, i) => {
        const left = `${at[i].left}px`
        const top = `${at[i].top}px`
        if (kid.style.left !== left) kid.style.left = left
        if (kid.style.top !== top) kid.style.top = top
      })
      if (el.style.height !== `${height}px`) el.style.height = `${height}px`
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
    <div ref={box} className={cn('board-columns', className)} data-capped={max === undefined ? undefined : ''} {...rest}>
      <div aria-hidden data-board-sizer="" />
      {children}
    </div>
  )
}
