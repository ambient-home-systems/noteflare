/**
 * The board's columns (src/components/Masonry.tsx): where each card goes.
 *
 * Cards are placed in their order, each in the column that is shortest so far (the leftmost when
 * two tie), so the board reads across and down and stays balanced. A label ("Pinned", "Others") is
 * kept with the card after it. Pure arithmetic, so it's tested without a browser.
 */

/** How many columns fit: each at least `min` wide, `gap` between them, no more than `max`. */
export function columnCount(width: number, min: number, gap: number, max = Infinity): number {
  const fit = Math.floor((width + gap) / (min + gap))
  return Math.max(1, Math.min(fit, Math.max(1, max)))
}

export interface Item {
  height: number
  /** Space under it, before the next item in its column. */
  space: number
  /** A label: goes in the same column as the item after it. */
  label?: boolean
}

export interface Placement {
  columns: number
  width: number
  /** Each item's position, in order. */
  at: { left: number; top: number }[]
  /** The tallest column, without the space under its last item. */
  height: number
}

/** Place `items` in `columns` columns over `width`, `gap` apart. */
export function place(items: Item[], width: number, columns: number, gap: number): Placement {
  const cols = Math.max(1, columns)
  const colWidth = Math.max(0, (width - gap * (cols - 1)) / cols)
  const tops = new Array<number>(cols).fill(0)
  const last = new Array<number>(cols).fill(0)
  const at: Placement['at'] = []
  let col = 0
  items.forEach((item, i) => {
    // A label picks the column; the item after it follows it there.
    if (!items[i - 1]?.label) {
      col = 0
      for (let c = 1; c < cols; c++) if (tops[c] < tops[col] - 0.5) col = c
    }
    at.push({ left: col * (colWidth + gap), top: tops[col] })
    tops[col] += item.height + item.space
    last[col] = item.space
  })
  const height = items.length ? Math.max(...tops.map((t, c) => (t ? t - last[c] : 0))) : 0
  return { columns: cols, width: colWidth, at, height }
}
