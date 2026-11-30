import { describe, expect, it, vi } from 'vitest'
import { markdownZip, noteFileName, noteHtml, noteMarkdown, noteMarkdownFile, noteNeeds, webPage, type NoteAssets } from '../src/lib/exportNote'
import { discardPrint, preparePrint, printHtml, printNeedsGesture, printNote, printPrepared, printUnavailable, PRINT_ROOT_ID, type PrintEnv } from '../src/lib/printNote'
import { parseMarkdown as importMarkdown } from '../src/lib/importMarkdown'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { editorMoreActions, type ActionContext } from '../src/lib/noteActions'
import { readZip } from '../src/lib/zip'
import { noteHref } from '../src/lib/noteLinks'
import { renderMath } from '../src/lib/mathRender'

const note = (patch: Partial<Note>): Note => ({ ...emptyNote(), ...patch })
const ID = '0b0e5a3e-1c1d-4f6e-9a7b-2c3d4e5f6a7b'
const PIC = `/api/blobs/${ID}#w=10&h=20`
const FILE = `/api/files/1b0e5a3e-1c1d-4f6e-9a7b-2c3d4e5f6a7b`
const DATA = 'data:image/png;base64,iVBORw0KGgo='
const words = { picture: 'picture', diagram: 'Diagram' }

/** A note with every kind of thing that could point outside the page. */
const everything = note({
  title: 'Trip <plan> & "notes"',
  body: [
    '# Day one',
    `![the cat](${PIC})`,
    '![remote](https://tracker.example.com/pixel.gif)',
    `[ticket.pdf (2 MB)](${FILE})`,
    '[a site](https://example.com/page) and [mail](mailto:a@example.com) and [bad](javascript:alert(1))',
    `[another note](${noteHref({ notebook: null, id: '1b0e5a3e-1c1d-4f6e-9a7b-2c3d4e5f6a7c' })})`,
    '<img src="https://evil.example.com/x.png" onerror="alert(1)"> <script>alert(1)</script> <iframe src="https://evil.example.com"></iframe>',
    '<link rel="stylesheet" href="https://evil.example.com/a.css">',
    'Euler: $e^{i\\pi}+1=0$',
    '```mermaid\ngraph TD; A-->B\n```',
    '```ts\nconst a = 1\n```',
    '- [x] done\n- [ ] to do',
  ].join('\n\n'),
})

const assets: NoteAssets = {
  picture: (src) => (src === PIC ? { url: DATA, width: 10, height: 20 } : null),
  math: (tex, display) => renderMath(tex, display, 'mathml'),
  diagram: () => ({ url: 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E', width: 100, height: 50 }),
  words,
}

describe('the note as HTML', () => {
  const html = noteHtml(everything, assets)

  it('has its title, escaped, and its text', () => {
    expect(html).toContain('<h1 class="nf-title">Trip &lt;plan&gt; &amp; &quot;notes&quot;</h1>')
    expect(html).toMatch(/<h1[^>]*>Day one<\/h1>/)
    expect(html).toContain('<input type="checkbox" disabled checked>')
  })

  it('draws pictures from the data it was given, and names those it wasn’t', () => {
    expect(html).toContain(`<img src="${DATA}" alt="the cat" width="10" height="20">`)
    expect(noteHtml(note({ body: `![the cat](${PIC})` }), { words })).toContain('<span class="nf-left-out">[the cat]</span>')
    expect(noteHtml(note({ body: `![](${PIC})` }), { words })).toContain('[picture]')
  })

  it('turns a picture from another site into a link, a file into its name, a note link into its words', () => {
    expect(html).toContain('<a href="https://tracker.example.com/pixel.gif" rel="noopener noreferrer">remote</a>')
    expect(html).toContain('<span class="nf-file">ticket.pdf (2 MB)</span>')
    expect(html).not.toContain(FILE)
    expect(html).toContain('<span class="nf-note-link">another note</span>')
    expect(html).toContain('<a href="https://example.com/page">a site</a>')
    expect(html).not.toContain('javascript:')
  })

  it('draws formulas and diagrams when it can, and shows them as written when it can’t', () => {
    expect(html).toContain('<math')
    expect(html).toContain('<figure class="nf-diagram"><img src="data:image/svg+xml')
    const plain = noteHtml(everything, { words })
    expect(plain).toContain('<code>$e^{i\\pi}+1=0$</code>')
    expect(plain).toContain('<pre><code>graph TD; A--&gt;B</code></pre>')
  })

  it('keeps raw HTML as text', () => {
    expect(html).not.toMatch(/<script|<iframe|<link|<img[^>]*onerror/i)
    expect(html).toContain('&lt;script&gt;')
  })
})

describe('the web page', () => {
  const page = webPage(everything, assets, { lang: 'en', leftOut: 'Left out: big.png' })

  it('loads nothing from outside: every picture is inside it, and its policy allows nothing else', () => {
    expect(page).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`)
    for (const [, src] of page.matchAll(/\ssrc="([^"]*)"/g)) expect(src.startsWith('data:'), src).toBe(true)
    expect(page).not.toMatch(/<script|<iframe|<link|<object|<embed|<img[^>]*onerror|srcset=|@import|url\(/i)
    for (const [, href] of page.matchAll(/\shref="([^"]*)"/g)) expect(href, href).toMatch(/^(?:https?:|mailto:|#)/)
  })

  it('carries its own styles, a title, and the list of what was left out', () => {
    expect(page).toMatch(/^<!DOCTYPE html>/)
    expect(page).toContain('<title>Trip &lt;plan&gt; &amp; &quot;notes&quot;</title>')
    expect(page).toContain('.nf-note {')
    expect(page).toContain('<p class="nf-left-out">Left out: big.png</p>')
    expect(page).toContain('<html lang="en">')
  })
})

describe('Markdown', () => {
  const plain = note({ title: 'Groceries', body: '- [ ] milk\n- [x] eggs', labels: ['home'], color: 'sage', pinned: true })

  it('a note without files is one .md file that reads back through the importer', async () => {
    const f = await noteMarkdownFile(plain, null, ['Errands'])
    expect(f).toMatchObject({ name: 'Groceries.md', type: 'text/markdown', missing: 0 })
    const back = importMarkdown(f.name, f.data as string)
    expect(back).toMatchObject({ title: 'Groceries', body: plain.body, labels: ['home'], color: 'sage', pinned: true, categoryPath: ['Errands'] })
  })

  it('a note with files is a .zip; files that can’t be loaded are counted, and the note still reads back', async () => {
    const withFile = note({ title: 'Trip', body: `Tickets: [ticket.pdf (2 MB)](${FILE})` })
    const f = await noteMarkdownFile(withFile, null)
    expect(f).toMatchObject({ name: 'Trip.zip', type: 'application/zip', missing: 1 })
    const files = await readZip(f.data as Uint8Array<ArrayBuffer>, () => true, 10_000_000)
    expect(files.map((x) => x.name)).toEqual(['Trip/Trip.md'])
    const back = importMarkdown(files[0].name, new TextDecoder().decode(files[0].data))
    expect(back.title).toBe('Trip')
  })

  it('several notes go in one .zip, in their folders', async () => {
    const { zip, missing } = await markdownZip([plain, note({ title: 'Ideas', body: 'x', category: 'c' })], null, {
      root: 'NoteFlare',
      folderOf: (n) => (n.category ? ['Work'] : []),
      maxFile: 1,
      maxTotal: 1,
    })
    expect(missing).toBe(0)
    expect((await readZip(zip, () => true, 10_000_000)).map((x) => x.name).sort()).toEqual(['NoteFlare/Groceries.md', 'NoteFlare/Work/Ideas.md'])
  })

  it('copies as Markdown with the title as a heading, and names files after the title or first line', () => {
    expect(noteMarkdown(plain)).toBe('# Groceries\n\n- [ ] milk\n- [x] eggs')
    expect(noteMarkdown(note({ body: 'just text' }))).toBe('just text')
    expect(noteFileName(note({ title: 'a/b: c', body: '' }))).toBe('a-b- c')
    expect(noteFileName(note({ title: '', body: '## First line\nmore' }))).toBe('First line')
  })
})

describe('what a note needs drawn', () => {
  it('finds its pictures with their descriptions, formulas, diagrams and code', () => {
    const needs = noteNeeds(everything.body)
    expect(needs.pictures).toEqual([{ src: PIC, alt: 'the cat' }])
    expect(needs).toMatchObject({ math: true, diagrams: ['graph TD; A-->B'], code: true })
    expect(noteNeeds('plain text')).toEqual({ pictures: [], math: false, diagrams: [], code: false })
  })
})

describe('printing', () => {
  /** Just enough of a page: the title is watched, so a test can say nobody set it. */
  function fakeEnv() {
    const titles: string[] = []
    const listeners = new Map<string, () => void>()
    const root = { id: '', innerHTML: '', removed: false, setAttribute() {}, remove() { root.removed = true }, querySelectorAll: () => [] as HTMLImageElement[] }
    let attached: typeof root | null = null
    const doc = {
      get title() { return 'NoteFlare' },
      set title(v: string) { titles.push(v) },
      createElement: () => root,
      getElementById: (id: string) => (attached && attached.id === id && !attached.removed ? attached : null),
      body: { append: (el: typeof root) => void (attached = el) },
    }
    const printed: string[] = []
    const win = {
      print: () => void printed.push(attached && !attached.removed ? attached.innerHTML : ''),
      addEventListener: (type: string, fn: () => void) => void listeners.set(type, fn),
      removeEventListener: (type: string) => void listeners.delete(type),
      setTimeout: vi.fn(),
    }
    return { env: { doc, win } as unknown as PrintEnv, titles, printed, root, listeners }
  }

  it('prints the note in an element of its own, leaves the page title alone, and takes the element away after', async () => {
    const { env, titles, printed, root, listeners } = fakeEnv()
    await printHtml('<h1 class="nf-title">Secret plan</h1>', env)
    expect(root.id).toBe(PRINT_ROOT_ID)
    expect(printed[0]).toContain('Secret plan')
    expect(printed[0]).toContain('<style>')
    expect(titles).toEqual([])
    expect(root.removed).toBe(false)
    listeners.get('afterprint')!()
    expect(root.removed).toBe(true)
  })
})

describe('printing where print() must come from the tap (WebKit: iPhone, iPad, Safari)', () => {
  const words = { picture: 'picture', diagram: 'Diagram' }
  /** A page whose elements come and go, and a print() that records what was on the page when it was called. */
  function page() {
    const body: { id: string; innerHTML: string; isConnected: boolean; remove(): void }[] = []
    const listeners = new Map<string, () => void>()
    const printed: string[] = []
    const doc = {
      createElement: () => {
        const el = {
          id: '',
          innerHTML: '',
          setAttribute() {},
          querySelectorAll: () => [],
          get isConnected() {
            return body.includes(el)
          },
          remove() {
            const i = body.indexOf(el)
            if (i >= 0) body.splice(i, 1)
          },
        }
        return el
      },
      getElementById: (id: string) => body.find((e) => e.id === id) ?? null,
      body: { append: (el: (typeof body)[number]) => void body.push(el) },
    }
    const win = {
      print: () => void printed.push(body.map((e) => e.innerHTML).join('')),
      addEventListener: (type: string, fn: () => void) => void listeners.set(type, fn),
      removeEventListener: (type: string) => void listeners.delete(type),
      setTimeout: vi.fn(),
    }
    return { env: { doc, win } as unknown as PrintEnv, body, printed, listeners }
  }

  it('knows which browsers need it', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
    const chromeOnIphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1'
    const safariMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
    const chromeMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    const firefox = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'
    const edge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
    expect([iphone, chromeOnIphone, safariMac].map((ua) => printNeedsGesture(ua))).toEqual([true, true, true])
    expect([chromeMac, firefox, edge].map((ua) => printNeedsGesture(ua))).toEqual([false, false, false])
  })

  it('knows the Home Screen app on iPhone and iPad can’t print at all', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
    const at = (standalone: boolean) => {
      vi.stubGlobal('window', { matchMedia: () => ({ matches: standalone }) })
      vi.stubGlobal('navigator', { userAgent: iphone, maxTouchPoints: 5, standalone })
    }
    try {
      at(true)
      expect(printUnavailable(iphone)).toBe(true)
      at(false)
      expect(printUnavailable(iphone)).toBe(false) // Safari itself prints
      at(true)
      expect(printUnavailable('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('prints a note drawn ahead, synchronously, and takes it away after', async () => {
    const { env, body, printed, listeners } = page()
    const n = note({ title: 'Packing', body: '- [ ] tent' })
    await preparePrint(n, null, words, env)
    expect(body).toHaveLength(1)
    expect(printed).toEqual([]) // drawn, not printed
    // The tap: nothing awaited between it and print().
    expect(printPrepared(n, env)).not.toBeNull()
    expect(printed).toHaveLength(1)
    expect(printed[0]).toContain('Packing')
    listeners.get('afterprint')!()
    expect(body).toHaveLength(0)
    // Gone: a second tap has nothing ready to print.
    expect(printPrepared(n, env)).toBeNull()
  })

  it('never prints a copy that no longer matches the note', async () => {
    const { env, printed } = page()
    await preparePrint(note({ title: 'A', body: 'old' }), null, words, env)
    expect(printPrepared(note({ title: 'A', body: 'old, then edited' }), env)).toBeNull()
    expect(printed).toEqual([])
  })

  it('keeps one copy at a time, reuses it for the same text, and discards it', async () => {
    const { env, body } = page()
    const a = note({ title: 'A', body: 'x' })
    const first = await preparePrint(a, null, words, env)
    expect(await preparePrint(a, null, words, env)).toBe(first)
    await preparePrint(note({ title: 'B', body: 'y' }), null, words, env)
    expect(body).toHaveLength(1)
    expect(body[0].innerHTML).toContain('B')
    discardPrint()
    expect(body).toHaveLength(0)
  })

  it('elsewhere, draws and prints in one go', async () => {
    const { env, printed } = page()
    await printNote(note({ title: 'Now', body: 'text' }), null, words, env)
    expect(printed[0]).toContain('Now')
  })
})

describe('the More menu', () => {
  const base: ActionContext = { trashed: false, readOnly: false, inProtected: false, demo: false, canMove: false }
  it('offers Print and export after Copy, to viewers and in Protected too, never for a template or in the trash', () => {
    const more = editorMoreActions({ ...base, export: true })
    expect(more[more.indexOf('copy') + 1]).toBe('export')
    expect(editorMoreActions({ ...base, export: true, readOnly: true })).toContain('export')
    expect(editorMoreActions({ ...base, export: true, inProtected: true })).toContain('export')
    expect(editorMoreActions({ ...base, export: true, template: true })).not.toContain('export')
    expect(editorMoreActions({ ...base, export: true, trashed: true })).not.toContain('export')
  })
})
