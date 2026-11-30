/**
 * Diagrams (docs/PLAN.md section 15): loading Mermaid, one drawing at a time, and a cache of what
 * was drawn. Mermaid itself (src/lib/mermaidRender.ts) is a file of its own, fetched the first time
 * a note with a diagram is drawn, and never for a card.
 *
 * A drawing is shown as a picture (an SVG in `<img>`), which can't run scripts or load anything,
 * whatever Mermaid put in it.
 */
import { MAX_DIAGRAM } from './math'

export interface Drawing {
  /** A `data:` address of the SVG, for an `<img>`. */
  url: string
  width: number
  height: number
}

/** Longest a drawing may take before it's given up on (shown as its source, with the reason). */
const TIME_LIMIT_MS = 10_000
/** Drawings kept, newest last. */
const CACHE_SIZE = 40

export class DiagramError extends Error {
  constructor(
    readonly reason: 'tooLarge' | 'timeout' | 'unavailable' | 'invalid',
    message: string = reason,
  ) {
    super(message)
  }
}

type Render = typeof import('./mermaidRender').renderDiagram
let loading: Promise<Render> | null = null
/** Fetch Mermaid now (once). A failure (offline before it was ever loaded) is tried again next time. */
export function loadMermaid(): Promise<Render> {
  loading ??= import('./mermaidRender')
    .then((m) => m.renderDiagram)
    .catch((err) => {
      loading = null
      throw err
    })
  return loading
}

const cache = new Map<string, Drawing>()
const key = (source: string, dark: boolean) => `${dark ? 'd' : 'l'}\n${source}`

/** A drawing already made, so a note opened again shows it at once. */
export const cachedDiagram = (source: string, dark: boolean) => cache.get(key(source, dark)) ?? null

/**
 * An SVG Mermaid made, sized for an `<img>`: its viewBox gives the size, since Mermaid sets
 * `width="100%"`, which a picture can't size itself by.
 */
export function svgPicture(svg: string): Drawing {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = doc.documentElement
  if (root.nodeName !== 'svg') throw new DiagramError('invalid', 'Not an SVG')
  const box = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  const width = Math.max(1, Math.ceil(box[2] || parseFloat(root.getAttribute('width') ?? '') || 300))
  const height = Math.max(1, Math.ceil(box[3] || parseFloat(root.getAttribute('height') ?? '') || 150))
  root.setAttribute('width', String(width))
  root.setAttribute('height', String(height))
  root.removeAttribute('style')
  const text = new XMLSerializer().serializeToString(root)
  return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`, width, height }
}

let queue: Promise<unknown> = Promise.resolve()

const timeLimit = <T>(p: Promise<T>) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new DiagramError('timeout')), TIME_LIMIT_MS)
    p.then(resolve, reject).finally(() => clearTimeout(timer))
  })

/**
 * Draw a diagram, after any already waiting: Mermaid keeps its settings between calls, so two at
 * once could mix their themes. Throws a DiagramError.
 */
export function drawDiagram(source: string, dark: boolean): Promise<Drawing> {
  const hit = cachedDiagram(source, dark)
  if (hit) return Promise.resolve(hit)
  if (source.length > MAX_DIAGRAM) return Promise.reject(new DiagramError('tooLarge'))
  const run = queue.then(async () => {
    const hit = cachedDiagram(source, dark)
    if (hit) return hit
    let render: Render
    try {
      render = await loadMermaid()
    } catch {
      throw new DiagramError('unavailable')
    }
    let svg: string
    try {
      svg = await timeLimit(render(source, dark))
    } catch (err) {
      if (err instanceof DiagramError) throw err
      throw new DiagramError('invalid', diagramReason(err))
    }
    const drawing = svgPicture(svg)
    cache.set(key(source, dark), drawing)
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
    return drawing
  })
  queue = run.catch(() => {})
  return run
}

/** Mermaid's reason, short: its first line and its last, without the quoted line and the caret under it. */
export function diagramReason(err: unknown): string {
  const text = (err instanceof Error ? err.message : String(err ?? '')).trim()
  const lines = text.split('\n').filter((l) => l.trim() && !/^[-\s^]*$/.test(l))
  // "Parse error on line 2:", the line quoted, the caret, "Expecting …": the first and the last say it.
  // The list of every token it expected says little: "got 'EOF'" is the part that helps.
  const said = (lines.length > 2 ? [lines[0], lines[lines.length - 1]] : lines).map((l) => l.replace(/^Expecting .*, got (.+)$/, 'unexpected $1'))
  return said.join(' ').slice(0, 300) || 'invalid'
}
