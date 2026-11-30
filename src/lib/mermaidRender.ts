/**
 * Draws diagrams with Mermaid. Loaded on its own the first time a note with a diagram is drawn;
 * src/lib/mermaid.ts calls it one diagram at a time, since Mermaid's settings are shared.
 */
import mermaid from 'mermaid'
import { MAX_DIAGRAM } from './math'

/** System fonts: the drawing is shown as a picture, which can't load the app's own. */
const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'

let n = 0

/** A diagram as SVG text. Throws with Mermaid's reason when the source can't be drawn. */
export async function renderDiagram(source: string, dark: boolean): Promise<string> {
  mermaid.initialize({
    startOnLoad: false,
    // Strict: no click handlers, no HTML in labels, text encoded.
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'default',
    fontFamily: FONT,
    // Labels as SVG text, not HTML in <foreignObject>: some browsers leave that out of a picture.
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    maxTextSize: MAX_DIAGRAM,
    suppressErrorRendering: true,
  })
  // Parse first: a bad diagram throws here with the reason, before anything is drawn.
  await mermaid.parse(source)
  const { svg } = await mermaid.render(`nf-diagram-${++n}`, source)
  return svg
}
