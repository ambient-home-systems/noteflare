/**
 * Draws formulas with KaTeX. Loaded on its own the first time a note with a formula is drawn
 * (src/components/MathFormula.tsx), with KaTeX's styles and fonts, which are served from the app.
 */
import katex from 'katex'
import 'katex/dist/katex.min.css'

/**
 * A formula's HTML. Throws (a KaTeX ParseError with the reason) when it can't be drawn.
 *
 * `trust: false` refuses \href, \url, \includegraphics and the HTML-making commands, so a formula
 * can link nowhere and load nothing; `maxExpand` and `maxSize` bound what a formula can cost.
 */
export function renderMath(tex: string, display: boolean, output: 'htmlAndMathml' | 'mathml' = 'htmlAndMathml'): string {
  return katex.renderToString(tex, {
    displayMode: display,
    throwOnError: true,
    trust: false,
    strict: 'ignore',
    maxExpand: 500,
    maxSize: 40,
    // MathML alone needs no styles or fonts: a downloaded web page draws it with the browser's own.
    output,
  })
}
