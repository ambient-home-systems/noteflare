/**
 * Templates (docs/PLAN.md section 16): a title, text, color and labels to start a note from.
 *
 * A template is an item of its own kind (`template`) in the notebook it was made in, encrypted
 * like a note, so the server can't tell it from one. Older apps hide kinds they don't know.
 *
 * Placeholders are filled in when a note is made from one: `{{date}}`, `{{time}}` and
 * `{{weekday}}` by the device's clock in the app's language, and `{{cursor}}` marks where the
 * caret goes. Nothing else is replaced and nothing runs.
 */
import { TEMPLATE_KIND, isTemplate } from './kinds'
import { emptyNote, type Note } from './noteModel'
import type { MessageKey } from '@/i18n/en'

export { TEMPLATE_KIND, isTemplate }

const PLACEHOLDER = /\{\{\s*(date|time|weekday|cursor)\s*\}\}/g

/** A template's text with its placeholders filled in, and where `{{cursor}}` was (the first one; any others go). */
export function fillPlaceholders(text: string, now: Date, lang: string): { text: string; cursor: number | null } {
  let cursor: number | null = null
  let out = ''
  let last = 0
  for (const m of text.matchAll(PLACEHOLDER)) {
    out += text.slice(last, m.index)
    last = m.index + m[0].length
    const name = m[1]
    if (name === 'cursor') {
      cursor ??= out.length
      continue
    }
    out += formatNow(name as 'date' | 'time' | 'weekday', now, lang)
  }
  out += text.slice(last)
  return { text: out, cursor }
}

function formatNow(name: 'date' | 'time' | 'weekday', now: Date, lang: string): string {
  const opts: Intl.DateTimeFormatOptions = name === 'date' ? { dateStyle: 'long' } : name === 'time' ? { timeStyle: 'short' } : { weekday: 'long' }
  try {
    return new Intl.DateTimeFormat(lang, opts).format(now)
  } catch {
    return new Intl.DateTimeFormat(undefined, opts).format(now)
  }
}

/** Whether text has placeholders, so a template's editor can say what they do. */
export const hasPlaceholders = (text: string) => new RegExp(PLACEHOLDER.source).test(text)

/**
 * A note started from a template: `base` (an empty new note, already where it will live: its folder,
 * a label shown, the Archive) with the template's title, text and color, and its labels added.
 * `caret` is where `{{cursor}}` was in the text, or null.
 */
export function noteFromTemplate(base: Note, template: Pick<Note, 'title' | 'body' | 'color' | 'labels'>, now: Date, lang: string): { note: Note; caret: number | null } {
  const title = fillPlaceholders(template.title, now, lang).text
  const { text, cursor } = fillPlaceholders(template.body, now, lang)
  const note: Note = {
    ...base,
    title: base.title.trim() ? base.title : title,
    body: text,
    color: template.color !== 'default' ? template.color : base.color,
    labels: [...new Set([...base.labels, ...template.labels])],
    updatedAt: now.getTime(),
  }
  return { note, caret: cursor }
}

/** A new template from a note: its title, text, color and labels; never its folder, reminder, pin or place. */
export function templateFromNote(n: Pick<Note, 'title' | 'body' | 'color' | 'labels'>): Note {
  return { ...emptyNote(), kind: TEMPLATE_KIND, title: n.title, body: n.body, color: n.color, labels: [...n.labels] }
}

/** A notebook's templates, not in the trash, by name in the app's language. */
export function liveTemplates(items: Iterable<Note>, lang: string): Note[] {
  const out: Note[] = []
  for (const n of items) if (isTemplate(n) && !n.trashedAt) out.push(n)
  const collator = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' })
  return out.sort((a, b) => collator.compare(templateName(a), templateName(b)) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

/**
 * What a template is called: its title, else its first line, else nothing (the caller says
 * "Untitled template"). Placeholders are left out, so "Journal — {{date}}" is listed as "Journal".
 */
export function templateName(n: Pick<Note, 'title' | 'body'>): string {
  const title = n.title.replace(/\s*[—–:-]?\s*\{\{\s*(?:date|time|weekday|cursor)\s*\}\}/g, '').trim()
  if (title) return title
  const first = n.body
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|#{1,6}\s+|>\s*)/, '').trim())
    .find(Boolean)
  return first ? (first.length > 60 ? `${first.slice(0, 59).trimEnd()}…` : first) : ''
}

/** How many templates a new note offers as chips before "All templates…". */
export const CHIPS = 4

// ---------------------------------------------------------------- starters

/** The built-in set offered in the Templates dialog. They're added to your templates only when you ask. */
export const STARTERS = ['meeting', 'weekly', 'shopping', 'packing', 'recipe', 'journal'] as const
export type StarterId = (typeof STARTERS)[number]

const STARTER_COLORS: Record<StarterId, Note['color']> = {
  meeting: 'sky',
  weekly: 'lilac',
  shopping: 'sage',
  packing: 'sand',
  recipe: 'clay',
  journal: 'rose',
}

/** A starter in the app's language, as a template ready to save. */
export function starterTemplate(id: StarterId, t: (key: MessageKey) => string): Note {
  return templateFromNote({
    title: t(`tpl.st.${id}.title` as MessageKey),
    body: t(`tpl.st.${id}.body` as MessageKey),
    color: STARTER_COLORS[id],
    labels: [],
  })
}
