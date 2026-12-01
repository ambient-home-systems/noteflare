/**
 * Share notes through the system share sheet (Web Share API, M-12). What is shared is built by the same
 * functions as export: one note as its "Copy as Markdown" text, several notes as the Markdown files
 * "Download Markdown" writes. Nothing leaves the device except through the share sheet the person opens.
 */
import { noteFileName, noteMarkdown } from './exportNote'
import { toMarkdownFile } from './exportNotes'
import type { Note } from './noteModel'

type Nav = Pick<Navigator, 'share'> & { canShare?: Navigator['canShare'] }

/** The browser has a share sheet. Firefox on desktop and older browsers don't: Share isn't offered there. */
export const canShareNotes = (nav: Partial<Nav> | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean =>
  typeof nav?.share === 'function'

/** File names that don't repeat: "Groceries.md", "Groceries (2).md". */
function uniqueNames(names: string[], ext: string): string[] {
  const seen = new Map<string, number>()
  return names.map((base) => {
    const key = base.toLowerCase()
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    return `${n > 1 ? `${base} (${n})` : base}${ext}`
  })
}

/**
 * What to hand to `navigator.share` for these notes, in order of preference: the first one `canShare`
 * accepts is used.
 * - One note: its text (the title as a heading, then the text), as Copy as Markdown gives it.
 * - Several: one Markdown file each (with the export's frontmatter), as `.md`; then the same as `.txt`,
 *   which Chrome's share list allows where `.md` isn't; then all of them as one text, a line between notes.
 */
export function shareCandidates(notes: Note[], folderOf: (n: Note) => string[] = () => []): ShareData[] {
  if (!notes.length) return []
  if (notes.length === 1) {
    const [n] = notes
    return [{ title: n.title.trim() || undefined, text: noteMarkdown(n) }]
  }
  const bodies = notes.map((n) => toMarkdownFile(n, folderOf(n)))
  const bases = notes.map(noteFileName)
  const files = (ext: string, type: string) => uniqueNames(bases, ext).map((name, i) => new File([bodies[i]], name, { type }))
  return [{ files: files('.md', 'text/markdown') }, { files: files('.txt', 'text/plain') }, { text: notes.map(noteMarkdown).join('\n\n---\n\n') }]
}

/** The first candidate this browser can share. Without `canShare` (older Safari), text only. */
export function pickShareData(candidates: ShareData[], nav: Partial<Nav>): ShareData | null {
  for (const c of candidates) {
    if (nav.canShare) {
      if (nav.canShare(c)) return c
    } else if (!c.files) return c
  }
  return null
}

/**
 * Open the share sheet for these notes. Call it straight from the tap, before any await: Safari shares
 * only within the gesture. Resolves to 'shared', 'cancelled' (the person closed the sheet) or 'failed'.
 */
export async function shareNotes(notes: Note[], folderOf?: (n: Note) => string[], nav: Partial<Nav> = navigator): Promise<'shared' | 'cancelled' | 'failed'> {
  const data = canShareNotes(nav) ? pickShareData(shareCandidates(notes, folderOf), nav) : null
  if (!data || !nav.share) return 'failed'
  try {
    await nav.share(data)
    return 'shared'
  } catch (e) {
    return (e as { name?: string })?.name === 'AbortError' ? 'cancelled' : 'failed'
  }
}
