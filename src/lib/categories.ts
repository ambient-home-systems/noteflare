/**
 * Categories, shown in the app as folders: each note can be in one, and a category can have
 * subcategories one level deep (Work → Clients). Labels stay separate: free tags across categories.
 * The data, the API and the code say "category"; only the words on screen say "folder".
 *
 * A category is an encrypted item in the notes table, like a note, with `kind: 'category'`.
 * Its `title` is the name and `color` its color; `icon` and `parentId` are optional. It syncs,
 * merges, backs up and goes to the trash like a note, and the server can't tell it from one.
 * A note names its category by id (`category`), so renaming touches one item. A note whose
 * category is gone (deleted, or not synced to this device yet) counts as uncategorized.
 */
import type { NoteColor } from './crypto'
import type { ParsedNote } from './importMarkdown'
import { CATEGORY_KIND, isCategory, isFiled, isNote } from './kinds'
import { emptyNote, type Note } from './noteModel'

export { CATEGORY_KIND, isCategory, isNote }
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

export interface CategoryNode {
  category: Note
  /** Subcategories, in order. */
  children: Note[]
}

export interface Categories {
  /** Top-level categories in order (by hand, else by name), each with its subcategories in the same way. */
  tree: CategoryNode[]
  /** Every category not in the trash. */
  byId: ReadonlyMap<string, Note>
  /** The parent of a subcategory, when it is a live top-level category. */
  parentOf: (id: string) => Note | undefined
}

const byName = (a: Note, b: Note) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)
/** Categories put in order by hand first, in that order; the rest (all of them, until you reorder) by name. */
const byOrder = (a: Note, b: Note) => (a.order ?? Infinity) - (b.order ?? Infinity) || byName(a, b)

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
    .sort(byOrder)
    .map((category) => ({ category, children: all.filter((c) => parentOf(c.id)?.id === category.id).sort(byOrder) }))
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
 * Notes and bookmarks in each category (not archived, not in the trash). A top-level category
 * counts its subcategories' too; `none` counts uncategorized ones.
 */
export function categoryCounts(notes: Iterable<Note>, cats: Categories): { byId: Map<string, number>; none: number } {
  const live: Note[] = []
  for (const n of notes) if (isFiled(n) && !n.trashedAt && !n.archived) live.push(n)
  return countByCategory(live, cats)
}

/** How many of these items are in each category (a parent counts its subcategories'), and in none. Counts every item given. */
export function countByCategory(items: Iterable<Note>, cats: Categories): { byId: Map<string, number>; none: number } {
  const byId = new Map<string, number>()
  let none = 0
  for (const n of items) {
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
export function newCategory(name: string, opts: { color?: NoteColor; icon?: string; parentId?: string; order?: number } = {}): Note {
  return {
    ...emptyNote(),
    kind: CATEGORY_KIND,
    title: name.trim().slice(0, MAX_CATEGORY_NAME),
    color: opts.color ?? 'default',
    ...(opts.icon && { icon: opts.icon }),
    ...(opts.parentId && { parentId: opts.parentId }),
    ...(opts.order !== undefined && { order: opts.order }),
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
    if (isFiled(n) && n.category === id) notes.push({ id: n.id, category: parent })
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
      const c = newCategory(name, { color: p.color, icon: p.icon, parentId: parent || undefined, order: p.order })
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

/** A category's siblings, in the order shown: the top level, or the other subcategories of its parent. */
function siblingsOf(cats: Categories, id: string): Note[] {
  const parent = cats.parentOf(id)
  return parent ? (cats.tree.find((n) => n.category.id === parent.id)?.children ?? []) : cats.tree.map((n) => n.category)
}

/**
 * Put category `id` where `targetId` is (both at the same level): the new order of every sibling
 * whose place changes. The first reorder numbers them all, so from then on the list is in your order.
 */
export function reorderCategories(cats: Categories, id: string, targetId: string): { id: string; order: number }[] {
  const list = siblingsOf(cats, id)
  const from = list.findIndex((c) => c.id === id)
  const to = list.findIndex((c) => c.id === targetId)
  if (from < 0 || to < 0 || from === to) return []
  const next = [...list]
  next.splice(to, 0, ...next.splice(from, 1))
  return next.flatMap((c, i) => (c.order === i ? [] : [{ id: c.id, order: i }]))
}

/** Move a category one place up (-1) or down (1) among its siblings; none at the ends. */
export function moveCategory(cats: Categories, id: string, delta: -1 | 1): { id: string; order: number }[] {
  const list = siblingsOf(cats, id)
  const target = list[list.findIndex((c) => c.id === id) + delta]
  return target ? reorderCategories(cats, id, target.id) : []
}

/** Where a category sits among its siblings: whether it can move up or down. */
export function categoryPlace(cats: Categories, id: string): { first: boolean; last: boolean } {
  const list = siblingsOf(cats, id)
  const i = list.findIndex((c) => c.id === id)
  return { first: i <= 0, last: i === list.length - 1 }
}
