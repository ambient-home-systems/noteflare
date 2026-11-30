import { describe, expect, it } from 'vitest'
import { ALLOWED_TAGS, ENGLISH_LABELS, renderMarkdown, safeHref, type MiniDocument, type MiniNode } from '../src/share/renderMarkdown'

/** A document that records what the renderer builds and prints it as HTML, escaping all text. */
class FakeNode implements MiniNode {
  children: FakeNode[] = []
  attrs: [string, string][] = []
  className = ''
  constructor(
    readonly tag: string | null,
    public value = '',
  ) {}
  appendChild(node: MiniNode) {
    this.children.push(node as FakeNode)
    return node
  }
  setAttribute(name: string, value: string) {
    this.attrs.push([name, value])
  }
  get textContent() {
    return this.tag === '#text' ? this.value : this.children.map((c) => c.textContent).join('')
  }
  set textContent(value: string | null) {
    this.children = [new FakeNode('#text', value ?? '')]
  }
  html(): string {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    if (this.tag === '#text') return esc(this.value)
    const inner = this.children.map((c) => c.html()).join('')
    if (this.tag === null) return inner
    const attrs = [...(this.className ? [['class', this.className] as [string, string]] : []), ...this.attrs].map(([k, v]) => (v ? ` ${k}="${esc(v)}"` : ` ${k}`)).join('')
    return ['br', 'hr', 'input'].includes(this.tag) ? `<${this.tag}${attrs}>` : `<${this.tag}${attrs}>${inner}</${this.tag}>`
  }
  tags(): string[] {
    return [...(this.tag && this.tag !== '#text' ? [this.tag] : []), ...this.children.flatMap((c) => c.tags())]
  }
}
const doc: MiniDocument = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
  createDocumentFragment: () => new FakeNode(null),
}
const render = (md: string) => renderMarkdown(md, doc) as FakeNode
const html = (md: string) => render(md).html()

const ALLOWED = new Set<string>(ALLOWED_TAGS)

describe('a shared note shows its Markdown', () => {
  it('as a table, with its alignment and inline formatting', () => {
    expect(html('| Item | Qty | Price |\n|:--|:-:|--:|\n| **Tea** | 2 | `£3` |\n| Milk | 1 | £1 |')).toBe(
      '<div class="table"><table><thead><tr><th>Item</th><th class="align-center">Qty</th><th class="align-right">Price</th></tr></thead>' +
        '<tbody><tr><td><strong>Tea</strong></td><td class="align-center">2</td><td class="align-right"><code>£3</code></td></tr>' +
        '<tr><td>Milk</td><td class="align-center">1</td><td class="align-right">£1</td></tr></tbody></table></div>',
    )
  })

  it('with headings 1–3 one level under the note title, paragraphs, line breaks and emphasis', () => {
    expect(html('# Trip\n\nPack *light*, ~~twice~~ **once**.\nThen _go_.')).toBe('<h2>Trip</h2><p>Pack <em>light</em>, <del>twice</del> <strong>once</strong>.<br>Then <em>go</em>.</p>')
    expect(html('## Two\n### Three')).toBe('<h3>Two</h3><h4>Three</h4>')
    // Deeper headings aren't in the subset: plain text.
    expect(html('#### Deep')).toBe('<p>#### Deep</p>')
    expect(html('snake_case_name stays')).toBe('<p>snake_case_name stays</p>')
  })

  it('with checklists as ☐ and ☑, which nothing can tick', () => {
    expect(html('- [x] Coffee\n- [ ] Milk')).toBe('<ul><li class="task">☑ Coffee</li><li class="task">☐ Milk</li></ul>')
  })

  it('with nested and numbered lists, quotes, rules and code', () => {
    expect(html('3. three\n4. four\n   - inner')).toBe('<ol start="3"><li>three</li><li>four<ul><li>inner</li></ul></li></ol>')
    expect(html('> quoted\n\n---\n\n```js\nconst a = "<b>"\n```')).toBe('<blockquote><p>quoted</p></blockquote><hr><pre><code>const a = &quot;&lt;b&gt;&quot;</code></pre>')
  })

  it('with a first line of --- as a rule, the text under it kept (as in the app)', () => {
    expect(html('---\n\n## one\n\ntext\n\n---\n\nmore')).toBe('<hr><h3>one</h3><p>text</p><hr><p>more</p>')
  })

  it('with web and email links that open safely, and other addresses as plain text', () => {
    expect(html('[site](https://example.com/a?b=1) and [mail](mailto:me@example.com)')).toBe(
      '<p><a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer nofollow">site</a> and ' +
        '<a href="mailto:me@example.com" target="_blank" rel="noopener noreferrer nofollow">mail</a></p>',
    )
    expect(html('[file](/api/files/abc) [x](javascript:alert(1)) [d](data:text/html,hi)')).toBe('<p><span>file</span> <span>x</span> <span>d</span></p>')
  })

  it('without pictures: each says "Image not shared", and the end says how many were left out', () => {
    expect(html('![A red door](https://tracker.example/pixel.png)')).toBe('<p><span class="img">Image not shared</span></p><p class="img">1 image not included in this link.</p>')
  })

  it('a note with bold, a checklist, a table and an image', () => {
    const note = [
      'Shopping for **Saturday**',
      '',
      '- [ ] eggs',
      '- [x] bread',
      '',
      '| Shop | When |',
      '|---|---|',
      '| Market | 9:00 |',
      '',
      '![receipt](/api/files/11111111-2222-4333-8444-555555555555#w=1440&h=900&t=22222222-3333-4444-8555-666666666666)',
      '![](/api/files/33333333-2222-4333-8444-555555555555)',
    ].join('\n')
    const out = render(note)
    const page = out.html()
    expect(page).toContain('<strong>Saturday</strong>')
    expect(page).toContain('☐ eggs')
    expect(page).toContain('☑ bread')
    expect(page).toContain('<table>')
    expect(page).toContain('Image not shared')
    expect(page).toContain('2 images not included in this link.')
    for (const leak of ['![', '](', '/api/files/']) expect(out.textContent).not.toContain(leak)
  })
})

describe('a shared note can’t put its own markup on the page', () => {
  const hostile = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    'text <iframe src="https://evil.example"></iframe> more',
    '<a href="javascript:alert(1)">click</a>',
    '[x](javascript:alert(1)) [y](JAVASCRIPT:alert(1)) [z](  javascript:alert(1)) <javascript:alert(1)>',
    '<style>body{display:none}</style>',
    '| <b>h</b> |\n|---|\n| <svg onload=alert(1)> |',
    '- [ ] <form action="https://evil.example"><input name=p></form>',
    '&lt;script&gt; &amp; &#60;img&#62; &quot;',
    '[**nested [link](javascript:x)**](https://ok.example)',
    '> > > > > > > > > > deep',
    '*'.repeat(500) + 'x' + '*'.repeat(500),
  ].join('\n\n')

  it('raw HTML and entities show as the text they are', () => {
    const out = render(hostile)
    expect(out.textContent).toContain('<script>alert(1)</script>')
    expect(out.textContent).toContain('<img src=x onerror=alert(1)>')
    expect(out.textContent).toContain('&lt;script&gt; &amp; &#60;img&#62; &quot;')
  })

  it('only elements from the allowlist are made, and links only to http(s) or mailto', () => {
    const out = render(hostile)
    expect(out.tags().filter((t) => !ALLOWED.has(t))).toEqual([])
    const hrefs = (n: FakeNode): string[] => [...n.attrs.filter(([k]) => k === 'href').map(([, v]) => v), ...n.children.flatMap(hrefs)]
    expect(hrefs(out).every((h) => /^(https?:|mailto:)/.test(h))).toBe(true)
    // On hostile input, the only attributes ever set are a link's.
    const names = (n: FakeNode): string[] => [...n.attrs.map(([k]) => k), ...n.children.flatMap(names)]
    expect([...new Set(names(out))].filter((a) => !['href', 'rel', 'target'].includes(a))).toEqual([])
    // And with an ordered list starting elsewhere, `start` too; nothing else, ever.
    const all = names(render(`${hostile}\n\n[ok](https://example.com "t")\n\n5. c\n6. d\n\n- [x] done`))
    expect([...new Set(all)].sort()).toEqual(['href', 'rel', 'start', 'target'])
  })
})

describe('safeHref', () => {
  it('keeps http, https and mailto addresses and refuses the rest', () => {
    expect(safeHref('https://example.com')).toBe('https://example.com/')
    expect(safeHref('HTTP://EXAMPLE.com/x')).toBe('http://example.com/x')
    expect(safeHref('mailto:a@b.c')).toBe('mailto:a@b.c')
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', '/api/files/1', '#top', 'example.com', ''])
      expect(safeHref(bad), bad).toBeNull()
  })
})

describe('links to other notes on a shared page', () => {
  const id = '3f2c0000-1111-4222-8333-444444444444'
  const nb = '8a410000-1111-4222-8333-444444444444'
  it('shows them as plain text, never as a link', () => {
    for (const href of [`/notes/note/${id}`, `/nb/${nb}/notes/note/${id}`, `/nb/protected/notes/note/${id}`]) {
      expect(safeHref(href)).toBeNull()
      const out = renderMarkdown(`See [Trip plan](${href}) today`, doc) as FakeNode
      expect(out.tags()).not.toContain('a')
      expect(out.html()).not.toContain('href')
      expect(out.textContent).toContain('See Trip plan today')
    }
  })
})

describe('Contents on a shared page', () => {
  const withContents = (md: string) => renderMarkdown(md, doc, { ...ENGLISH_LABELS, contents: 'Contents' }) as FakeNode
  const buttons = (n: FakeNode): FakeNode[] => [...(n.tag === 'button' ? [n] : []), ...n.children.flatMap(buttons)]
  const attr = (n: FakeNode, name: string) => n.attrs.find(([k]) => k === name)?.[1]

  it('starts with a folded list of the headings, as buttons, indented by nesting', () => {
    const out = withContents('# **Plan**\n\ntext\n\n### Detail\n\n# Later')
    expect(out.html()).toMatch(/^<details class="toc"><summary>Contents<\/summary><ul>/)
    expect(out.html()).toContain(
      '<li class="d0"><button type="button" data-h="0">Plan</button></li><li class="d1"><button type="button" data-h="1">Detail</button></li><li class="d0"><button type="button" data-h="2">Later</button></li>',
    )
    expect(out.html()).toContain('</details><h2><strong>Plan</strong></h2>')
  })

  it('makes no list for two headings, or for a page that passes no label', () => {
    expect(withContents('# A\n\n# B').tags()).not.toContain('details')
    expect(render('# A\n\n# B\n\n# C').tags()).not.toContain('details')
    expect(html('# A\n\n## B\n\n### C')).toBe('<h2>A</h2><h3>B</h3><h4>C</h4>')
  })

  it('lists only the top-level headings, numbered as the page finds them', () => {
    const list = buttons(withContents('# A\n\n> # Quoted\n\n## B\n\n# C'))
    expect(list.map((b) => [b.textContent, attr(b, 'data-h')])).toEqual([
      ['A', '0'],
      ['B', '1'],
      ['C', '2'],
    ])
  })

  it('leaves out a heading without text, and the later entries still point at their own headings', () => {
    const list = buttons(withContents('# A\n\n# #\n\n# B\n\n# C'))
    expect(list.map((b) => [b.textContent, attr(b, 'data-h')])).toEqual([
      ['A', '0'],
      ['B', '2'],
      ['C', '3'],
    ])
  })

  it('holds no links, makes only allowed elements, and sets no attributes beyond its own', () => {
    const out = withContents('# One\n\n## Two\n\n# Three [x](https://example.com)\n\n5. c\n6. d\n\n- [x] done')
    const details = out.children[0]
    expect(details.tags()).not.toContain('a')
    expect(details.html()).not.toContain('href')
    expect(out.tags().filter((t) => !ALLOWED.has(t))).toEqual([])
    const names = (n: FakeNode): string[] => [...n.attrs.map(([k]) => k), ...n.children.flatMap(names)]
    expect([...new Set(names(out))].sort()).toEqual(['data-h', 'href', 'rel', 'start', 'target', 'type'])
  })

  it('shows a hostile heading in the list as the text it is', () => {
    const out = withContents('# <img src=x onerror=alert(1)>\n\n# B\n\n# C')
    expect(buttons(out)[0].textContent).toBe('<img src=x onerror=alert(1)>')
    expect(out.tags().filter((t) => !ALLOWED.has(t))).toEqual([])
  })
})

describe('pictures a link shares (docs/PLAN.md section 19g)', () => {
  const ID = '0b0e5a3e-1c1d-4f6e-9a7b-2c3d4e5f6a7b'
  const OTHER = '1b0e5a3e-1c1d-4f6e-9a7b-2c3d4e5f6a7b'
  const draw = (md: string, shared: string[]) => (renderMarkdown(md, doc, { ...ENGLISH_LABELS, shared, loading: 'Loading picture…' }) as FakeNode).html()

  it('gives a shared picture a placeholder naming its file, and nothing it could load', () => {
    expect(draw(`![the view](/api/files/${ID.toUpperCase()}#w=4&h=3)`, [ID])).toBe(`<p><span class="img pic" data-file="${ID}">the view</span></p>`)
    expect(draw(`![](/api/blobs/${ID})`, [ID])).toBe(`<p><span class="img pic" data-file="${ID}">Loading picture…</span></p>`)
  })

  it('leaves out pictures the link doesn’t list, videos, and anything that isn’t a stored file', () => {
    const out = draw(`![a](/api/files/${OTHER}) ![b](/api/files/${ID}#video=1&t=${OTHER}) ![c](https://example.com/${ID}) ![d](/api/files/${ID}/../x)`, [ID])
    expect(out).not.toContain('data-file')
    expect(out).toContain('4 images not included in this link.')
  })

  it('adds only data-file to the attributes the page can get', () => {
    const out = renderMarkdown(`# T\n\n![x](/api/files/${ID})\n\n[l](https://example.com)`, doc, { ...ENGLISH_LABELS, shared: [ID] }) as FakeNode
    const names = (n: FakeNode): string[] => [...n.attrs.map(([k]) => k), ...n.children.flatMap(names)]
    expect([...new Set(names(out))].sort()).toEqual(['data-file', 'href', 'rel', 'target'])
  })
})
