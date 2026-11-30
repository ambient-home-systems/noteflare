import { describe, expect, it } from 'vitest'
import { parseMarkdown } from '@tanstack/markdown/parser'
import { renderHtml } from '@tanstack/markdown/html'
import { MARKDOWN_EXTENSIONS, readFormula } from '../src/lib/math'
import { parseOutline } from '../src/lib/outline'
import { renderMath } from '../src/lib/mathRender'

/** The note drawn as NoteMarkdown parses it, as HTML. */
const draw = (source: string) => renderHtml(source, { frontmatter: false, extensions: MARKDOWN_EXTENSIONS })
/** The formulas found, as `$tex$` or `$$tex$$`. */
const formulas = (source: string) =>
  [...draw(source).matchAll(/<nf-math(-block)? data-tex="([^"]*)"( data-display="")?/g)].map((m) => (m[1] || m[3] !== undefined ? `$$${m[2]}$$` : `$${m[2]}$`))

describe('formula delimiters', () => {
  it('finds $…$ in a line', () => {
    expect(formulas('Euler: $e^{i\\pi}+1=0$, done')).toEqual(['$e^{i\\pi}+1=0$'])
    expect(formulas('$a$ and $b$')).toEqual(['$a$', '$b$'])
  })

  it('leaves prices as text', () => {
    for (const s of ['Pay $5 and $10.', 'It costs $5, or $6 with tax', '$5/$6', 'from $3 to $4', 'US$ 20 or $ 30', '$100'])
      expect(formulas(s), s).toEqual([])
    expect(draw('Pay $5 and $10.')).toBe('<p>Pay $5 and $10.</p>')
  })

  it('needs no space inside the dollars, and no digit right after the closing one', () => {
    expect(formulas('$ x$')).toEqual([])
    expect(formulas('$x $')).toEqual([])
    expect(formulas('$x$5')).toEqual([])
    expect(formulas('$x$.')).toEqual(['$x$'])
  })

  it('does not run across another $: a price before a formula stays a price', () => {
    expect(draw('a $5 bill and $x$')).toBe('<p>a $5 bill and <nf-math data-tex="x"></nf-math></p>')
  })

  it('never looks in code', () => {
    expect(formulas('`$x$` and\n\n```\n$y$\n$$z$$\n```\n\n~~~\n$w$\n~~~')).toEqual([])
  })

  it('keeps an escaped \\$ a dollar, outside a formula and inside one', () => {
    expect(formulas('\\$x$')).toEqual([])
    expect(draw('\\$x$')).toBe('<p>$x$</p>')
    expect(formulas('$a\\$b$')).toEqual(['$a\\$b$'])
  })

  it('draws $$…$$ alone in its paragraph as a block, and in the line otherwise', () => {
    expect(draw('$$\n\\frac{a}{b}\n$$')).toBe('<nf-math-block data-tex="\\frac{a}{b}"></nf-math-block>')
    expect(draw('$$x^2$$')).toBe('<nf-math-block data-tex="x^2"></nf-math-block>')
    expect(draw('so $$x$$ here')).toBe('<p>so <nf-math data-tex="x" data-display=""></nf-math> here</p>')
    expect(formulas('$$ $$')).toEqual([])
  })

  it('reads a fenced math block, and a mermaid block as a diagram, in lists and quotes too', () => {
    expect(draw('```math\nE = mc^2\n```')).toBe('<nf-math-block data-tex="E = mc^2"></nf-math-block>')
    expect(draw('```mermaid\ngraph TD; A-->B\n```')).toBe('<nf-mermaid data-source="graph TD; A--&gt;B"></nf-mermaid>')
    expect(draw('> ```Mermaid\n> graph TD\n> ```')).toContain('<nf-mermaid data-source="graph TD"></nf-mermaid>')
    expect(draw('- ```math\n  a=b\n  ```')).toContain('<nf-math-block data-tex="a=b"></nf-math-block>')
    // Any other language is code as before.
    expect(draw('```ts\nconst a = $b$\n```')).toContain('<pre')
  })

  it('works inside emphasis, and leaves emphasis around it alone', () => {
    expect(draw('$x*y$ and *em*')).toBe('<p><nf-math data-tex="x*y"></nf-math> and <em>em</em></p>')
    expect(draw('**$a$**')).toBe('<p><strong><nf-math data-tex="a"></nf-math></strong></p>')
  })

  it('reads a formula at an index exactly', () => {
    expect(readFormula('a $b$ c', 2)).toEqual({ tex: 'b', display: false, length: 3 })
    expect(readFormula('$$ b $$', 0)).toEqual({ tex: 'b', display: true, length: 7 })
    expect(readFormula('$b', 0)).toBeNull()
    expect(readFormula('x', 0)).toBeNull()
  })
})

describe('headings stay where Contents finds them', () => {
  // Formulas add no block syntax: the headings the renderer draws are still the ones outline.ts reads.
  const notes = ['# One\n\n$$\nx\n$$\n\n## Two\n\n```math\n# not a heading\n```\n\n### Three', '$$\n# split\n$$', '- $a$\n# h\n```mermaid\n# no\n```']
  it.each(notes)('%j', (body) => {
    type Node = { type: string; depth?: number }
    const drawn = (parseMarkdown(body, { frontmatter: false, extensions: MARKDOWN_EXTENSIONS }).children as Node[]).filter((n) => n.type === 'heading').map((n) => n.depth)
    expect(drawn).toEqual(parseOutline(body).map((h) => h.level))
  })
})

describe('KaTeX settings', () => {
  it('draws a formula, inline and as a block', () => {
    expect(renderMath('x^2', false)).toContain('class="katex"')
    expect(renderMath('x^2', true)).toContain('katex-display')
  })

  it('links nowhere and loads nothing: \\href, \\url, \\includegraphics and HTML commands are refused', () => {
    for (const tex of ['\\href{javascript:alert(1)}{x}', '\\url{https://example.com}', '\\includegraphics{https://example.com/a.png}', '\\htmlClass{x}{y}']) {
      let html = ''
      try {
        html = renderMath(tex, false)
      } catch {
        continue
      }
      expect(html, tex).not.toMatch(/<a |<img |href=|src=|class="x"/)
    }
  })

  it('stops a formula that expands without end', () => {
    expect(() => renderMath('\\def\\a{\\a\\a}\\a', false)).toThrow()
  })

  it('throws with the reason for a formula that cannot be drawn', () => {
    expect(() => renderMath('\\frac{a}{', false)).toThrow(/expected/i)
  })
})
