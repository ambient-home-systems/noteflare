/**
 * A line diff, for Version history's Changes: which lines were removed and which added between
 * two texts. The common start and end are taken off first; the rest is compared with a longest
 * common subsequence, unless it is too large to compare that way (a note can be about 384 KB),
 * when the middle shows as all removed, then all added.
 */
export type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string }
export type DiffEntry = DiffLine | { kind: 'gap'; count: number }

/** Largest table (lines × lines) compared line by line. */
const MAX_CELLS = 4_000_000

export function diffLines(before: string, after: string): DiffLine[] {
  const lines = (s: string) => (s === '' ? [] : s.split('\n'))
  const a = lines(before)
  const b = lines(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const same = (lines: string[]) => lines.map((text): DiffLine => ({ kind: 'same', text }))
  const out: DiffLine[] = same(a.slice(0, start))
  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const rows = midA.length
  const cols = midB.length

  if (rows * cols > MAX_CELLS) {
    for (const text of midA) out.push({ kind: 'removed', text })
    for (const text of midB) out.push({ kind: 'added', text })
  } else if (rows || cols) {
    // lcs[i * (cols + 1) + j]: the longest common run of midA[i..] and midB[j..].
    const w = cols + 1
    const lcs = new Uint32Array((rows + 1) * w)
    for (let i = rows - 1; i >= 0; i--) {
      for (let j = cols - 1; j >= 0; j--) {
        lcs[i * w + j] = midA[i] === midB[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < rows && j < cols) {
      if (midA[i] === midB[j]) {
        out.push({ kind: 'same', text: midA[i] })
        i++
        j++
      } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) out.push({ kind: 'removed', text: midA[i++] })
      else out.push({ kind: 'added', text: midB[j++] })
    }
    while (i < rows) out.push({ kind: 'removed', text: midA[i++] })
    while (j < cols) out.push({ kind: 'added', text: midB[j++] })
  }
  return out.concat(same(a.slice(endA)))
}

/** Fold runs of unchanged lines longer than `context` on each side of a change into a gap. */
export function collapseUnchanged(lines: readonly DiffLine[], context = 3): DiffEntry[] {
  const out: DiffEntry[] = []
  let i = 0
  while (i < lines.length) {
    if (lines[i].kind !== 'same') {
      out.push(lines[i++])
      continue
    }
    let end = i
    while (end < lines.length && lines[end].kind === 'same') end++
    const keepBefore = i === 0 ? 0 : context // lines after the change above
    const keepAfter = end === lines.length ? 0 : context // lines before the change below
    const run = end - i
    if (run > keepBefore + keepAfter + 1) {
      out.push(...lines.slice(i, i + keepBefore))
      out.push({ kind: 'gap', count: run - keepBefore - keepAfter })
      out.push(...lines.slice(end - keepAfter, end))
    } else out.push(...lines.slice(i, end))
    i = end
  }
  return out
}

/** The diff of a whole note: a changed title shows as a changed first line. */
export function diffNotes(before: { title: string; body: string }, after: { title: string; body: string }): DiffLine[] {
  return diffLines(`${before.title}\n${before.body}`, `${after.title}\n${after.body}`)
}
