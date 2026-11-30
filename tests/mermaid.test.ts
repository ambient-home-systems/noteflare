import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Mermaid needs a browser; what's tested here is everything around it: the queue, the limits, the
// reasons, and that a card never reaches it.
const render = vi.hoisted(() => ({ fn: vi.fn<(source: string, dark: boolean) => Promise<string>>() }))
vi.mock('../src/lib/mermaidRender', () => ({ renderDiagram: render.fn }))

import { DiagramError, diagramReason, drawDiagram } from '../src/lib/mermaid'
import * as mermaid from '../src/lib/mermaid'
import { MAX_DIAGRAM } from '../src/lib/math'
import { NoteMarkdown } from '../src/components/NoteMarkdown'

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40" width="100%" style="max-width: 120px"><rect width="10" height="10"/></svg>'

// svgPicture uses the browser's DOMParser: a minimal stand-in that only reads the viewBox.
beforeEach(() => {
  render.fn.mockReset()
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString(text: string) {
        const attrs = new Map<string, string>([...text.matchAll(/ ([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]))
        return { documentElement: { nodeName: 'svg', getAttribute: (k: string) => attrs.get(k) ?? null, setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k), attrs } }
      }
    },
  )
  vi.stubGlobal(
    'XMLSerializer',
    class {
      serializeToString(el: { attrs: Map<string, string> }) {
        return `<svg ${[...el.attrs].map(([k, v]) => `${k}="${v}"`).join(' ')}/>`
      }
    },
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('drawing a diagram', () => {
  it('makes a picture sized by its viewBox, and keeps it for next time', async () => {
    render.fn.mockResolvedValue(SVG)
    const d = await drawDiagram('graph TD; A-->B', false)
    expect(d).toMatchObject({ width: 120, height: 40 })
    expect(d.url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    expect(decodeURIComponent(d.url)).not.toContain('max-width')
    expect(await drawDiagram('graph TD; A-->B', false)).toBe(d)
    expect(render.fn).toHaveBeenCalledTimes(1)
    // Dark is another drawing.
    await drawDiagram('graph TD; A-->B', true)
    expect(render.fn).toHaveBeenLastCalledWith('graph TD; A-->B', true)
  })

  it('draws one at a time, in order', async () => {
    let running = 0
    let most = 0
    const order: string[] = []
    render.fn.mockImplementation(async (source) => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 5))
      order.push(source)
      running--
      return SVG
    })
    await Promise.all(['q1', 'q2', 'q3'].map((s) => drawDiagram(s, false)))
    expect(most).toBe(1)
    expect(order).toEqual(['q1', 'q2', 'q3'])
  })

  it('refuses a source over the limit without loading Mermaid', async () => {
    await expect(drawDiagram('x'.repeat(MAX_DIAGRAM + 1), false)).rejects.toMatchObject({ reason: 'tooLarge' })
    expect(render.fn).not.toHaveBeenCalled()
  })

  it('gives the reason a bad diagram can’t be drawn, and the queue goes on', async () => {
    render.fn.mockRejectedValueOnce(new Error("Parse error on line 3:\n...A -->\n------^\nExpecting 'AMP', 'COLON', got 'EOF'"))
    const err = await drawDiagram('bad', false).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DiagramError)
    expect(err).toMatchObject({ reason: 'invalid', message: "Parse error on line 3: unexpected 'EOF'" })
    render.fn.mockResolvedValueOnce(SVG)
    await expect(drawDiagram('good after bad', false)).resolves.toMatchObject({ width: 120 })
  })

  it('gives up on a drawing that takes too long', async () => {
    vi.useFakeTimers()
    render.fn.mockReturnValueOnce(new Promise(() => {}))
    const p = drawDiagram('slow', false).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(10_001)
    expect(await p).toMatchObject({ reason: 'timeout' })
  })

  it('shortens Mermaid’s messages', () => {
    expect(diagramReason(new Error('No diagram type detected matching given configuration for text: hello'))).toBe('No diagram type detected matching given configuration for text: hello')
    expect(diagramReason('')).toBe('invalid')
  })
})

describe('diagrams in NoteMarkdown', () => {
  const source = 'Plan:\n\n```mermaid\ngraph LR; C-->D\n```'
  const draw = (preview: boolean) => renderToStaticMarkup(createElement(NoteMarkdown, { source, preview }))

  it('a card shows a tile and never touches Mermaid', () => {
    const cached = vi.spyOn(mermaid, 'cachedDiagram')
    const html = draw(true)
    expect(html).toContain('diagram-tile')
    expect(html).not.toContain('graph LR')
    expect(cached).not.toHaveBeenCalled()
    expect(render.fn).not.toHaveBeenCalled()
    cached.mockRestore()
  })

  it('a note open to read shows the source until the drawing is in', () => {
    const html = draw(false)
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('graph LR; C--&gt;D')
    expect(html).not.toContain('diagram-tile')
  })

  it('text from outside the vault keeps diagrams and formulas as written', () => {
    const html = renderToStaticMarkup(createElement(NoteMarkdown, { source: source + '\n\n$x^2$', images: false }))
    expect(html).toContain('<pre')
    expect(html).toContain('$x^2$')
    expect(html).not.toContain('nf-')
  })

  it('a formula shows as written until KaTeX is in', () => {
    const html = renderToStaticMarkup(createElement(NoteMarkdown, { source: 'Area: $\\pi r^2$' }))
    expect(html).toContain('<code>$\\pi r^2$</code>')
  })
})
