/**
 * The board's columns (src/components/Masonry.tsx): where each card goes.
 *
 * Cards are placed in their order, each in the column that is shortest so far (the leftmost when
 * two tie), so the board reads across and down and stays balanced. A label ("Pinned", "Others") is
 * kept with the card after it. Pure arithmetic, so it's tested without a browser.
 */

/** Columns at least this wide (in rem), this far apart; a label has half the space under it. */
export const MIN_REM = 15
export const GAP_REM = 1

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
    if (!items[i - 1]?.label) col = shortest(tops)
    at.push({ left: col * (colWidth + gap), top: tops[col] })
    tops[col] += item.height + item.space
    last[col] = item.space
  })
  const height = items.length ? Math.max(...tops.map((t, c) => (t ? t - last[c] : 0))) : 0
  return { columns: cols, width: colWidth, at, height }
}

/** The shortest column so far, the leftmost when two tie (within half a pixel). */
function shortest(tops: number[]): number {
  let col = 0
  for (let c = 1; c < tops.length; c++) if (tops[c] < tops[col] - 0.5) col = c
  return col
}

/**
 * Where a dragged card goes: the place in the order, of those in `slots`, that puts the card
 * nearest the pointer. `rest` is the board without the card, and slot `i` puts it before `rest[i]`
 * (`rest.length`: at the end). Each column takes the next card at its foot, so a card's place
 * depends only on the cards before it: one pass finds where the card would be drawn in every slot.
 * The answer depends on the pointer alone, not on where the card is shown now, so the card can
 * follow the pointer as it is dragged without ever jumping back and forth.
 * Of two places as near (the pointer inside both), one in `prefer` wins, then the one whose middle
 * is nearer. Returns -1 when there are no slots.
 */
export function nearestSlot(
  rest: Item[],
  dragged: Item,
  slots: readonly number[],
  width: number,
  columns: number,
  gap: number,
  point: { x: number; y: number },
  prefer?: ReadonlySet<number>,
): number {
  const cols = Math.max(1, columns)
  const colWidth = Math.max(0, (width - gap * (cols - 1)) / cols)
  const allowed = new Set(slots)
  const tops = new Array<number>(cols).fill(0)
  let col = 0
  let best = -1
  let bestEdge = Infinity
  let bestCentre = Infinity
  let bestPreferred = false
  for (let i = 0; i <= rest.length; i++) {
    const follows = !!rest[i - 1]?.label
    if (allowed.has(i)) {
      const c = follows ? col : shortest(tops)
      const left = c * (colWidth + gap)
      const top = tops[c]
      // How far the pointer is from the card (0 inside it), then from its middle.
      const dx = Math.max(left - point.x, 0, point.x - (left + colWidth))
      const dy = Math.max(top - point.y, 0, point.y - (top + dragged.height))
      const edge = Math.hypot(dx, dy)
      const centre = Math.hypot(left + colWidth / 2 - point.x, top + dragged.height / 2 - point.y)
      const preferred = !!prefer?.has(i)
      const tie = edge < bestEdge + 0.5
      if (edge < bestEdge - 0.5 || (tie && preferred && !bestPreferred) || (tie && preferred === bestPreferred && centre < bestCentre)) {
        best = i
        bestEdge = Math.min(edge, bestEdge)
        bestCentre = centre
        bestPreferred = preferred
      }
    }
    const item = rest[i]
    if (!item) break
    if (!follows) col = shortest(tops)
    tops[col] += item.height + item.space
  }
  return best
}
