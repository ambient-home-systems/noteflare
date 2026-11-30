import { describe, expect, it } from 'vitest'
import { dedupeKey, fileInCategories, freshNotes, isMarkdownPath, linkFree, linkImported, parseMarkdown, type ParsedNote } from '../src/lib/importMarkdown'
import { buildCategories, newCategory, planCategoryImport } from '../src/lib/categories'
import { markdownEntries, toMarkdownFile } from '../src/lib/exportNotes'
import { emptyNote } from '../src/lib/noteModel'

describe('parseMarkdown', () => {
  it('uses frontmatter title, tags (list and inline), pinned; strips frontmatter', () => {
    const src = '﻿---\r\ntitle: "Kế hoạch Q4"\r\ntags:\r\n  - work\r\n  - "#urgent"\r\npinned: true\r\nauthor: x\r\n---\r\n\r\nNội dung\r\n'
    const n = parseMarkdown('Vault/Work/plan.md', src)
    expect(n.title).toBe('Kế hoạch Q4')
    expect(n.body).toBe('Nội dung')
    expect(n.labels).toEqual(['work', 'urgent', 'Work'])
    expect(n.pinned).toBe(true)
    expect(n.archived).toBe(false)
  })

  it('reads created and updated dates back from an export', () => {
    const n = parseMarkdown('a/x.md', '---\ntitle: x\ncreated: 2020-01-01T00:00:00.000Z\nupdated: 2021-01-01T00:00:00.000Z\n---\nbody', 5)
    expect(n).toMatchObject({ createdAt: Date.UTC(2020, 0, 1), modifiedAt: Date.UTC(2021, 0, 1) })
    expect(parseMarkdown('a/y.md', 'body', 5)).toMatchObject({ createdAt: undefined, modifiedAt: 5 })
  })

  it('takes the first H1 as title and removes it from the body', () => {
    const n = parseMarkdown('notes/a.md', '# Đi chợ\n\n- [ ] Rau\n', 1)
    expect(n.title).toBe('Đi chợ')
    expect(n.body).toBe('- [ ] Rau')
    expect(n.labels).toEqual([])
    expect(n.modifiedAt).toBe(1)
  })

  it('falls back to the file name and keeps nested folders as one label', () => {
    const n = parseMarkdown('Root/Projects/2026/ý tưởng.markdown', 'Chỉ có nội dung', 0)
    expect(n.title).toBe('ý tưởng')
    expect(n.labels).toEqual(['Projects/2026'])
  })

  it('reads a known color and ignores unknown ones', () => {
    expect(parseMarkdown('x.md', '---\ncolor: sage\n---\nz').color).toBe('sage')
    expect(parseMarkdown('x.md', '---\ncolor: neon\n---\nz').color).toBe('default')
  })

  it('handles inline tag arrays and comma strings', () => {
    expect(parseMarkdown('x.md', '---\ntags: [a, "b c"]\n---\nz').labels).toEqual(['a', 'b c'])
    expect(parseMarkdown('x.md', '---\ntags: a, b\n---\nz').labels).toEqual(['a', 'b'])
  })

  it('does not treat a horizontal rule mid-file as frontmatter', () => {
    const n = parseMarkdown('x.md', 'Đầu\n\n---\n\nCuối')
    expect(n.body).toBe('Đầu\n\n---\n\nCuối')
  })

  it('keeps the text between two rules when a file opens with one', () => {
    for (const src of ['---\n\n# one\n\ntext\n\n---\n\n# two', '---\nJust a line\n---\nrest', '---\n# only a heading\n---\nrest', '---\n\n---\nrest']) {
      expect(parseMarkdown('x.md', src), JSON.stringify(src)).toMatchObject({ title: 'x', body: src })
    }
  })

  it('still reads front matter with comments, nested and many-word keys, and a closing ...', () => {
    const n = parseMarkdown('x.md', '---\n# exported\ntitle: Plan\ndate created: 2020-01-01\n\naliases:\n- one\nmeta:\n  deep: 1\n...\nbody')
    expect(n).toMatchObject({ title: 'Plan', body: 'body' })
  })

  it('gets back a body that opens with a rule from its own export', () => {
    const body = '---\n\n# one\n\ntext\n\n---\n\n# two'
    const note = { ...emptyNote(), id: 'n1', title: 'Rules', body }
    expect(parseMarkdown('NoteFlare/Rules.md', toMarkdownFile(note))).toMatchObject({ title: 'Rules', body })
  })

  it('reads front matter once: a body that opens with a rule keeps it', () => {
    const n = parseMarkdown('x.md', '---\ntitle: Plan\n---\n\n---\n\n# one\n\n---\n\nend')
    expect(n).toMatchObject({ title: 'Plan', body: '---\n\n# one\n\n---\n\nend' })
  })
})

describe('isMarkdownPath', () => {
  it('accepts markdown, skips tool folders and other files', () => {
    expect(isMarkdownPath('Vault/a.md')).toBe(true)
    expect(isMarkdownPath('Vault/a.MARKDOWN')).toBe(true)
    expect(isMarkdownPath('Vault/.obsidian/workspace.md')).toBe(false)
    expect(isMarkdownPath('repo/node_modules/x/README.md')).toBe(false)
    expect(isMarkdownPath('__MACOSX/._a.md')).toBe(false)
    expect(isMarkdownPath('Vault/img.png')).toBe(false)
  })
})

it('dedupeKey ignores surrounding whitespace', () => {
  expect(dedupeKey({ title: ' A ', body: 'b\n' })).toBe(dedupeKey({ title: 'A', body: 'b' }))
})

it('shortens a long folder label to whole folder names', () => {
  const n = parseMarkdown('Vault/workshops/VibecodeKit/VibecodeKit/skills/general-purpose/a.md', 'x')
  expect(n.labels).toEqual(['VibecodeKit/skills/general-purpose'])
  const deep = parseMarkdown(`Vault/${'x'.repeat(60)}/a.md`, 'x')
  expect(deep.labels).toEqual(['x'.repeat(40)])
})

describe('categories in Markdown', () => {
  it('reads `category` from the frontmatter, as a path or a list, and leaves the folder out of the labels', () => {
    const a = parseMarkdown('Export/Work/Clients/acme.md', '---\ntitle: Acme\ncategory: "Work/Clients"\n---\nbody')
    expect(a.categoryPath).toEqual(['Work', 'Clients'])
    expect(a.labels).toEqual([])
    expect(parseMarkdown('x/a.md', '---\ncategory: [ "A/B", C ]\n---\n').categoryPath).toEqual(['A/B', 'C'])
    expect(parseMarkdown('x/a.md', '---\ncategory: Home\n---\n').categoryPath).toEqual(['Home'])
    // Deeper than a subcategory: the rest folds into the subcategory's name.
    expect(parseMarkdown('x/a.md', '---\ncategory: a/b/c\n---\n').categoryPath).toEqual(['a', 'b/c'])
    expect(parseMarkdown('x/a.md', '---\ncategory: ""\n---\n').categoryPath).toBeUndefined()
  })

  it('turns folders into categories when asked, deeper folders into a label', () => {
    const opts = { foldersAsCategories: true }
    expect(parseMarkdown('Vault/Work/plan.md', 'x', 0, opts)).toMatchObject({ categoryPath: ['Work'], labels: [] })
    expect(parseMarkdown('Vault/Work/Clients/Acme/2026/plan.md', 'x', 0, opts)).toMatchObject({ categoryPath: ['Work', 'Clients'], labels: ['Acme/2026'] })
    expect(parseMarkdown('Vault/top.md', 'x', 0, opts).categoryPath).toBeUndefined()
    // The frontmatter wins over the folder.
    expect(parseMarkdown('Vault/Work/plan.md', '---\ncategory: Home\n---\nx', 0, opts).categoryPath).toEqual(['Home'])
    // Without the option, folders stay labels as before.
    expect(parseMarkdown('Vault/Work/plan.md', 'x', 0)).toMatchObject({ labels: ['Work'] })
    expect(parseMarkdown('Vault/Work/plan.md', 'x', 0).categoryPath).toBeUndefined()
  })

  it('makes one category item per name, parents first, and points the notes at them', () => {
    const parsed = fileInCategories([
      parseMarkdown('V/Work/Clients/a.md', 'a', 0, { foldersAsCategories: true }),
      parseMarkdown('V/work/b.md', 'b', 0, { foldersAsCategories: true }),
      parseMarkdown('V/c.md', 'c', 0, { foldersAsCategories: true }),
    ])
    const cats = parsed.filter((p) => p.kind === 'category')
    expect(cats.map((c) => c.title)).toEqual(['Work', 'Clients'])
    expect(cats[1].parentId).toBe(cats[0].sourcePath)
    const byTitle = (t: string) => parsed.find((p) => p.body === t)!
    expect(byTitle('a').category).toBe(cats[1].sourcePath)
    // "work" and "Work" are the same category.
    expect(byTitle('b').category).toBe(cats[0].sourcePath)
    expect(byTitle('c').category).toBeUndefined()
    expect(parsed.some((p) => 'categoryPath' in p)).toBe(false)

    // Into a notebook that already has Work: it is reused, Clients is made inside it.
    const work = newCategory('Work')
    const { create, ids } = planCategoryImport(parsed, buildCategories([work]))
    expect(create.map((c) => [c.title, c.parentId])).toEqual([['Clients', work.id]])
    expect(ids.get(cats[0].sourcePath)).toBe(work.id)
  })

  it('reads back what the export writes', () => {
    const note = { ...emptyNote(), title: 'Plan', body: 'b' }
    expect(parseMarkdown('NoteFlare/Work/Clients/Plan.md', toMarkdownFile(note, ['Work', 'Clients'])).categoryPath).toEqual(['Work', 'Clients'])
    expect(parseMarkdown('NoteFlare/a/Plan.md', toMarkdownFile(note, ['a/b', 'c'])).categoryPath).toEqual(['a/b', 'c'])
    expect(toMarkdownFile(note)).not.toContain('category:')
  })
})

describe('linkImported', () => {
  const href = (id: string) => `/notes/note/${id}`
  const md = (sourcePath: string, body: string, title = sourcePath.split('/').pop()!.replace(/\.md$/, '')): ParsedNote => ({
    title, body, color: 'default', labels: [], pinned: false, archived: false, modifiedAt: 1, sourcePath,
  })
  const run = (notes: ParsedNote[]) => {
    const ids = new Map(notes.map((n, i) => [n.sourcePath, `id-${i}`]))
    return linkImported(notes, ids, href).map((n) => n.body)
  }

  it('turns relative Markdown links into note links, up and down folders, with encoded names', () => {
    const [a, b, c] = run([
      md('Vault/Index.md', '[plan](Work/Trip%20plan.md) and [packing](./Work/Lists/Packing.md#top)'),
      md('Vault/Work/Trip plan.md', '[home](../Index.md)'),
      md('Vault/Work/Lists/Packing.md', '[up](../../Index.md) [web](https://example.com/a.md) [missing](Nope.md) [root](/a.md)'),
    ])
    expect(a).toBe('[plan](/notes/note/id-1) and [packing](/notes/note/id-2)')
    expect(b).toBe('[home](/notes/note/id-0)')
    expect(c).toBe('[up](/notes/note/id-0) [web](https://example.com/a.md) [missing](Nope.md) [root](/a.md)')
  })

  it('turns wikilinks into note links: alias, heading dropped, path-qualified, same names in two folders', () => {
    const [a, , , d] = run([
      md('V/Home.md', '[[Plan]], [[plan|the plan]], [[Plan#Steps]], [[Work/Notes]], [[Nobody]]'),
      md('V/Plan.md', ''),
      md('V/Work/Notes.md', ''),
      md('V/Home/Notes.md', 'Mine: [[Notes]]'),
    ])
    expect(a).toBe('[Plan](/notes/note/id-1), [the plan](/notes/note/id-1), [Plan](/notes/note/id-1), [Notes](/notes/note/id-2), [[Nobody]]')
    // Two files named Notes: the one beside the linking note.
    expect(d).toBe('Mine: [Notes](/notes/note/id-3)')
    const [e] = run([md('V/X.md', '[[Notes]]'), md('V/deep/er/Notes.md', ''), md('V/a/Notes.md', '')])
    expect(e).toBe('[Notes](/notes/note/id-2)')
  })

  it('leaves embeds and code alone', () => {
    const body = '![[Plan]] `[[Plan]]` and `[x](Plan.md)`\n```\n[[Plan]]\n[y](Plan.md)\n```'
    expect(run([md('V/A.md', body), md('V/Plan.md', '')])[0]).toBe(body)
  })

  it('points NoteFlare links at the new ids of a restored backup, in any notebook form', () => {
    const old = '11111111-2222-4333-8444-555555555555'
    const other = '99999999-2222-4333-8444-555555555555'
    const [a] = run([md('x', `[b](/nb/protected/notes/note/${old}) [gone](/notes/note/${other})`), md(old, '')])
    expect(a).toBe(`[b](/notes/note/id-1) [gone](/notes/note/${other})`)
  })

  it('keeps a round trip through Markdown export and import linked', () => {
    const A = '11111111-2222-4333-8444-555555555555'
    const B = '22222222-2222-4333-8444-555555555555'
    const notes = [
      { ...emptyNote(), id: A, title: 'Trip plan (v2)', category: 'w', body: `Back to [index](/notes/note/${B})` },
      { ...emptyNote(), id: B, title: 'Index', body: `See [the plan](/notes/note/${A})` },
    ]
    const files = markdownEntries(notes, 'NoteFlare', undefined, (n) => (n.category ? ['Work'] : []))
    const parsed = files.map((f) => parseMarkdown(f.name, new TextDecoder().decode(f.data)))
    const ids = new Map(parsed.map((p, i) => [p.sourcePath, `new-${i}`]))
    const back = linkImported(parsed, ids, href)
    expect(back.map((p) => [p.title, p.body])).toEqual([
      ['Trip plan (v2)', 'Back to [index](/notes/note/new-1)'],
      ['Index', 'See [the plan](/notes/note/new-0)'],
    ])
  })
})

describe('duplicates ignore where links point', () => {
  it('reads a wikilink, a relative link and a note link to the same text as the same note', () => {
    expect(linkFree('See [[Plan|the plan]] and [x](Work/Plan.md)')).toBe('See [the plan]() and [x]()')
    expect(linkFree('See [the plan](/notes/note/abc) and [x](/notes/note/def)')).toBe('See [the plan]() and [x]()')
    expect(linkFree('[web](https://example.com) `[[code]]`')).toBe('[web](https://example.com) `[[code]]`')
  })

  it('finds nothing new when the same linked files are imported twice', () => {
    const file = (body: string): ParsedNote => ({ title: 'Menu', body, color: 'default', labels: [], pinned: false, archived: false, modifiedAt: 1, sourcePath: 'V/Menu.md' })
    const imported = { title: 'Menu', body: 'From [Recipes](/notes/note/11111111-2222-4333-8444-555555555555)' }
    expect(freshNotes([file('From [[Recipes]]')], [imported])).toEqual([])
    expect(freshNotes([file('From [[Soups]]')], [imported])).toHaveLength(1)
  })
})
