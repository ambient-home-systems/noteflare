/**
 * The board's Filter menu (docs/PLAN.md section 14): a color, no label, unticked checkboxes,
 * attachments. They combine with each other and with the folder, label and search, and go in the
 * address (`?color=sage&has=tasks,files&nolabel=1`, see src/lib/router.ts). All on the device.
 */
import { NOTE_COLORS, type NoteColor } from './crypto'
import type { Note } from './noteModel'

export interface NoteFilters {
  color?: NoteColor
  /** Notes without a label. */
  unlabeled?: boolean
  /** Notes with at least one unticked checkbox. */
  tasks?: boolean
  /** Notes with an image or file attached. */
  files?: boolean
}

export const NO_FILTERS: NoteFilters = {}

export const hasFilters = (f: NoteFilters) => !!(f.color || f.unlabeled || f.tasks || f.files)

/** How many filters are on. */
export const filterCount = (f: NoteFilters) => Number(!!f.color) + Number(!!f.unlabeled) + Number(!!f.tasks) + Number(!!f.files)

const TASK = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[ \]/
const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const ATTACHMENT = /\/api\/(?:blobs|files)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** True when the note has a checkbox not yet ticked (outside code blocks, as the card draws them). */
export function hasOpenTasks(body: string): boolean {
  if (!body.includes('[ ]')) return false
  let fence: string | null = null
  for (const line of body.split('\n')) {
    const f = line.match(FENCE)
    if (f) {
      if (!fence) fence = f[1][0]
      else if (f[1][0] === fence) fence = null
      continue
    }
    if (!fence && TASK.test(line)) return true
  }
  return false
}

/** True when the note shows an image or a file of its own. */
export const hasAttachments = (body: string) => ATTACHMENT.test(body)

/** A test for the filters that are on (every one must hold). */
export function filterTest(f: NoteFilters): (n: Pick<Note, 'color' | 'labels' | 'body'>) => boolean {
  if (!hasFilters(f)) return () => true
  return (n) =>
    (!f.color || n.color === f.color) &&
    (!f.unlabeled || n.labels.length === 0) &&
    (!f.tasks || hasOpenTasks(n.body)) &&
    (!f.files || hasAttachments(n.body))
}

// ------------------------------------------------------------ the address

/** Read filters from a query string's parameters; anything unknown is ignored. */
export function readFilters(params: URLSearchParams): NoteFilters {
  const out: NoteFilters = {}
  const color = params.get('color')
  // `default` is a color too: a note with no color.
  if (color && (NOTE_COLORS as readonly string[]).includes(color)) out.color = color as NoteColor
  const has = new Set((params.get('has') ?? '').split(',').map((s) => s.trim()))
  if (has.has('tasks')) out.tasks = true
  if (has.has('files')) out.files = true
  if (params.get('nolabel') === '1') out.unlabeled = true
  return out
}

/** Write filters as parameters, in a fixed order. */
export function writeFilters(f: NoteFilters, params: URLSearchParams): void {
  if (f.color) params.set('color', f.color)
  const has = [f.tasks && 'tasks', f.files && 'files'].filter(Boolean)
  if (has.length) params.set('has', has.join(','))
  if (f.unlabeled) params.set('nolabel', '1')
}
