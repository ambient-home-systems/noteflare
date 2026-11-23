/**
 * Categories: each note can be in one, and a category can have subcategories one level deep
 * (Work → Clients). Labels stay separate: free tags across categories.
 *
 * A category is an encrypted item in the notes table, like a note, with `kind: 'category'`.
 * Its `title` is the name and `color` its color; `icon` and `parentId` are optional. It syncs,
 * merges, backs up and goes to the trash like a note, and the server can't tell it from one.
 * A note names its category by id (`category`), so renaming touches one item. A note whose
 * category is gone (deleted, or not synced to this device yet) counts as uncategorized.
 */
import type { NoteColor } from './crypto'
import type { ParsedNote } from './importMarkdown'
import { emptyNote, type Note } from './noteModel'

export const CATEGORY_KIND = 'category'
export const MAX_CATEGORY_NAME = 60

/** Icons a category can have, by name (the app maps them to lucide icons). */
export const CATEGORY_ICONS = [
  'folder',
  'briefcase',
  'house',
  'book',
  'heart',
  'star',
  'plane',
  'chef',
  'code',
  'music',
  'school',
  'wallet',
  'fitness',
  'idea',
  'shopping',
  'camera',
] as const
export type CategoryIconName = (typeof CATEGORY_ICONS)[number]

/** A note: an item without a kind. Categories, and kinds from newer versions, aren't shown as notes. */
export const isNote = (n: Pick<Note, 'kind'>) => n.kind === undefined
export const isCategory = (n: Pick<Note, 'kind'>) => n.kind === CATEGORY_KIND

export interface CategoryNode {
  category: Note
  /** Subcategories, by name. */
  children: Note[]
}

export interface Categories {
  /** Top-level categories by name, each with its subcategories. */
  tree: CategoryNode[]
  /** Every category not in the trash. */
  byId: ReadonlyMap<string, Note>
  /** The parent of a subcategory, when it is a live top-level category. */
  parentOf: (id: string) => Note | undefined
}

const byName = (a: Note, b: Note) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)

/**
 * The live categories as a tree. A subcategory whose parent is gone, or whose parent is itself
 * a subcategory (possible after edits on two devices), shows at the top level.
 */
export function buildCategories(items: Iterable<Note>): Categories {
  const byId = new Map<string, Note>()
  for (const n of items) if (isCategory(n) && !n.trashedAt) byId.set(n.id, n)
  const parentOf = (id: string) => {
    const c = byId.get(id)
    const p = c?.parentId && c.parentId !== id ? byId.get(c.parentId) : undefined
    return p && !(p.parentId && p.parentId !== p.id && byId.has(p.parentId)) ? p : undefined
  }
  const all = [...byId.values()]
  const tree = all
    .filter((c) => !parentOf(c.id))
    .sort(byName)
    .map((category) => ({ category, children: all.filter((c) => parentOf(c.id)?.id === category.id).sort(byName) }))
  return { tree, byId, parentOf }
}

/** Names from the top: ["Work", "Clients"] for a subcategory, ["Work"] for a top-level one. */
export function categoryPath(id: string | undefined, cats: Categories): string[] {
  const c = id ? cats.byId.get(id) : undefined
  if (!c) return []
  const parent = cats.parentOf(c.id)
  return parent ? [parent.title, c.title] : [c.title]
}

/** What part of the notebook is shown: everything, notes in no category, or one category with its subcategories. */
export type Scope = { kind: 'all' } | { kind: 'none' } | { kind: 'category'; id: string }

/** Whether a note is in the scope. */
export function scopeFilter(scope: Scope, cats: Categories): (n: Pick<Note, 'category'>) => boolean {
  if (scope.kind === 'all') return () => true
  if (scope.kind === 'none') return (n) => !n.category || !cats.byId.has(n.category)
  const node = cats.tree.find((x) => x.category.id === scope.id)
  const ids = new Set([scope.id, ...(node?.children.map((c) => c.id) ?? [])])
  return (n) => !!n.category && ids.has(n.category)
}

/** A scope that still exists: a deleted category falls back to everything. */
export const validScope = (scope: Scope, cats: Categories): Scope =>
  scope.kind === 'category' && !cats.byId.has(scope.id) ? { kind: 'all' } : scope

/**
 * Notes in each category that would show under Notes (not archived, not in the trash).
 * A top-level category counts its subcategories' notes too; `none` counts uncategorized ones.
 */
export function categoryCounts(notes: Iterable<Note>, cats: Categories): { byId: Map<string, number>; none: number } {
  const byId = new Map<string, number>()
  let none = 0
  for (const n of notes) {
    if (!isNote(n) || n.trashedAt || n.archived) continue
    const c = n.category ? cats.byId.get(n.category) : undefined
    if (!c) {
      none++
      continue
    }
    byId.set(c.id, (byId.get(c.id) ?? 0) + 1)
    const parent = cats.parentOf(c.id)
    if (parent) byId.set(parent.id, (byId.get(parent.id) ?? 0) + 1)
  }
  return { byId, none }
}

/** A new category item. */
export function newCategory(name: string, opts: { color?: NoteColor; icon?: string; parentId?: string } = {}): Note {
  return {
    ...emptyNote(),
    kind: CATEGORY_KIND,
    title: name.trim().slice(0, MAX_CATEGORY_NAME),
    color: opts.color ?? 'default',
    ...(opts.icon && { icon: opts.icon }),
    ...(opts.parentId && { parentId: opts.parentId }),
  }
}

/**
 * What deleting a category changes. Its notes move to its parent, or out of any category; its
 * subcategories become top-level ones. The category itself goes to the trash (not listed here).
 */
export function deleteCategoryChanges(
  id: string,
  items: Iterable<Note>,
  cats: Categories,
): { notes: { id: string; category: string | undefined }[]; subcategories: string[] } {
  const parent = cats.parentOf(id)?.id
  const notes: { id: string; category: string | undefined }[] = []
  const subcategories: string[] = []
  for (const n of items) {
    if (isNote(n) && n.category === id) notes.push({ id: n.id, category: parent })
    else if (isCategory(n) && n.parentId === id && n.id !== id) subcategories.push(n.id)
  }
  return { notes, subcategories }
}

/**
 * Categories in notes being imported (a restored backup): each is matched by name, and by its
 * parent's name, to a category that exists, or created. `ids` maps every imported category's
 * id (its `sourcePath`: decryptBackup puts the item id there) to the id to use, so notes can be
 * pointed at it. Matching names keeps a restore into the same notebook from doubling them.
 */
export function planCategoryImport(parsed: ParsedNote[], existing: Categories): { create: Note[]; ids: Map<string, string> } {
  const incoming = parsed.filter(isCategory)
  const ids = new Map<string, string>()
  const create: Note[] = []
  const key = (name: string) => name.trim().toLocaleLowerCase()
  // Children of each category by name, existing and created: "parent id or '' → name → id".
  const known = new Map<string, Map<string, string>>()
  const learn = (parent: string, name: string, id: string) => {
    if (!known.has(parent)) known.set(parent, new Map())
    if (!known.get(parent)!.has(key(name))) known.get(parent)!.set(key(name), id)
  }
  for (const node of existing.tree) {
    learn('', node.category.title, node.category.id)
    for (const child of node.children) learn(node.category.id, child.title, child.id)
  }
  const place = (p: ParsedNote, parent: string) => {
    const name = p.title.trim().slice(0, MAX_CATEGORY_NAME)
    if (!name) return
    let id = known.get(parent)?.get(key(name))
    if (!id) {
      const c = newCategory(name, { color: p.color, icon: p.icon, parentId: parent || undefined })
      create.push(c)
      learn(parent, name, c.id)
      id = c.id
    }
    ids.set(p.sourcePath, id)
  }
  const oldIds = new Set(incoming.map((p) => p.sourcePath))
  const isTop = (p: ParsedNote) => !p.parentId || !oldIds.has(p.parentId) || p.parentId === p.sourcePath
  for (const p of incoming.filter(isTop)) place(p, '')
  for (const p of incoming.filter((x) => !isTop(x))) {
    const parent = ids.get(p.parentId!)
    // Only one level: a parent that was itself placed under another becomes this one's top-level parent's sibling.
    place(p, parent && !create.find((c) => c.id === parent)?.parentId && !existing.parentOf(parent) ? parent : '')
  }
  return { create, ids }
}
