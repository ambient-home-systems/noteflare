/**
 * Drag-and-drop ordering. Notes are sorted by `position`, highest first, so moving a note
 * means giving it a position between its new neighbours; no other note has to change.
 */
interface Positioned {
  id: string
  position: number
}

/**
 * The position that puts `movedId` where `targetId` currently is in `ordered`
 * (one section of the board, already sorted for display). Moving down the list lands
 * after the target, moving up (or in from another section) lands before it.
 * Returns null when there is nothing to do.
 */
export function reorderPosition(ordered: readonly Positioned[], movedId: string, targetId: string): number | null {
  if (movedId === targetId) return null
  const to = ordered.findIndex((n) => n.id === targetId)
  if (to < 0) return null
  const from = ordered.findIndex((n) => n.id === movedId)
  const target = ordered[to]

  if (from >= 0 && from < to) {
    const after = ordered[to + 1]
    return after ? (target.position + after.position) / 2 : target.position - 1
  }
  const before = ordered[to - 1]
  return before ? (before.position + target.position) / 2 : target.position + 1
}

/** The neighbour `delta` steps away (-1 = earlier, 1 = later), for keyboard reordering. */
export function neighbourId(ordered: readonly Positioned[], id: string, delta: -1 | 1): string | null {
  const i = ordered.findIndex((n) => n.id === id)
  return i < 0 ? null : (ordered[i + delta]?.id ?? null)
}

/** Space between positions when a section is numbered afresh. */
const STEP = 1024

/**
 * The position changes that put `movedId` where `targetId` is (as reorderPosition does). Usually
 * one: the moved note's. But a position halfway between two neighbours stops existing when they
 * are too close (many moves into the same place halve the gap until no number lies between), or
 * equal (notes made in the same moment); then the note would land on a neighbour's position and
 * stay where it was. So in that case the whole section, with the note moved, is numbered afresh,
 * a step apart from its highest position down, and every note whose position changes is listed.
 * Returns null when there is nothing to do.
 */
export function reorderChanges(ordered: readonly Positioned[], movedId: string, targetId: string): { id: string; position: number }[] | null {
  const position = reorderPosition(ordered, movedId, targetId)
  if (position === null) return null
  const from = ordered.findIndex((n) => n.id === movedId)
  const to = ordered.findIndex((n) => n.id === targetId)
  // Where it lands in the list without it: after the target moving down, before it otherwise.
  const rest = ordered.filter((n) => n.id !== movedId)
  const at = rest.findIndex((n) => n.id === targetId) + (from >= 0 && from < to ? 1 : 0)
  const above = rest[at - 1]?.position ?? Infinity
  const below = rest[at]?.position ?? -Infinity
  if (Number.isFinite(position) && position < above && position > below) return [{ id: movedId, position }]

  const moved = ordered[from] ?? { id: movedId, position }
  return renumber([...rest.slice(0, at), moved, ...rest.slice(at)], movedId)
}

/** A section numbered afresh, a step apart from its highest position down: the moved note, and every other whose position changes. */
function renumber(list: readonly Positioned[], movedId: string): { id: string; position: number }[] {
  const top = Math.max(...list.map((n) => n.position).filter(Number.isFinite), 0)
  return list.flatMap((n, i) => (n.position === top - i * STEP && n.id !== movedId ? [] : [{ id: n.id, position: top - i * STEP }]))
}

/**
 * The position changes that put `moved` at index `at` of `rest`: one section of the board as
 * displayed, without the note (which may come from the other section). Dragging uses this: the
 * board shows where the note will land, and the drop keeps exactly that place. Usually one change,
 * the note's own; the whole section is numbered afresh when no position lies between its new
 * neighbours (see reorderChanges). The moved note is always in the list.
 */
export function insertChanges(rest: readonly Positioned[], moved: Positioned, at: number): { id: string; position: number }[] {
  const i = Math.max(0, Math.min(at, rest.length))
  const above = rest[i - 1]?.position
  const below = rest[i]?.position
  const position =
    above === undefined ? (below === undefined ? moved.position : below + 1) : below === undefined ? above - 1 : (above + below) / 2
  if (Number.isFinite(position) && position < (above ?? Infinity) && position > (below ?? -Infinity)) return [{ id: moved.id, position }]
  return renumber([...rest.slice(0, i), moved, ...rest.slice(i)], moved.id)
}
