/**
 * Picking notes in select mode. A click (or Ctrl/⌘+click, or a long press) picks or unpicks one
 * note and makes it the anchor; Shift+click picks every note from the anchor to the clicked one,
 * in the order shown, keeping what was picked already and the anchor (so a second Shift+click
 * makes the range longer or picks another from the same start).
 */
export interface Picked {
  selected: ReadonlySet<string>
  /** The note picked last, where a Shift+click's range starts. */
  anchor: string | null
}

export function pick(selected: ReadonlySet<string> | null, anchor: string | null, shown: readonly string[], id: string, range = false): Picked {
  if (range && selected && anchor && anchor !== id && selected.has(anchor)) {
    const from = shown.indexOf(anchor)
    const to = shown.indexOf(id)
    if (from >= 0 && to >= 0) return { selected: new Set([...selected, ...shown.slice(Math.min(from, to), Math.max(from, to) + 1)]), anchor }
  }
  // Not selecting yet: select mode starts with this note picked.
  const next = new Set(selected)
  if (!next.delete(id)) next.add(id)
  return { selected: next, anchor: id }
}
