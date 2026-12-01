import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PHONE_NARROW, PHONE_QUERY, PHONE_SHORT, TOUCH_ONLY_QUERY } from '../src/lib/phone'

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')

/** The media queries inside a `@custom-variant name { … }` block of src/index.css. */
function variantQueries(name: string): string[] {
  const start = css.indexOf(`@custom-variant ${name} {`)
  expect(start).toBeGreaterThan(-1)
  const end = css.indexOf('\n}', start)
  return [...css.slice(start, end).matchAll(/@media ([^{]+)\{/g)].map((m) => m[1].trim())
}

/** Evaluate the queries used here for a screen: width, height and whether its pointer is coarse. */
function matches(query: string, screen: { w: number; h: number; coarse: boolean }): boolean {
  return query.split(',').some((part) =>
    part
      .trim()
      .split(/\s+and\s+/)
      .every((cond) => {
        const c = cond.trim()
        let m: RegExpMatchArray | null
        if ((m = c.match(/^\(not \(pointer: coarse\)\)$/))) return !screen.coarse
        if (c === '(pointer: coarse)') return screen.coarse
        if ((m = c.match(/^\((width|height) (<|>=) (\d+)px\)$/))) {
          const v = m[1] === 'width' ? screen.w : screen.h
          return m[2] === '<' ? v < Number(m[3]) : v >= Number(m[3])
        }
        throw new Error(`unknown condition ${c}`)
      }),
  )
}

const SCREENS = [
  { name: 'iPhone 15 upright', w: 393, h: 852, coarse: true, phone: true },
  { name: 'iPhone SE upright', w: 375, h: 667, coarse: true, phone: true },
  { name: 'iPhone 15 on its side', w: 852, h: 393, coarse: true, phone: true },
  { name: 'iPhone Pro Max on its side', w: 932, h: 430, coarse: true, phone: true },
  { name: 'iPad upright', w: 820, h: 1180, coarse: true, phone: false },
  { name: 'iPad on its side, keyboard open', w: 1180, h: 420, coarse: true, phone: false },
  { name: 'short desktop window', w: 900, h: 450, coarse: false, phone: false },
  { name: 'narrow desktop window', w: 600, h: 900, coarse: false, phone: true },
  { name: 'desktop', w: 1440, h: 900, coarse: false, phone: false },
]

describe('the phone layout (M-02)', () => {
  it('is defined the same for CSS and for scripts', () => {
    expect(variantQueries('phone')).toEqual([PHONE_NARROW, PHONE_SHORT])
    expect(PHONE_QUERY).toBe(`${PHONE_NARROW}, ${PHONE_SHORT}`)
  })

  it('touch-only: is the same query for CSS and for scripts (M-04)', () => {
    expect(css).toContain(`@custom-variant touch-only (@media ${TOUCH_ONLY_QUERY});`)
  })

  it.each(SCREENS)('$name: phone $phone', (screen) => {
    expect(matches(PHONE_QUERY, screen)).toBe(screen.phone)
  })

  it('desk: is exactly the screens that are not phones', () => {
    const desk = variantQueries('desk').join(', ')
    for (const w of [320, 639, 640, 800, 1023, 1024, 1600])
      for (const h of [300, 499, 500, 900])
        for (const coarse of [true, false]) {
          const screen = { w, h, coarse }
          expect(matches(desk, screen), JSON.stringify(screen)).toBe(!matches(PHONE_QUERY, screen))
        }
  })

  it('leaves no max-sm: or sm: behind in the components', async () => {
    const { readdirSync, statSync } = await import('node:fs')
    const { join } = await import('node:path')
    const root = new URL('../src', import.meta.url).pathname
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]))
    const offenders = walk(root)
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /(^|[\s"'`])(max-)?sm:[\w[!-]/m.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })
})
