/**
 * Markdown for the public page of a shared note (/s/:id). It runs on that page, not in the app:
 * src/share/markdown.ts is built on its own into dist/share/markdown.js, which the Worker serves
 * as /s/markdown.js. It uses no Markdown library: a small parser for the subset notes use.
 *
 * Safety rules (tests/shareMarkdown.test.ts holds them):
 * - The page is built with createElement, createTextNode and textContent only: nothing in the note
 *   is ever parsed as HTML (no innerHTML), so HTML in a note shows as text.
 * - The elements made are a fixed set (ALLOWED_TAGS), and the only attributes are a link's href,
 *   rel and target, plus `start` on a numbered list, a class name, and on the Contents list's
 *   buttons `type` and `data-h` (a number the renderer made), and on a shared picture's placeholder
 *   `data-file` (a file id checked against its pattern and against the link's own list).
 * - Links work only for http(s) and mailto, and open in a new tab with rel="noopener noreferrer nofollow".
 * - Pictures are never loaded by the renderer. One the link shares (docs/PLAN.md section 19g) becomes
 *   a placeholder that names its file; the page's own script fetches that file's ciphertext,
 *   decrypts it with the key inside the snapshot and shows it from a blob: address. Any other shows
 *   as "Image not shared", and a line at the end says how many were left out.
 *
 * Supported: headings 1–3, paragraphs and line breaks, bullet and numbered lists (one level of
 * nesting), task items as ☐/☑, bold, italic, strikethrough, inline code, fenced code, block quotes,
 * horizontal rules, simple pipe tables and links. Anything else is plain text.
 *
 * Contents (docs/PLAN.md section 11): when the page passes a `contents` label and the note has three
 * or more top-level headings with text, a folded list of them comes first. Its entries are buttons
 * whose `data-h` is the heading's place among the top-level headings; the page's own script scrolls
 * to it, and the address never changes (the part after `#` is the note's key).
 */

/** What the renderer needs from a document: just enough to build elements and text. */
export interface MiniNode {
  appendChild(node: MiniNode): unknown
  setAttribute(name: string, value: string): void
  textContent: string | null
  className: string
}
export interface MiniDocument {
  createElement(tag: string): MiniNode
  createTextNode(text: string): MiniNode
  createDocumentFragment(): MiniNode
}

/** What the page says for pictures it doesn't show, in its language. `many` has {n}. */
export interface ShareLabels {
  image: string
  imagesOne: string
  imagesMany: string
  /** The name of the list of contents; without it no list is made: a page from before the list existed. */
  contents?: string
  /** File ids of the pictures this link shares (19g); a picture of one of them gets a placeholder the page fills. */
  shared?: readonly string[]
  /** What a shared picture's placeholder says while it loads. */
  loading?: string
}

/** An attachment's id from its address (`/api/files/<id>#…` or `/api/blobs/<id>`), lowercase, or null. */
export function pictureId(src: string): string | null {
  const m = /^\/api\/(?:files|blobs)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#.*)?$/i.exec(src)
  return m ? m[1].toLowerCase() : null
}
export const ENGLISH_LABELS: ShareLabels = {
  image: 'Image not shared',
  imagesOne: '1 image not included in this link.',
  imagesMany: '{n} images not included in this link.',
}

/** Every element the renderer can make. */
export const ALLOWED_TAGS = ['p', 'h2', 'h3', 'h4', 'strong', 'em', 'del', 'code', 'pre', 'a', 'span', 'br', 'hr', 'ul', 'ol', 'li', 'blockquote', 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary', 'button'] as const

/** A link's address if it's safe to follow from the page (http, https or mailto), else null. */
export function safeHref(href: string): string | null {
  try {
    const url = new URL(href)
    return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:' ? url.href : null
  } catch {
    return null // relative (an attachment of the note, an anchor) or not a URL: not a link here
  }
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t#]*$/
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const QUOTE = /^ {0,3}> ?/
const ITEM = /^( *)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/
const TABLE_SEP = /^ *\|? *:?-+:? *(\| *:?-+:? *)*\|? *$/
/** How deep quotes may nest, and inline formatting may stack: enough for notes, never a runaway. */
const MAX_DEPTH = 4

/** A note gets a Contents list from this many top-level headings with text (as in the app, src/lib/outline.ts). */
const MIN_HEADINGS = 3

export function renderMarkdown(source: string, doc: MiniDocument, labels: ShareLabels = ENGLISH_LABELS): MiniNode {
  let images = 0
  const shared = new Set((labels.shared ?? []).map((id) => id.toLowerCase()))
  /** The top-level headings, in order: `n` is each one's place among them, empty ones included. */
  const headings: { level: number; n: number; text: string }[] = []
  const el = (tag: (typeof ALLOWED_TAGS)[number], className?: string) => {
    const node = doc.createElement(tag)
    if (className) node.className = className
    return node
  }
  const text = (value: string) => doc.createTextNode(value)

  // ------------------------------------------------------------ inline

  /** Find the closing `marker` after `from` that isn't escaped; -1 if none. */
  const closing = (s: string, marker: string, from: number) => {
    for (let i = s.indexOf(marker, from); i !== -1; i = s.indexOf(marker, i + 1)) if (s[i - 1] !== '\\') return i
    return -1
  }

  const inline = (parent: MiniNode, s: string, depth = 0) => {
    let plain = ''
    const flush = () => {
      if (plain) parent.appendChild(text(plain))
      plain = ''
    }
    let i = 0
    while (i < s.length) {
      const c = s[i]
      // A backslash keeps the next punctuation as it is.
      if (c === '\\' && i + 1 < s.length && /[\\`*_~[\]()!#>|-]/.test(s[i + 1])) {
        plain += s[i + 1]
        i += 2
        continue
      }
      if (c === '`') {
        const end = closing(s, '`', i + 1)
        if (end > i + 1) {
          flush()
          const code = el('code')
          code.textContent = s.slice(i + 1, end)
          parent.appendChild(code)
          i = end + 1
          continue
        }
      }
      // ![alt](src): never loaded here. A picture the link shares gets a placeholder the page fills.
      if (c === '!' && s[i + 1] === '[') {
        const m = /^!\[([^\]\n]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/.exec(s.slice(i))
        if (m) {
          flush()
          const id = pictureId(m[2])
          if (id && shared.has(id) && !/[?&#]video=1/.test(m[2])) {
            const span = el('span', 'img pic')
            span.setAttribute('data-file', id)
            span.textContent = m[1] || labels.loading || labels.image
            parent.appendChild(span)
          } else {
            images++
            const span = el('span', 'img')
            span.textContent = labels.image
            parent.appendChild(span)
          }
          i += m[0].length
          continue
        }
      }
      // [text](href), or <https://…>
      if (c === '[') {
        const m = /^\[((?:[^\]\n\\]|\\.)*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"]*")?\)/.exec(s.slice(i))
        if (m) {
          flush()
          const href = safeHref(m[2])
          const node = href ? el('a') : el('span')
          if (href) {
            node.setAttribute('href', href)
            node.setAttribute('target', '_blank')
            node.setAttribute('rel', 'noopener noreferrer nofollow')
          }
          if (depth < MAX_DEPTH) inline(node, m[1], depth + 1)
          else node.appendChild(text(m[1]))
          parent.appendChild(node)
          i += m[0].length
          continue
        }
      }
      if (c === '<') {
        const m = /^<((?:https?|mailto):[^\s<>]+)>/i.exec(s.slice(i))
        const href = m && safeHref(m[1])
        if (m && href) {
          flush()
          const a = el('a')
          a.setAttribute('href', href)
          a.setAttribute('target', '_blank')
          a.setAttribute('rel', 'noopener noreferrer nofollow')
          a.textContent = m[1]
          parent.appendChild(a)
          i += m[0].length
          continue
        }
      }
      // **bold**, __bold__, ~~strike~~, *italic*, _italic_
      const pair = s.startsWith('**', i) ? '**' : s.startsWith('__', i) ? '__' : s.startsWith('~~', i) ? '~~' : c === '*' || c === '_' ? c : null
      if (pair && depth < MAX_DEPTH && s[i + pair.length] && !/\s/.test(s[i + pair.length])) {
        // An underscore inside a word (snake_case) isn't emphasis.
        const wordy = pair[0] === '_' && /\w/.test(s[i - 1] ?? '')
        const end = wordy ? -1 : closing(s, pair, i + pair.length)
        if (end > i + pair.length && !/\s/.test(s[end - 1]) && !(pair.length === 1 && s[end + 1] === pair)) {
          flush()
          const node = el(pair === '~~' ? 'del' : pair.length === 2 ? 'strong' : 'em')
          inline(node, s.slice(i + pair.length, end), depth + 1)
          parent.appendChild(node)
          i = end + pair.length
          continue
        }
      }
      plain += c
      i++
    }
    flush()
  }

  /** A paragraph's lines, with a line break between each (notes are written line by line). */
  const lines = (parent: MiniNode, rows: string[]) => {
    rows.forEach((row, n) => {
      if (n) parent.appendChild(el('br'))
      inline(parent, row.replace(/(?: {2,}|\\)$/, '').trim())
    })
  }

  // ------------------------------------------------------------ blocks

  const cells = (row: string) =>
    row
      .trim()
      .replace(/^\|/, '')
      .replace(/(?<!\\)\|$/, '')
      .split(/(?<!\\)\|/)
      .map((c) => c.trim().replace(/\\\|/g, '|'))

  const listItem = (content: string) => {
    const li = el('li')
    const task = /^\[([ xX])\][ \t]+(.*)$/.exec(content)
    if (task) {
      li.className = 'task'
      li.appendChild(text(task[1] === ' ' ? '☐ ' : '☑ '))
      inline(li, task[2])
    } else inline(li, content)
    return li
  }

  const blocks = (parent: MiniNode, rows: string[], depth: number) => {
    let i = 0
    const blank = (r: string | undefined) => r === undefined || !r.trim()
    while (i < rows.length) {
      const row = rows[i]
      if (blank(row)) {
        i++
        continue
      }
      // Fenced code: everything until the same fence, as text.
      const fence = FENCE.exec(row)
      if (fence) {
        const body: string[] = []
        i++
        while (i < rows.length && !rows[i].trim().startsWith(fence[1])) body.push(rows[i++])
        i++
        const pre = el('pre')
        const code = el('code')
        code.textContent = body.join('\n')
        pre.appendChild(code)
        parent.appendChild(pre)
        continue
      }
      const heading = HEADING.exec(row)
      if (heading) {
        // The note's title is the page's h1, so its headings start one level down.
        const h = el(heading[1].length === 1 ? 'h2' : heading[1].length === 2 ? 'h3' : 'h4')
        inline(h, heading[2])
        parent.appendChild(h)
        if (depth === 0) headings.push({ level: heading[1].length, n: headings.length, text: (h.textContent ?? '').trim() })
        i++
        continue
      }
      if (RULE.test(row)) {
        parent.appendChild(el('hr'))
        i++
        continue
      }
      if (QUOTE.test(row)) {
        const inner: string[] = []
        while (i < rows.length && QUOTE.test(rows[i])) inner.push(rows[i++].replace(QUOTE, ''))
        const quote = el('blockquote')
        if (depth < MAX_DEPTH) blocks(quote, inner, depth + 1)
        else lines(quote, inner)
        parent.appendChild(quote)
        continue
      }
      // A pipe table: a header row, its separator, then rows with pipes.
      if (row.includes('|') && TABLE_SEP.test(rows[i + 1] ?? '') && rows[i + 1].includes('-')) {
        const head = cells(row)
        const align = cells(rows[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''))
        i += 2
        const wrap = el('div', 'table')
        const table = el('table')
        const thead = el('thead')
        const tr = el('tr')
        head.forEach((c, n) => {
          const th = el('th', align[n] ? `align-${align[n]}` : undefined)
          inline(th, c)
          tr.appendChild(th)
        })
        thead.appendChild(tr)
        table.appendChild(thead)
        const tbody = el('tbody')
        let any = false
        while (i < rows.length && rows[i].includes('|') && !blank(rows[i])) {
          const r = el('tr')
          cells(rows[i++]).slice(0, head.length).forEach((c, n) => {
            const td = el('td', align[n] ? `align-${align[n]}` : undefined)
            inline(td, c)
            r.appendChild(td)
          })
          tbody.appendChild(r)
          any = true
        }
        if (any) table.appendChild(tbody)
        wrap.appendChild(table)
        parent.appendChild(wrap)
        continue
      }
      // Lists, with one level of nesting under an item.
      const first = ITEM.exec(row)
      if (first && first[1].length < 4) {
        const ordered = /\d/.test(first[2])
        const list = el(ordered ? 'ol' : 'ul')
        const start = ordered ? parseInt(first[2], 10) : 1
        if (ordered && start !== 1) list.setAttribute('start', String(start))
        let li: MiniNode | null = null
        let nested: MiniNode | null = null
        while (i < rows.length) {
          const m = ITEM.exec(rows[i])
          if (!m) {
            // A line that continues the item before it (indented, not blank).
            if (li && !blank(rows[i]) && /^\s+\S/.test(rows[i]) && !nested) {
              li.appendChild(el('br'))
              inline(li, rows[i].trim())
              i++
              continue
            }
            break
          }
          const indent = m[1].length
          if (indent >= 2 && li) {
            if (!nested) {
              nested = el(/\d/.test(m[2]) ? 'ol' : 'ul')
              li.appendChild(nested)
            }
            nested.appendChild(listItem(m[3]))
          } else {
            if (/\d/.test(m[2]) !== ordered) break
            li = listItem(m[3])
            nested = null
            list.appendChild(li)
          }
          i++
        }
        parent.appendChild(list)
        continue
      }
      // A paragraph: lines until a blank one or the start of another block.
      const para: string[] = []
      while (i < rows.length && !blank(rows[i]) && (para.length === 0 || !(FENCE.test(rows[i]) || HEADING.test(rows[i]) || RULE.test(rows[i]) || QUOTE.test(rows[i]) || ITEM.test(rows[i])))) {
        para.push(rows[i++])
      }
      const p = el('p')
      lines(p, para)
      parent.appendChild(p)
    }
  }

  const note = doc.createDocumentFragment()
  blocks(note, source.replace(/\r\n?/g, '\n').split('\n'), 0)
  const fragment = doc.createDocumentFragment()
  const listed = headings.filter((h) => h.text)
  if (labels.contents && listed.length >= MIN_HEADINGS) fragment.appendChild(contents(labels.contents, listed))
  fragment.appendChild(note)
  if (images) {
    const left = el('p', 'img')
    left.textContent = images === 1 ? labels.imagesOne : labels.imagesMany.replace('{n}', String(images))
    fragment.appendChild(left)
  }
  return fragment

  /** The folded Contents list: one button per heading, indented by nesting (`#` then `###` is one step in). */
  function contents(label: string, list: { level: number; n: number; text: string }[]) {
    const details = el('details', 'toc')
    const summary = el('summary')
    summary.textContent = label
    details.appendChild(summary)
    const ul = el('ul')
    const above: number[] = []
    for (const h of list) {
      while (above.length && above[above.length - 1] >= h.level) above.pop()
      const li = el('li', `d${above.length}`)
      above.push(h.level)
      const button = el('button')
      button.setAttribute('type', 'button')
      button.setAttribute('data-h', String(h.n))
      button.textContent = h.text
      li.appendChild(button)
      ul.appendChild(li)
    }
    details.appendChild(ul)
    return details
  }
}
