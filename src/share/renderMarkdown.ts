/**
 * Markdown for the public page of a shared note (/s/:id). It runs on that page, not in the app:
 * src/share/markdown.ts is built on its own into dist/share/markdown.js, which the Worker serves
 * as /s/markdown.js.
 *
 * The note is parsed with the same parser the app uses (TanStack Markdown), and the page is built
 * from its tree with createElement and textContent only: nothing in the note is ever parsed as
 * HTML (no innerHTML), so raw HTML in a note shows as text. The elements made are a fixed set.
 * Links work only for http(s) and mailto, and open in a new tab without a referrer. Images aren't
 * loaded (the page allows none, and a note's own pictures are encrypted): their alt text shows.
 */
import { parseMarkdown } from '@tanstack/markdown/parser'
import type { BlockNode, InlineNode, ListItemNode, TableCellNode } from '@tanstack/markdown'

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

/** A link's address if it's safe to follow from the page (http, https or mailto), else null. */
export function safeHref(href: string): string | null {
  try {
    const url = new URL(href)
    return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:' ? url.href : null
  } catch {
    return null // relative (an attachment of the note, an anchor) or not a URL: not a link here
  }
}

/** The note's Markdown as page content, built from an allowlist of elements. */
export function renderMarkdown(source: string, doc: MiniDocument): MiniNode {
  const el = (tag: string, className?: string) => {
    const node = doc.createElement(tag)
    if (className) node.className = className
    return node
  }
  const text = (value: string) => doc.createTextNode(value)

  const inlines = (parent: MiniNode, nodes: readonly InlineNode[]) => {
    for (const node of nodes) parent.appendChild(inline(node))
  }
  const withChildren = (tag: string, nodes: readonly InlineNode[]) => {
    const node = el(tag)
    inlines(node, nodes)
    return node
  }

  const inline = (node: InlineNode): MiniNode => {
    switch (node.type) {
      case 'text':
        return text(node.value)
      case 'inlineCode': {
        const code = el('code')
        code.textContent = node.value
        return code
      }
      case 'strong':
        return withChildren('strong', node.children)
      case 'emphasis':
        return withChildren('em', node.children)
      case 'strike':
        return withChildren('del', node.children)
      case 'break':
        return el('br')
      case 'link': {
        const href = safeHref(node.href)
        if (!href) return withChildren('span', node.children)
        const a = withChildren('a', node.children)
        a.setAttribute('href', href)
        a.setAttribute('target', '_blank')
        a.setAttribute('rel', 'noopener noreferrer nofollow')
        if (node.title) a.setAttribute('title', node.title)
        return a
      }
      case 'image': {
        // Not loaded: the page allows no images, and a note's own pictures are encrypted.
        const span = el('span', 'img')
        span.textContent = node.alt ? `[${node.alt}]` : ''
        return span
      }
      case 'footnoteReference': {
        const sup = el('sup')
        sup.textContent = String(node.number)
        return sup
      }
      case 'inlineHtml':
        return text(node.value) // shown as written, never parsed
      case 'inlineComponent':
        return withChildren('span', node.children)
    }
  }

  const listItem = (item: ListItemNode, loose: boolean | undefined) => {
    const li = el('li')
    if (item.checked !== undefined) {
      li.className = 'task'
      const box = el('input')
      box.setAttribute('type', 'checkbox')
      box.setAttribute('disabled', '')
      if (item.checked) box.setAttribute('checked', '')
      li.appendChild(box)
      li.appendChild(text(' '))
    }
    for (const child of item.children) {
      // In a tight list a paragraph is the item's own text, as the app shows it; a loose list keeps <p>s.
      if (child.type === 'paragraph' && !loose) inlines(li, child.children)
      else li.appendChild(block(child))
    }
    return li
  }

  const cell = (tag: 'th' | 'td', node: TableCellNode, align: string | undefined) => {
    const c = withChildren(tag, node.children)
    if (align === 'left' || align === 'center' || align === 'right') c.className = `align-${align}`
    return c
  }

  const block = (node: BlockNode): MiniNode => {
    switch (node.type) {
      case 'heading':
        // The note's title is the page's h1, so its headings start one level down.
        return withChildren(`h${Math.min(6, node.depth + 1)}`, node.children)
      case 'paragraph':
        return withChildren('p', node.children)
      case 'code': {
        const pre = el('pre')
        const code = el('code')
        code.textContent = node.value
        pre.appendChild(code)
        return pre
      }
      case 'list': {
        const list = el(node.ordered ? 'ol' : 'ul')
        if (node.ordered && node.start !== undefined && node.start !== 1) list.setAttribute('start', String(node.start))
        for (const item of node.items) list.appendChild(listItem(item, node.loose))
        return list
      }
      case 'blockquote': {
        const quote = el('blockquote')
        for (const child of node.children) quote.appendChild(block(child))
        return quote
      }
      case 'table': {
        // Wide tables scroll inside their own box instead of widening the page.
        const wrap = el('div', 'table')
        const table = el('table')
        const head = el('thead')
        const headRow = el('tr')
        node.header.forEach((c, i) => headRow.appendChild(cell('th', c, node.align[i])))
        head.appendChild(headRow)
        table.appendChild(head)
        if (node.rows.length) {
          const body = el('tbody')
          for (const row of node.rows) {
            const tr = el('tr')
            row.forEach((c, i) => tr.appendChild(cell('td', c, node.align[i])))
            body.appendChild(tr)
          }
          table.appendChild(body)
        }
        wrap.appendChild(table)
        return wrap
      }
      case 'thematicBreak':
        return el('hr')
      case 'footnotes': {
        const section = el('section', 'footnotes')
        section.appendChild(el('hr'))
        const ol = el('ol')
        for (const item of node.items) {
          const li = el('li')
          for (const child of item.children) li.appendChild(block(child))
          ol.appendChild(li)
        }
        section.appendChild(ol)
        return section
      }
      case 'html': {
        const p = el('p')
        p.textContent = node.value // shown as written, never parsed
        return p
      }
      case 'callout':
      case 'component': {
        const div = el('div')
        for (const child of node.children) div.appendChild(block(child))
        return div
      }
    }
  }

  const fragment = doc.createDocumentFragment()
  for (const node of parseMarkdown(source).children) fragment.appendChild(block(node))
  return fragment
}
