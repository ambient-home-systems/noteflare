import { describe, expect, it } from 'vitest'
import { fitToContent, supportsFieldSizing, type Growable } from '../src/lib/autoGrow'

describe('textareas that grow with their text (M-06)', () => {
  it('uses CSS field-sizing where the browser has it', () => {
    expect(supportsFieldSizing({ supports: (p, v) => p === 'field-sizing' && v === 'content' })).toBe(true)
  })

  it('grows by script where it does not (Safari before 26.2)', () => {
    expect(supportsFieldSizing({ supports: () => false })).toBe(false)
  })

  it('does nothing without a CSS object', () => {
    expect(supportsFieldSizing(undefined)).toBe(true)
    expect(supportsFieldSizing({})).toBe(true)
  })

  it('sets the height to the text plus the borders, measured at height auto', () => {
    const heights: string[] = []
    let height = '144px'
    const el: Growable = {
      style: {
        get height() {
          return height
        },
        set height(v) {
          heights.push(v)
          height = v
        },
      },
      // Measured with the height at auto: what the text needs.
      get scrollHeight() {
        return height === 'auto' ? 300 : 999
      },
      offsetHeight: 302,
      clientHeight: 300,
    }
    fitToContent(el)
    expect(heights).toEqual(['auto', '302px'])
  })
})
