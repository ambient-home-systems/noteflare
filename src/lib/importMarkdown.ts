/**
 * Import Markdown from folders/files the user drops or picks.
 * Everything is read and parsed in the browser; only ciphertext is uploaded.
 */
import { ATTACHMENT_TYPES } from '../../shared/types'
import { NOTE_COLORS, type NoteColor, type NotePayload } from './crypto'
import { CATEGORY_KIND, TEMPLATE_KIND } from './kinds'
import { escapeLinkText, markdownLinks, maskCode, parseNoteHref } from './noteLinks'
import { readZip } from './zip'

export interface SourceFile {
  /** Relative path, e.g. "Vault/Work/plan.md". */
  path: string
  file: File
}

/** An image listed by the source note, still to be uploaded (Google Keep). */
export interface ImportImage {
  /** File name as the export lists it; the file sits next to the note's file. */
  name: string
  /** MIME type as the export states it. */
  type: string
}

export interface ParsedNote extends NotePayload {
  pinned: boolean
  archived: boolean
  /** Original last edit: orders the list and is shown until the note is edited. */
  modifiedAt: number
  /** Original creation date, when the source has one. */
  createdAt?: number
  sourcePath: string
  images?: ImportImage[]
  /** The category to file it in, by name: [top] or [top, sub]. fileInCategories turns it into `category`. */
  categoryPath?: string[]
}

export interface MarkdownOptions {
  /** The dropped folder's own folders become categories (and their folders subcategories) instead of labels. */
  foldersAsCategories?: boolean
}

const MD_EXT = /\.(md|markdown|mdown|mkd)$/i
/** Tool/system folders common in Obsidian vaults, git repos… */
const SKIP_DIR = /^(\.git|\.obsidian|\.trash|\.github|node_modules|__MACOSX)$/i
export const MAX_IMPORT_CHARS = 350_000 // fits the API's 512 KB ciphertext limit
/** A whole-account export file (Evernote, Simplenote, Standard Notes) can hold thousands of notes. */
export const MAX_EXPORT_BYTES = 100 * 1024 * 1024
const MAX_LABEL = 40

const inSkippedDir = (path: string) => path.split('/').some((seg) => SKIP_DIR.test(seg) || seg.startsWith('._'))

export const isMarkdownPath = (path: string) => MD_EXT.test(path) && !inSkippedDir(path)
/** Google Keep (Takeout) writes one .json file per note; see importKeep.ts. */
export const isKeepPath = (path: string) => /\.json$/i.test(path) && !inSkippedDir(path)
/** Evernote export (one file, many notes); see importEvernote.ts. */
export const isEnexPath = (path: string) => /\.enex$/i.test(path) && !inSkippedDir(path)
/**
 * A .txt that may hold a JSON export: Standard Notes names its decrypted backup
 * "Standard Notes Backup and Import File.txt". Inside a .zip every .txt is tried.
 */
export const isTextExportPath = (path: string, inZip = false) =>
  /\.txt$/i.test(path) && (inZip || /standard notes/i.test(path.split('/').pop()!)) && !inSkippedDir(path)
/** An export packed as a .zip (Standard Notes, Simplenote, Google Takeout…): unpacked in the browser. */
export const isZipPath = (path: string) => /\.zip$/i.test(path) && !inSkippedDir(path)
export const isImportMediaPath = (path: string) => /\.(png|jpe?g|gif|webp|avif)$/i.test(path) && !inSkippedDir(path)
export const isImportablePath = (path: string) =>
  isMarkdownPath(path) || isKeepPath(path) || isEnexPath(path) || isTextExportPath(path) || isZipPath(path) || isImportMediaPath(path)

/**
 * Replace each .zip with the importable files inside it ("Backup.zip/notes.json"). A zip over
 * MAX_EXPORT_BYTES is kept as is, so the caller counts it as too large.
 */
export async function expandZips(files: SourceFile[]): Promise<SourceFile[]> {
  const out: SourceFile[] = []
  for (const f of files) {
    if (!isZipPath(f.path) || f.file.size > MAX_EXPORT_BYTES) {
      out.push(f)
      continue
    }
    const want = (name: string) =>
      !isZipPath(name) &&
      (isMarkdownPath(name) || isKeepPath(name) || isEnexPath(name) || isTextExportPath(name, true) || isImportMediaPath(name))
    for (const e of await readZip(new Uint8Array(await f.file.arrayBuffer()), want, MAX_EXPORT_BYTES)) {
      const path = `${f.path}/${e.name}`
      out.push({ path, file: new File([e.data], path.split('/').pop()!, { lastModified: e.modifiedAt }) })
    }
  }
  return out
}

// ------------------------------------------------------------- collecting files

/** Every importable file from a drop (folders are walked recursively). */
export async function filesFromDrop(dt: DataTransfer): Promise<SourceFile[]> {
  const entries = Array.from(dt.items)
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e)

  if (!entries.length) {
    return Array.from(dt.files)
      .map((file) => ({ path: file.name, file }))
      .filter((f) => isImportablePath(f.path))
  }
  const out: SourceFile[] = []
  for (const entry of entries) await walk(entry, out)
  return out.filter((f) => isImportablePath(f.path))
}

/** From <input type="file" webkitdirectory> or a multi-file picker. */
export function filesFromInput(list: FileList): SourceFile[] {
  return Array.from(list)
    .map((file) => ({ path: file.webkitRelativePath || file.name, file }))
    .filter((f) => isImportablePath(f.path))
}

async function walk(entry: FileSystemEntry, out: SourceFile[]): Promise<void> {
  const path = entry.fullPath.replace(/^\/+/, '')
  if (entry.isFile) {
    if (!isImportablePath(path)) return
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej))
    out.push({ path, file })
    return
  }
  if (!entry.isDirectory || SKIP_DIR.test(entry.name)) return
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  // readEntries returns batches (Chrome: up to 100); call until empty.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej))
    if (!batch.length) break
    for (const child of batch) await walk(child, out)
  }
}

// ------------------------------------------------------------- parsing

/**
 * Turn a Markdown file into a note:
 * - YAML frontmatter: `title`, `tags`/`labels`, `category`, `reminder`, `color`, `pinned`, `archived`, `created`/`date`, `updated`/`modified`, and `kind: template` (the rest is dropped).
 *   A template (as our export writes it, in `Templates/`) comes back as a template: no folder, label from its folder, reminder, pin or place.
 *   Only lines that read as YAML count (`isFrontmatter`): a file that opens with a rule and has another further down keeps the text between them.
 * - title: frontmatter → first `# Heading` → file name
 * - category: frontmatter (`Work` or `Work/Clients`), else the file's folders when `foldersAsCategories`
 * - labels: tags + the file's folder (relative to the dropped folder), when it isn't the category
 */
export function parseMarkdown(path: string, raw: string, modifiedAt = Date.now(), opts: MarkdownOptions = {}): ParsedNote {
  let text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const meta: Record<string, string | string[]> = {}

  const fm = text.match(/^---\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/)
  if (fm && isFrontmatter(fm[1])) {
    Object.assign(meta, parseFrontmatter(fm[1]))
    text = text.slice(fm[0].length)
  }

  let title = typeof meta.title === 'string' ? meta.title : ''
  if (!title) {
    const h1 = text.match(/^\s*#[ \t]+(.+?)[ \t#]*(?:\n|$)/)
    if (h1) {
      title = h1[1].trim()
      text = text.slice(h1[0].length)
    }
  }
  const segments = path.split('/')
  const fileName = segments[segments.length - 1]
  if (!title) title = fileName.replace(MD_EXT, '')

  const labels = new Set<string>()
  for (const key of ['tags', 'tag', 'labels']) {
    const v = meta[key]
    for (const t of Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/) : []) {
      const clean = t.replace(/^#/, '').trim()
      if (clean) labels.add(clean.slice(0, MAX_LABEL))
    }
  }
  // Drop the root (the dropped folder) and the file name; what is in between becomes a label, or the category.
  // A category in the frontmatter wins, and then the folder isn't a label either: our own export puts each note
  // in its category's folder.
  const folders = segments.slice(1, -1)
  if (meta.kind === TEMPLATE_KIND)
    return {
      kind: TEMPLATE_KIND,
      title: title.slice(0, 300),
      body: text.replace(/^\n+/, '').replace(/\s+$/, ''),
      color: NOTE_COLORS.includes(meta.color as NoteColor) ? (meta.color as NoteColor) : 'default',
      labels: [...labels],
      pinned: false,
      archived: false,
      modifiedAt: metaDate(meta.updated) ?? metaDate(meta.modified) ?? modifiedAt,
      createdAt: metaDate(meta.created) ?? metaDate(meta.date),
      sourcePath: path,
    }
  let categoryPath = metaCategory(meta.category)
  if (!categoryPath && opts.foldersAsCategories && folders.length) {
    categoryPath = folders.slice(0, 2)
    // Deeper than a subcategory: the rest is a label.
    if (folders.length > 2) labels.add(folderLabel(folders.slice(2).join('/')))
  } else if (!categoryPath && folders.length) labels.add(folderLabel(folders.join('/')))

  return {
    title: title.slice(0, 300),
    body: text.replace(/^\n+/, '').replace(/\s+$/, ''),
    color: NOTE_COLORS.includes(meta.color as NoteColor) ? (meta.color as NoteColor) : 'default',
    labels: [...labels],
    ...(metaDate(meta.reminder) ? { reminder: metaDate(meta.reminder) } : {}),
    pinned: isTrue(meta.pinned),
    archived: isTrue(meta.archived),
    // Our own export writes `created` / `updated`; other apps often write `date`.
    modifiedAt: metaDate(meta.updated) ?? metaDate(meta.modified) ?? modifiedAt,
    createdAt: metaDate(meta.created) ?? metaDate(meta.date),
    sourcePath: path,
    ...(categoryPath && { categoryPath }),
  }
}

/** `category: Work/Clients` or `category: [Work, Clients]` as names, at most two levels. */
function metaCategory(v: string | string[] | undefined): string[] | undefined {
  const parts = (Array.isArray(v) ? v : typeof v === 'string' ? v.split('/') : [])
    .map((p) => p.replace(/^["']|["']$/g, '').trim())
    .filter(Boolean)
  if (!parts.length) return undefined
  // A deeper path keeps its top category and folds the rest into the subcategory's name.
  return parts.length > 2 ? [parts[0], parts.slice(1).join('/')] : parts
}

/**
 * Turn the notes' category names (categoryPath) into category items and point the notes at them,
 * the way a restored backup does: the import then matches them to your categories by name, or makes them.
 */
export function fileInCategories(parsed: ParsedNote[]): ParsedNote[] {
  const made = new Map<string, ParsedNote>()
  const now = Date.now()
  const category = (names: string[]): string => {
    const key = `category:${names.map((n) => n.toLocaleLowerCase()).join('/')}`
    if (!made.has(key)) {
      const parentId = names.length > 1 ? category(names.slice(0, 1)) : undefined
      made.set(key, {
        kind: CATEGORY_KIND,
        title: names[names.length - 1],
        body: '',
        color: 'default',
        labels: [],
        pinned: false,
        archived: false,
        modifiedAt: now,
        sourcePath: key,
        ...(parentId && { parentId }),
      })
    }
    return key
  }
  const notes = parsed.map(({ categoryPath, ...note }) => (categoryPath?.length ? { ...note, category: category(categoryPath) } : note))
  return [...made.values(), ...notes]
}

/** A folder path as a label. When it is too long, keep whole folder names from the end instead of cutting one in half. */
function folderLabel(folder: string): string {
  if (folder.length <= MAX_LABEL) return folder
  const parts = folder.split('/')
  let label = parts[parts.length - 1].slice(0, MAX_LABEL)
  for (let i = parts.length - 2; i >= 0 && `${parts[i]}/${label}`.length <= MAX_LABEL; i--) label = `${parts[i]}/${label}`
  return label
}

/** A frontmatter date (ISO or other `Date.parse` text) in ms, or undefined. */
function metaDate(v: string | string[] | undefined): number | undefined {
  const ts = typeof v === 'string' ? Date.parse(v.replace(/^["']|["']$/g, '')) : NaN
  return Number.isFinite(ts) ? ts : undefined
}

/**
 * Whether the lines between two `---` at the top of a file are YAML, not the note's own text between
 * two rules: at least one `key: value` (or `key:`), and besides those only list items, indented
 * lines, `#` comments and blank lines. Anything else is text, which stays in the body.
 */
function isFrontmatter(src: string): boolean {
  let keys = 0
  for (const line of src.split('\n')) {
    if (/^[^\s#:-][^:]*:(?:\s|$)/.test(line)) keys++
    else if (line.trim() && !/^(?:\s|-\s|#)/.test(line)) return false
  }
  return keys > 0
}

/** Minimal YAML: `key: value`, `key: [a, b]` and `- item` lists. */
function parseFrontmatter(src: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  let listKey: string | null = null
  for (const line of src.split('\n')) {
    const item = line.match(/^\s+-\s+(.*)$|^-\s+(.*)$/)
    if (item && listKey) {
      const prev = out[listKey]
      out[listKey] = [...(Array.isArray(prev) ? prev : []), unquote(item[1] ?? item[2])]
      continue
    }
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const value = kv[2].trim()
    listKey = null
    if (!value) {
      listKey = key
      out[key] = []
    } else if (value.startsWith('[') && value.endsWith(']')) {
      out[key] = value.slice(1, -1).split(',').map(unquote).filter(Boolean)
    } else {
      out[key] = unquote(value)
    }
  }
  return out
}

/** Strip surrounding quotes; a double-quoted value may use JSON escapes (what the exporters write). */
function unquote(s: string): string {
  const v = s.trim()
  if (/^".*"$/.test(v)) {
    try {
      const parsed: unknown = JSON.parse(v)
      if (typeof parsed === 'string') return parsed
    } catch {
      /* not JSON: fall through and just drop the quotes */
    }
  }
  return v.replace(/^(['"])(.*)\1$/, '$2')
}
const isTrue = (v: unknown) => typeof v === 'string' && /^(true|yes|1)$/i.test(v)

/** A usable date in ms, or undefined. */
export const validDate = (ts: number) => (Number.isFinite(ts) && ts > 0 ? ts : undefined)

/** Duplicate key: same title + body counts as already imported. */
const BLOB_IMAGE = /!\[([^\]]*)\]\(\/api\/blobs\/[0-9a-f-]{36}(?:#[^)\s]*)?\)/gi
/** The alt text an uploaded image gets from its file name (must match `uploadAttachment`). */
export const imageAlt = (fileName: string) => fileName.replace(/\.[^.]+$/, '').replace(/[[\]\n\r]/g, ' ').trim() || 'image'
const textOnly = (body: string) => linkFree(body).replace(BLOB_IMAGE, '').trim()
const textKey = (n: Pick<NotePayload, 'title' | 'body'>) => `${n.title.trim()}\u0000${textOnly(n.body)}`
/** Duplicate key: same title + text + image names counts as already imported (blob ids differ per upload, so they are left out). */
type Keyed = Pick<NotePayload, 'title' | 'body'> & { images?: ImportImage[] }
/** Names of the note's attachment images: those in its body, then those still to upload (types the app can't show are never uploaded). */
const imageNames = (n: Keyed) => {
  const isSupported = (i: ImportImage) => !i.type || (ATTACHMENT_TYPES as readonly string[]).includes(i.type)
  return [...n.body.matchAll(BLOB_IMAGE)].map((m) => m[1]).concat((n.images ?? []).filter(isSupported).map((i) => imageAlt(i.name)))
}
export const dedupeKey = (n: Keyed) => {
  const names = imageNames(n)
  return names.length ? `${textKey(n)}\u0000${names.join('\u0000')}` : textKey(n)
}
/** The parsed notes that are not already there (and not twice in `parsed`). */
export function freshNotes(parsed: ParsedNote[], existing: Iterable<Pick<NotePayload, 'title' | 'body'>>): ParsedNote[] {
  const seen = new Set<string>()
  const byText = new Map<string, string[][]>() // image names of each existing note with that title and text
  for (const n of existing) {
    seen.add(dedupeKey(n))
    const key = textKey(n)
    byText.set(key, [...(byText.get(key) ?? []), imageNames(n)])
  }
  return parsed.filter((p) => {
    const key = dedupeKey(p)
    if (seen.has(key)) return false
    if (p.images?.length) {
      // An earlier import that had to skip some or all of this note's images stored the note without them.
      const mine = new Set(imageNames(p))
      const hasText = !!(p.title.trim() || textOnly(p.body))
      const stored = byText.get(textKey(p)) ?? []
      if (stored.some((theirs) => (theirs.length > 0 || hasText) && theirs.every((name) => mine.has(name)))) return false
    }
    seen.add(key)
    return true
  })
}

// ------------------------------------------------------------- links between imported notes

/** A link's destination that is a relative path to a Markdown file (no scheme, not from the root, not an anchor). */
const relativeMarkdown = (dest: string): string | null => {
  if (/^[a-z][a-z0-9+.-]*:/i.test(dest) || dest.startsWith('/') || dest.startsWith('#')) return null
  const path = dest.replace(/[#?].*$/s, '')
  if (!MD_EXT.test(path)) return null
  try {
    return decodeURIComponent(path)
  } catch {
    return null
  }
}

/** `path` (with `./` and `../`) from the folder of the file at `from`. */
function resolvePath(from: string, path: string): string {
  const out = from.split('/').slice(0, -1)
  for (const seg of path.split('/')) {
    if (seg === '..') out.pop()
    else if (seg && seg !== '.') out.push(seg)
  }
  return out.join('/')
}

/** Obsidian's `[[target]]`, `[[target|alias]]`, `[[target#heading]]`; `![[…]]` (an embed) is matched to be left alone. */
const WIKILINK = /(!?)\[\[([^[\]\n|#]+)(?:#[^[\]\n|]*)?(?:\|([^[\]\n]+))?\]\]/g

interface LinkVisit {
  /** The whole link as written. */
  start: number
  end: number
  /** Markdown links: their text as written and destination. */
  text?: string
  dest?: string
  /** Wikilinks: the target (no heading) and the alias. */
  target?: string
  alias?: string
}

/**
 * Every link outside code that could point at another imported note: Markdown links (to a NoteFlare
 * note or a relative .md file) and wikilinks (not embeds). `to` returns what to put in place of the
 * whole link, or null to leave it.
 */
function rewriteLinks(body: string, to: (l: LinkVisit) => string | null): string {
  if (!body.includes('](') && !body.includes('[[')) return body
  const found: LinkVisit[] = []
  for (const l of markdownLinks(body)) {
    if (parseNoteHref(l.dest) || relativeMarkdown(l.dest) !== null) found.push({ start: l.start, end: l.end, text: l.text, dest: l.dest })
  }
  const masked = maskCode(body)
  WIKILINK.lastIndex = 0
  for (let m = WIKILINK.exec(masked); m; m = WIKILINK.exec(masked)) {
    if (m[1]) continue
    const start = m.index
    const end = start + m[0].length
    if (found.some((f) => start < f.end && end > f.start)) continue
    found.push({ start, end, target: body.slice(start + 2, start + 2 + m[2].length).trim(), alias: m[3] === undefined ? undefined : body.slice(end - 2 - m[3].length, end - 2).trim() })
  }
  if (!found.length) return body
  found.sort((a, b) => a.start - b.start)
  let out = ''
  let at = 0
  for (const l of found) {
    const next = to(l)
    if (next === null) continue
    out += body.slice(at, l.start) + next
    at = l.end
  }
  return at ? out + body.slice(at) : body
}

/** What a wikilink shows: its alias, or the last part of its target. */
const wikiText = (l: LinkVisit) => escapeLinkText(l.alias || l.target!.split('/').pop()!.replace(MD_EXT, ''))

/**
 * The body with every link that could point at another note reduced to `[text]()`, wikilinks to
 * the same text the second pass gives them. Duplicate detection compares this, so importing the
 * same linked files twice (or restoring the same backup twice) finds nothing new, though the ids
 * inside the links differ each time.
 */
export function linkFree(body: string): string {
  return rewriteLinks(body, (l) => (l.target !== undefined ? `[${wikiText(l)}]()` : `[${l.text}]()`))
}

/**
 * The second pass of an import: links between things imported together become links to the notes they
 * became. `idOf` maps a parsed note's sourcePath to the id it has here.
 */
export function linkImported(fresh: ParsedNote[], idOf: ReadonlyMap<string, string>, href: (id: string) => string): ParsedNote[] {
  // Markdown files by name without the extension, for wikilinks.
  const byName = new Map<string, string[]>()
  for (const path of idOf.keys()) {
    if (!MD_EXT.test(path)) continue
    const name = path.split('/').pop()!.replace(MD_EXT, '').toLowerCase()
    byName.set(name, [...(byName.get(name) ?? []), path])
  }
  const wikiTarget = (from: string, target: string): string | undefined => {
    const want = target.replace(MD_EXT, '').toLowerCase()
    const parts = want.split('/')
    const paths = (byName.get(parts[parts.length - 1]) ?? []).filter((p) => {
      const bare = p.replace(MD_EXT, '').toLowerCase()
      return parts.length === 1 || bare === want || bare.endsWith(`/${want}`)
    })
    if (paths.length < 2) return paths[0]
    // Several files with that name: the one beside the linking note, else the shortest path.
    const folder = from.split('/').slice(0, -1).join('/')
    return paths.find((p) => p.split('/').slice(0, -1).join('/') === folder) ?? [...paths].sort((a, b) => a.length - b.length)[0]
  }
  return fresh.map((p) => {
    if (!p.body) return p
    const body = rewriteLinks(p.body, (l) => {
      if (l.target !== undefined) {
        const path = wikiTarget(p.sourcePath, l.target)
        const id = path && idOf.get(path)
        return id ? `[${wikiText(l)}](${href(id)})` : null
      }
      const ref = parseNoteHref(l.dest!)
      // A NoteFlare link (a restored backup, where sourcePath is the note's old id), or a relative path.
      const id = ref ? idOf.get(ref.id) : idOf.get(resolvePath(p.sourcePath, relativeMarkdown(l.dest!)!))
      return id ? `[${l.text}](${href(id)})` : null
    })
    return body === p.body ? p : { ...p, body }
  })
}
