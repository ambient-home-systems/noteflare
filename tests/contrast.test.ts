import { describe, expect, it } from 'vitest'
// @ts-expect-error: a plain .mjs script (scripts/contrast.mjs), without type declarations
import { contrast, measure, report, resolve, themeTokens } from '../scripts/contrast.mjs'

describe('contrast', () => {
  it('measures like WCAG', () => {
    expect(contrast(resolve('#000000', {}), resolve('#ffffff', {}))).toBeCloseTo(21, 5)
    expect(contrast(resolve('#777777', {}), resolve('#ffffff', {}))).toBeCloseTo(4.48, 2)
    // Text at half strength over white is lighter than the solid color.
    const half = resolve('color-mix(in oklab, #000000 50%, transparent)', {})
    expect(contrast(half, resolve('#ffffff', {}))).toBeLessThan(5)
  })

  it('reads both themes from index.css, dark over light', () => {
    const css = ':root { --a: #ffffff; --b: var(--a); }\n.dark { --a: #000000; }'
    const { light, dark } = themeTokens(css)
    expect(resolve('var(--b)', light)).toMatchObject({ r: 1, g: 1, b: 1 })
    expect(resolve('var(--b)', dark)).toMatchObject({ r: 0, g: 0, b: 0 })
  })

  it('every muted, link and code color, input border and focus ring meets WCAG AA in both themes', () => {
    const rows = measure()
    expect(rows.length).toBeGreaterThan(350)
    const failing = report(rows).failing.map((r: { theme: string; fg: string; bg: string; ratio: number }) => `${r.theme} ${r.fg} on ${r.bg}: ${r.ratio.toFixed(2)}`)
    expect(failing).toEqual([])
  })
})
