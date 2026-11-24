/**
 * Shared notebooks in a backup (see SpacesBackup): opened with the backup's data key, through the
 * identity key it carries, so a backup restores them on its own, even on another deployment.
 */
import { decryptSpaceItem, decryptSpaceMeta, openIdentity, openPreviousKey, unwrapSpaceKey } from './crypto'
import type { BackupFile } from './exportNotes'
import type { ParsedNote } from './importMarkdown'

export interface RestoredSpace {
  id: string
  name: string
  /** Its notes and categories, ready for importMany. */
  notes: ParsedNote[]
  failed: number
}

/** Decrypt every shared notebook in a backup. A notebook whose keys don't open counts all its notes as failed. */
export async function decryptSpacesBackup(backup: BackupFile, dek: CryptoKey): Promise<RestoredSpace[]> {
  if (!backup.spaces?.length || !backup.identity || !backup.spacesFor) return []
  let identity: CryptoKey
  try {
    identity = await openIdentity(dek, backup.identity.wrappedPrivate)
  } catch {
    return backup.spaces.map((s) => ({ id: s.id, name: '', notes: [], failed: s.items.length }))
  }
  const out: RestoredSpace[] = []
  for (const s of backup.spaces) {
    try {
      const current = await unwrapSpaceKey(s.wrappedKey, s.id, s.keyVersion, backup.spacesFor, identity)
      const keys = new Map<number, CryptoKey>([[s.keyVersion, current.key]])
      let next = current.key
      for (let v = s.keyVersion - 1; v >= 1; v--) {
        const link = s.chain.find((l) => l.version === v)
        if (!link) break
        next = (await openPreviousKey(next, s.id, v, link.sealed)).key
        keys.set(v, next)
      }
      const meta = await decryptSpaceMeta(current.key, s.id, s.meta).catch(() => ({ name: '' }))
      const notes: ParsedNote[] = []
      let failed = 0
      for (const item of s.items) {
        const key = keys.get(item.keyVersion)
        try {
          if (!key) throw new Error('no key')
          const payload = await decryptSpaceItem(key, s.id, item.id, item.ciphertext, item.iv)
          notes.push({ ...payload, pinned: false, archived: false, modifiedAt: item.updatedAt, createdAt: item.createdAt, sourcePath: item.id })
        } catch {
          failed++
        }
      }
      out.push({ id: s.id, name: meta.name, notes, failed })
    } catch {
      out.push({ id: s.id, name: '', notes: [], failed: s.items.length })
    }
  }
  return out
}

/**
 * A restored notebook's notes for your own notes, where the notebook may no longer be: all of
 * them in a category named after it. Its own top-level categories become subcategories of that
 * one; notes in its subcategories go to their parent (categories nest one level).
 */
export function intoOwnNotes(space: RestoredSpace, fallbackName: string): ParsedNote[] {
  const rootId = `space:${space.id}`
  const name = space.name.trim() || fallbackName
  const cats = space.notes.filter((n) => n.kind === 'category')
  const topOf = new Map<string, string>()
  for (const c of cats) topOf.set(c.sourcePath, c.parentId && cats.some((p) => p.sourcePath === c.parentId) ? c.parentId : c.sourcePath)
  const root: ParsedNote = { title: name, body: '', color: 'default', labels: [], kind: 'category', pinned: false, archived: false, modifiedAt: Date.now(), sourcePath: rootId }
  const subs = cats.filter((c) => topOf.get(c.sourcePath) === c.sourcePath).map((c) => ({ ...c, parentId: rootId }))
  const notes = space.notes
    .filter((n) => n.kind !== 'category')
    .map((n) => ({ ...n, category: (n.category && topOf.get(n.category)) || rootId }))
  return [root, ...subs, ...notes]
}
