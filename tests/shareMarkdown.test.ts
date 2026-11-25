import { describe, expect, it } from 'vitest'
import { renderMarkdown, safeHref, type MiniDocument, type MiniNode } from '../src/share/renderMarkdown'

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

const ALLOWED = new Set(['p', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'code', 'pre', 'a', 'span', 'br', 'hr', 'ul', 'ol', 'li', 'input', 'blockquote', 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'sup', 'section'])

describe('a shared note shows its Markdown', () => {
  it('as a table, with its alignment and inline formatting', () => {
    expect(html('| Item | Qty | Price |\n|:--|:-:|--:|\n| **Tea** | 2 | `£3` |\n| Milk | 1 | £1 |')).toBe(
      '<div class="table"><table><thead><tr><th class="align-left">Item</th><th class="align-center">Qty</th><th class="align-right">Price</th></tr></thead>' +
        '<tbody><tr><td class="align-left"><strong>Tea</strong></td><td class="align-center">2</td><td class="align-right"><code>£3</code></td></tr>' +
        '<tr><td class="align-left">Milk</td><td class="align-center">1</td><td class="align-right">£1</td></tr></tbody></table></div>',
    )
  })

  it('with headings one level under the note title, paragraphs and emphasis', () => {
    expect(html('# Trip\n\nPack *light*, ~~twice~~ **once**.')).toBe('<h2>Trip</h2><p>Pack <em>light</em>, <del>twice</del> <strong>once</strong>.</p>')
    expect(html('###### Deep')).toBe('<h6>Deep</h6>')
  })

  it('with checklists as ticked or unticked boxes that can’t be changed', () => {
    expect(html('- [x] Coffee\n- [ ] Milk')).toBe(
      '<ul><li class="task"><input type="checkbox" disabled checked> Coffee</li><li class="task"><input type="checkbox" disabled> Milk</li></ul>',
    )
  })

  it('with nested and numbered lists, quotes, rules and code', () => {
    expect(html('3. three\n4. four\n   - inner')).toBe('<ol start="3"><li>three</li><li>four<ul><li>inner</li></ul></li></ol>')
    expect(html('> quoted\n\n---\n\n```js\nconst a = "<b>"\n```')).toBe('<blockquote><p>quoted</p></blockquote><hr><pre><code>const a = &quot;&lt;b&gt;&quot;</code></pre>')
  })

  it('with web and email links that open safely, and other addresses as plain text', () => {
    expect(html('[site](https://example.com/a?b=1) and [mail](mailto:me@example.com)')).toBe(
      '<p><a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer nofollow">site</a> and ' +
        '<a href="mailto:me@example.com" target="_blank" rel="noopener noreferrer nofollow">mail</a></p>',
    )
    // Attachments (relative) are plain text; the parser itself already drops javascript: and data: links.
    expect(html('[file](/api/files/abc) [x](javascript:alert(1)) [d](data:text/html,hi)')).toBe('<p><span>file</span> x d</p>')
  })

  it('with pictures as their description, never loaded', () => {
    expect(html('![A red door](https://tracker.example/pixel.png)')).toBe('<p><span class="img">[A red door]</span></p>')
  })
})

describe('a shared note can’t put its own markup on the page', () => {
  const hostile = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    'text <iframe src="https://evil.example"></iframe> more',
    '<a href="javascript:alert(1)">click</a>',
    '[x](javascript:alert(1)) [y](JAVASCRIPT:alert(1)) [z](  javascript:alert(1))',
    '<style>body{display:none}</style>',
    '| <b>h</b> |\n|---|\n| <svg onload=alert(1)> |',
    '- [ ] <form action="https://evil.example"><input name=p></form>',
  ].join('\n\n')

  it('raw HTML shows as the text it is', () => {
    const out = render(hostile)
    expect(out.textContent).toContain('<script>alert(1)</script>')
    expect(out.textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('only elements from the allowlist are made, and links only to http(s) or mailto', () => {
    const out = render(hostile)
    expect(out.tags().filter((t) => !ALLOWED.has(t))).toEqual([])
    const hrefs = (n: FakeNode): string[] => [...n.attrs.filter(([k]) => k === 'href').map(([, v]) => v), ...n.children.flatMap(hrefs)]
    expect(hrefs(out)).toEqual([])
    // The only attributes ever set are these.
    const names = (n: FakeNode): string[] => [...n.attrs.map(([k]) => k), ...n.children.flatMap(names)]
    const all = names(render(`${hostile}\n\n[ok](https://example.com "t")\n\nThen:\n\n5. c\n6. d\n\n- [x] done`))
    expect([...new Set(all)].sort()).toEqual(['checked', 'disabled', 'href', 'rel', 'start', 'target', 'title', 'type'])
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
