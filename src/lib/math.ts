/**
 * Formulas and diagrams in a note's Markdown (docs/PLAN.md section 15): the syntax only. Drawing
 * them is elsewhere (src/lib/mathRender.ts, src/lib/mermaid.ts), loaded the first time a note
 * needs it, so this file costs the board nothing but a few small functions.
 *
 * - `$…$` in a line is a formula. `$` opens one only when the character after it isn't a space,
 *   and closes one only when the character before it isn't a space and the one after isn't a
 *   digit, so "$5 and $10" stays text. A formula holds no other `$` (write `\$`).
 * - `$$…$$` is a formula drawn on a line of its own when it is the whole paragraph, and in the
 *   line otherwise. It may span lines, but not a blank one (that ends the paragraph).
 * - A fenced block marked `math` is a formula; one marked `mermaid` is a diagram.
 * - Code (spans and blocks) is never looked in: the renderer reads code spans before this, and a
 *   `\$` is an escaped dollar before this sees it.
 *
 * No new block syntax is added, so where the headings are (src/lib/outline.ts) doesn't change.
 */
import type { BlockNode, InlineComponentNode, InlineNode, MarkdownExtension, ParagraphNode } from '@tanstack/markdown'

/** The tags the renderer emits; NoteMarkdown maps them to components. */
export const MATH_TAG = 'nf-math'
export const MATH_BLOCK_TAG = 'nf-math-block'
export const DIAGRAM_TAG = 'nf-mermaid'

/** A formula longer than this isn't drawn (it's shown as written, with the reason). */
export const MAX_FORMULA = 4000
/** A diagram's source longer than this isn't drawn. */
export const MAX_DIAGRAM = 20_000

const space = (c: string | undefined) => c === undefined || /\s/.test(c)
const digit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9'

/** A formula starting at `index` (on a `$`): its TeX, whether it was `$$`, and how long it is in the source. */
export function readFormula(source: string, index: number): { tex: string; display: boolean; length: number } | null {
  if (source[index] !== '$') return null
  if (source[index + 1] === '$') {
    // $$…$$: up to the next unescaped $$.
    for (let i = index + 2; i < source.length - 1; i++) {
      if (source[i] === '\\') {
        i++
        continue
      }
      if (source[i] === '$' && source[i + 1] === '$') {
        const tex = source.slice(index + 2, i).trim()
        return tex ? { tex, display: true, length: i + 2 - index } : null
      }
    }
    return null
  }
  if (space(source[index + 1])) return null
  for (let i = index + 1; i < source.length; i++) {
    const c = source[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c !== '$') continue
    // The first unescaped $ decides: it closes the formula, or there is none here.
    if (space(source[i - 1]) || digit(source[i + 1])) return null
    return { tex: source.slice(index + 1, i), display: false, length: i + 1 - index }
  }
  return null
}

const formulaNode = (tex: string, display: boolean): InlineComponentNode => ({
  type: 'inlineComponent',
  name: 'math',
  tagName: MATH_TAG,
  attributes: { tex },
  properties: { 'data-tex': tex, ...(display && { 'data-display': '' }) },
  children: [],
})

const blockFormula = (tex: string): BlockNode => ({
  type: 'component',
  name: 'math',
  tagName: MATH_BLOCK_TAG,
  attributes: { tex },
  properties: { 'data-tex': tex },
  children: [],
})

const diagram = (source: string): BlockNode => ({
  type: 'component',
  name: 'mermaid',
  tagName: DIAGRAM_TAG,
  attributes: { source },
  properties: { 'data-source': source },
  children: [],
})

const blank = (n: InlineNode) => (n.type === 'text' && !n.value.trim()) || n.type === 'break'

/** A paragraph that is one `$$…$$` and nothing else: drawn as a block. */
function lonelyDisplay(p: ParagraphNode): string | null {
  const parts = p.children.filter((n) => !blank(n))
  const only = parts.length === 1 ? parts[0] : null
  return only?.type === 'inlineComponent' && only.tagName === MATH_TAG && only.properties?.['data-display'] !== undefined ? only.attributes.tex : null
}

function transformBlocks(blocks: BlockNode[]): BlockNode[] {
  return blocks.map((node): BlockNode => {
    switch (node.type) {
      case 'code': {
        const lang = node.lang?.toLowerCase()
        if (lang === 'mermaid') return diagram(node.value)
        if (lang === 'math' && node.value.trim()) return blockFormula(node.value.trim())
        return node
      }
      case 'paragraph': {
        const tex = lonelyDisplay(node)
        return tex === null ? node : blockFormula(tex)
      }
      case 'list':
        return { ...node, items: node.items.map((item) => ({ ...item, children: transformBlocks(item.children) })) }
      case 'blockquote':
      case 'callout':
      case 'component':
        return { ...node, children: transformBlocks(node.children) }
      case 'footnotes':
        return { ...node, items: node.items.map((item) => ({ ...item, children: transformBlocks(item.children) })) }
      default:
        return node
    }
  })
}

/** The renderer extension for formulas and diagrams. One object, so NoteMarkdown's memo stays stable. */
export const mathExtension: MarkdownExtension = {
  name: 'noteflare-math',
  inlineParser: {
    markers: '$',
    parse(context) {
      const f = readFormula(context.source, context.index)
      return f ? { node: formulaNode(f.tex, f.display), length: f.length } : undefined
    },
  },
  transformDocument: (document) => ({ ...document, children: transformBlocks(document.children) }),
}

export const MARKDOWN_EXTENSIONS = [mathExtension]
