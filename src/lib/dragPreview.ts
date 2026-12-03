import { columnCount, GAP_REM, MIN_REM, nearestSlot, type Item } from './masonry'

/** Where a dragged note would land: which section, and its place among that section's other notes. */
export interface DropPlace {
  pinned: boolean
  index: number
}

type Section = 'pinned' | 'others'

/**
 * Where the note being dragged goes when the pointer is at (x, y), in screen coordinates.
 *
 * The board's sections are the elements marked `data-reorder="pinned|others"` inside `board`: a
 * Masonry box, or the list view's column. Inside one, a label with `data-section` starts a section
 * of its own (the board with a short pinned row is one box with both labels in it). The section
 * under the pointer (or the nearest above or below) is laid out as Masonry would lay it out with
 * the card in each possible place, and the place that brings the card nearest the pointer wins
 * (src/lib/masonry.ts). So the board can show the card there while it is dragged, and what is
 * shown is what a drop keeps.
 */
export function dropPlace(board: HTMLElement, dragId: string, x: number, y: number): DropPlace | null {
  let box: HTMLElement | null = null
  let rect: DOMRect | null = null
  let away = Infinity
  for (const el of board.querySelectorAll<HTMLElement>('[data-reorder]')) {
    const r = el.getBoundingClientRect()
    const d = Math.max(r.top - y, 0, y - r.bottom)
    if (d < away) [box, rect, away] = [el, r, d]
  }
  if (!box || !rect) return null

  const masonry = box.classList.contains('board-columns')
  const kids = (Array.from(box.children) as HTMLElement[]).filter((k) => !k.hasAttribute('data-board-sizer'))
  const dragged = board.querySelector<HTMLElement>(`[data-reorder] > [data-note="${CSS.escape(dragId)}"]`)
  const rest = kids.filter((k) => k !== dragged)
  const isLabel = (k: HTMLElement) => k.classList.contains('board-label')

  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const gap = masonry ? GAP_REM * rem : parseFloat(getComputedStyle(box).rowGap) || 0
  const width = masonry ? ((box.firstElementChild as HTMLElement | null)?.offsetWidth ?? rect.width) : rect.width
  const cards = rest.filter((k) => !isLabel(k)).length + 1
  const columns = masonry ? columnCount(width, MIN_REM * rem, gap, box.hasAttribute('data-capped') ? cards : undefined) : 1
  const items: Item[] = rest.map((k) => ({ height: k.offsetHeight, space: isLabel(k) ? gap / 2 : gap, label: isLabel(k) }))

  // With labels in the box, a card goes after one of them: never above the first.
  const firstLabel = rest.findIndex(isLabel)
  const slots: number[] = []
  for (let i = firstLabel < 0 ? 0 : firstLabel + 1; i <= rest.length; i++) slots.push(i)
  // Which section each slot is in, and its place among that section's cards.
  const places = new Map<number, { section: Section; index: number }>()
  let section = box.dataset.reorder as Section
  let index = 0
  for (let i = 0; i <= rest.length; i++) {
    places.set(i, { section, index })
    const k = rest[i]
    if (!k) break
    if (!isLabel(k)) index++
    else if (k.dataset.section) [section, index] = [k.dataset.section as Section, 0]
  }
  // Where two sections share a box their edges overlap (the end of Pinned, the start of Others):
  // there the note stays in its own section, so a short drag never pins or unpins by accident.
  const own = dragged?.parentElement === box ? sectionOf(dragged) : undefined
  const prefer = own ? new Set(slots.filter((i) => places.get(i)!.section === own)) : undefined
  // Its height here, or (coming from a section with wider or narrower cards) near enough until it is shown here.
  const height = dragged?.offsetHeight ?? 96
  const slot = nearestSlot(items, { height, space: gap }, slots, width, columns, gap, { x: x - rect.left, y: y - rect.top }, prefer)
  const at = places.get(slot)
  return at ? { pinned: at.section === 'pinned', index: at.index } : null
}

/** The section a card is shown in: the nearest label before it in its box, or the box's own. */
function sectionOf(card: HTMLElement): Section {
  for (let k = card.previousElementSibling as HTMLElement | null; k; k = k.previousElementSibling as HTMLElement | null) {
    if (k.dataset.section) return k.dataset.section as Section
  }
  return card.parentElement!.dataset.reorder as Section
}

/** The two sections as the board shows them while a note is dragged: the note at the place a drop would keep. */
export function withPreview<T extends { id: string }>(pinned: T[], others: T[], id: string, place: DropPlace): { pinned: T[]; others: T[] } {
  const moved = pinned.find((n) => n.id === id) ?? others.find((n) => n.id === id)
  if (!moved) return { pinned, others }
  const next = { pinned: pinned.filter((n) => n !== moved), others: others.filter((n) => n !== moved) }
  const list = place.pinned ? next.pinned : next.others
  list.splice(Math.min(place.index, list.length), 0, moved)
  return next
}
