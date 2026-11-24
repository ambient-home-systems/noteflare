/**
 * Bookmarks as a browser bookmarks file (the Netscape format every browser, linkding and most
 * bookmark services import). Categories become folders, subcategories folders inside them; tags,
 * the saved date and "read later" go in the attributes linkding reads (TAGS, ADD_DATE, TOREAD).
 * The description and your notes go in <DD>. Like the Markdown export, the file is not encrypted.
 */
import { isBookmark } from './bookmarks'
import type { Categories } from './categories'
import type { Note } from './noteModel'

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const seconds = (ms: number) => Math.floor(ms / 1000)

function entry(b: Note, indent: string): string[] {
  const info = b.bookmark!
  const attrs = [
    `HREF="${escape(info.url)}"`,
    `ADD_DATE="${seconds(b.createdAt)}"`,
    `LAST_MODIFIED="${seconds(b.updatedAt)}"`,
    ...(b.labels.length ? [`TAGS="${escape(b.labels.join(','))}"`] : []),
    ...(info.unread ? ['TOREAD="1"'] : []),
  ]
  const lines = [`${indent}<DT><A ${attrs.join(' ')}>${escape(b.title || info.url)}</A>`]
  const about = [info.description, b.body].map((s) => s?.trim()).filter(Boolean).join('\n\n')
  if (about) lines.push(`${indent}<DD>${escape(about)}`)
  return lines
}

/** The file's text: every bookmark not in the trash (archived ones too), in category folders, newest first. */
export function bookmarksHtml(items: Iterable<Note>, cats: Categories, now = Date.now()): string {
  const all = [...items].filter((n) => isBookmark(n) && !n.trashedAt && n.bookmark).sort((a, b) => b.createdAt - a.createdAt)
  const known = (id: string | undefined) => (id && cats.byId.has(id) ? id : undefined)
  const inFolder = (id: string | undefined) => all.filter((b) => known(b.category) === id)
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file. -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ]
  const folder = (c: Note, indent: string, children: Note[]) => {
    const inside = [...inFolder(c.id).flatMap((b) => entry(b, `${indent}    `))]
    for (const child of children) {
      const sub = inFolder(child.id).flatMap((b) => entry(b, `${indent}        `))
      if (!sub.length) continue
      inside.push(`${indent}    <DT><H3 ADD_DATE="${seconds(child.createdAt)}">${escape(child.title)}</H3>`, `${indent}    <DL><p>`, ...sub, `${indent}    </DL><p>`)
    }
    if (!inside.length) return
    lines.push(`${indent}<DT><H3 ADD_DATE="${seconds(c.createdAt)}" LAST_MODIFIED="${seconds(now)}">${escape(c.title)}</H3>`, `${indent}<DL><p>`, ...inside, `${indent}</DL><p>`)
  }
  for (const node of cats.tree) folder(node.category, '    ', node.children)
  lines.push(...inFolder(undefined).flatMap((b) => entry(b, '    ')))
  lines.push('</DL><p>', '')
  return lines.join('\n')
}

/** How many bookmarks the file would hold. */
export const exportableBookmarks = (items: Iterable<Note>) => [...items].filter((n) => isBookmark(n) && !n.trashedAt && n.bookmark).length
