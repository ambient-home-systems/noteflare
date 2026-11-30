/**
 * Getting notes out of NoteFlare:
 * - Markdown export: readable files with frontmatter that the importer reads back.
 * - Encrypted backup: the ciphertext and wrapped keys exactly as the server stores them,
 *   so the file is as unreadable as the database without the passphrase.
 */
import type { EncryptedNote, SpacesBackup, VaultRecord } from '../../shared/types'
import { decryptNote, noteDates } from './crypto'
import type { ParsedNote } from './importMarkdown'
import type { Note } from './noteModel'
import { rewriteNoteLinks } from './noteLinks'
import type { ZipEntry } from './zip'
import { isTemplate, TEMPLATE_KIND } from './kinds'

const ATTACHMENT_URL = /\/api\/blobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#[\w=&.-]*)?/gi

// ---------------------------------------------------------------- Markdown

/** Where a Markdown export puts templates (docs/PLAN.md section 16). */
export const TEMPLATES_FOLDER = 'Templates'

/**
 * Markdown with YAML frontmatter; the same format the CLI's `export` writes. `category` is the
 * note's category by name (["Work", "Clients"]).
 */
export function toMarkdownFile(n: Note, category: string[] = []): string {
  const lines = ['---', `title: ${JSON.stringify(n.title)}`]
  // A template says so, and has no folder, reminder, pin or place of its own.
  if (isTemplate(n)) lines.push(`kind: ${TEMPLATE_KIND}`)
  if (category.length)
    // A name with a slash in it is written as a list, so it doesn't read back as a subcategory.
    lines.push(`category: ${category.some((c) => c.includes('/')) ? `[${category.map((c) => JSON.stringify(c)).join(', ')}]` : JSON.stringify(category.join('/'))}`)
  if (n.labels.length) lines.push(`tags: [${n.labels.map((l) => JSON.stringify(l)).join(', ')}]`)
  if (n.reminder) lines.push(`reminder: ${new Date(n.reminder).toISOString()}`)
  if (n.color !== 'default') lines.push(`color: ${n.color}`)
  if (n.pinned) lines.push('pinned: true')
  if (n.archived) lines.push('archived: true')
  const { createdAt, updatedAt } = noteDates(n)
  lines.push(`created: ${new Date(createdAt).toISOString()}`, `updated: ${new Date(updatedAt).toISOString()}`, '---', '', n.body, '')
  return lines.join('\n')
}

export const firstLine = (s: string) =>
  s
    .split('\n')
    .find((l) => l.trim())
    ?.replace(/^[#>\-*\s[\]x]+/, '')
    .slice(0, 60) ?? ''
/** A note's title (or first line) as a file name: no path parts, no leading dots. */
export const safeName = (s: string) =>
  s
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '') // all leading dots and spaces: no "..", so a label can't climb out of the export folder
    .trim()
    .slice(0, 100) || 'note'

/** A path segment as it is written in a Markdown link: percent-encoded, parentheses too, so no viewer misreads it. */
const linkSegment = (s: string) => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29')

/** The relative link from a file in `fromFolder` to the file at `to` (both under the same root). */
export function relativeLink(fromFolder: string, to: string): string {
  const from = fromFolder.split('/')
  const parts = to.split('/')
  let same = 0
  while (same < from.length && same < parts.length - 1 && from[same] === parts[same]) same++
  return '../'.repeat(from.length - same) + parts.slice(same).map(linkSegment).join('/')
}

/**
 * One .md file per note that is not in the trash, with unique names; templates go in `Templates/`
 * with `kind: template` in their front matter. A note in a category goes in
 * that category's folder (`folderOf`, e.g. ["Work", "Clients"]); otherwise a label like "work/q4"
 * becomes a folder. `attachments` maps an attachment id to its file name in `<root>/attachments/`;
 * links to those are rewritten to relative paths so the images show in any Markdown viewer. Links
 * between exported notes of `notebook` (the router's notation: null is My notes) become relative
 * paths between their files too (`../Work/Trip%20plan.md`), so they work in any Markdown app and
 * an import puts them back; links to notes left out stay as they are.
 */
export function markdownEntries(
  notes: Note[],
  root = 'NoteFlare',
  attachments?: ReadonlyMap<string, string>,
  folderOf: (n: Note) => string[] = () => [],
  notebook: string | null = null,
): ZipEntry[] {
  const enc = new TextEncoder()
  const used = new Set<string>()
  // First every file's place, so a note can link to one written after it.
  const placed = notes
    .filter((n) => !n.trashedAt)
    .map((n) => {
      // Templates go in a Templates folder of their own (their front matter says what they are).
      const category = isTemplate(n) ? [] : folderOf(n)
      const path = isTemplate(n) ? [TEMPLATES_FOLDER] : category.length ? category : (n.labels.find((l) => l.includes('/'))?.split('/') ?? [])
      const folder = [root, ...path.map(safeName)].join('/')
      const base = safeName(n.title || firstLine(n.body) || n.id.slice(0, 8))
      let name = base
      for (let i = 2; used.has(`${folder}/${name}`.toLowerCase()); i++) name = `${base} (${i})`
      used.add(`${folder}/${name}`.toLowerCase())
      return { n, category, folder, file: `${folder}/${name}.md` }
    })
  const fileOf = new Map(placed.map((p) => [p.n.id, p.file]))
  return placed.map(({ n, category, folder, file }) => {
    const up = '../'.repeat(folder.split('/').length - 1)
    let body = rewriteNoteLinks(n.body, (l) => {
      const target = l.ref.notebook === notebook ? fileOf.get(l.ref.id) : undefined
      return target ? relativeLink(folder, target) : null
    })
    if (attachments)
      body = body.replace(ATTACHMENT_URL, (url, id: string) => {
        const name = attachments.get(id.toLowerCase())
        return name ? `${up}attachments/${name}` : url
      })
    return { name: file, data: enc.encode(toMarkdownFile({ ...n, body }, category)), modifiedAt: noteDates(n).updatedAt }
  })
}

// ---------------------------------------------------------------- encrypted backup

export const BACKUP_FORMAT = 'noteflare-backup'

export interface BackupFile {
  format: typeof BACKUP_FORMAT
  version: 1
  exportedAt: string
  /** The wrapped keys. Useless without the passphrase or the recovery code. */
  vault: VaultRecord
  notes: EncryptedNote[]
  /** Protected notes, still encrypted (additional data `protected:<id>`). Absent in older backups and when there are none. */
  protected?: EncryptedNote[]
  /** Shared notebooks you were in, still encrypted (see SpacesBackup). Absent in older backups and when there are none. */
  spacesFor?: string
  identity?: SpacesBackup['identity']
  spaces?: SpacesBackup['spaces']
}

export function buildBackup(vault: VaultRecord, notes: EncryptedNote[], now = new Date(), prot: EncryptedNote[] = [], shared: SpacesBackup | null = null): BackupFile {
  return {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    vault,
    notes,
    ...(prot.length > 0 && { protected: prot }),
    ...(shared && shared.spaces.length > 0 && { spacesFor: shared.spacesFor, identity: shared.identity, spaces: shared.spaces }),
  }
}

export class InvalidBackupError extends Error {
  constructor() {
    super('Not a NoteFlare backup')
    this.name = 'InvalidBackupError'
  }
}

export function parseBackup(text: string): BackupFile {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new InvalidBackupError()
  }
  const b = data as Partial<BackupFile> | null
  const ok =
    !!b &&
    b.format === BACKUP_FORMAT &&
    b.version === 1 &&
    !!b.vault &&
    typeof b.vault.wrappedDek === 'string' &&
    typeof b.vault.recoveryDek === 'string' &&
    !!b.vault.kdf &&
    Array.isArray(b.notes) &&
    [...b.notes, ...(Array.isArray(b.protected) ? b.protected : [])].every((n) => !!n && typeof n.id === 'string' && typeof n.ciphertext === 'string' && typeof n.iv === 'string') &&
    (b.protected === undefined || Array.isArray(b.protected)) &&
    (b.spaces === undefined ||
      (Array.isArray(b.spaces) &&
        typeof b.spacesFor === 'string' &&
        typeof b.identity?.wrappedPrivate === 'string' &&
        b.spaces.every((s) => !!s && typeof s.id === 'string' && typeof s.wrappedKey === 'string' && Array.isArray(s.items) && Array.isArray(s.chain))))
  if (!ok) throw new InvalidBackupError()
  return b as BackupFile
}

/** True when `dek` is the key this backup was made with. */
export async function canDecryptBackup(backup: BackupFile, dek: CryptoKey): Promise<boolean> {
  const first = backup.notes[0]
  if (!first) return true
  try {
    await decryptNote(dek, first.id, first.ciphertext, first.iv)
    return true
  } catch {
    return false
  }
}

/**
 * Decrypt a backup into notes the importer can add. Notes that were in the trash are
 * left out; a note that fails to decrypt is counted, not fatal.
 */
export async function decryptBackup(backup: BackupFile, dek: CryptoKey): Promise<{ notes: ParsedNote[]; failed: number }> {
  const notes: ParsedNote[] = []
  let failed = 0
  for (const row of backup.notes) {
    if (row.trashedAt) continue
    try {
      const payload = await decryptNote(dek, row.id, row.ciphertext, row.iv)
      notes.push({
        ...payload,
        pinned: !!row.pinned,
        archived: !!row.archived,
        modifiedAt: Number.isFinite(row.position) ? row.position : Date.now(),
        sourcePath: row.id,
      })
    } catch {
      failed++
    }
  }
  return { notes, failed }
}

// ---------------------------------------------------------------- download

export function downloadFile(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export const exportStamp = (d = new Date()) => d.toISOString().slice(0, 10)
