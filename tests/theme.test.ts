import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyTheme, isDark, THEME_COLORS, themeColorFor } from '../src/lib/theme'

const script = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8')
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

/** Just enough of a page for public/theme.js and applyTheme: <html>'s classes and the theme-color tags. */
function page() {
  const classes = new Set<string>()
  const meta = (media: string, content: string) => {
    const m = { media, content, setAttribute: (_: string, v: string) => void (m.content = v) }
    return m
  }
  const metas = [meta('(prefers-color-scheme: light)', THEME_COLORS.light), meta('(prefers-color-scheme: dark)', THEME_COLORS.dark)]
  const doc = {
    documentElement: { classList: { toggle: (c: string, on: boolean) => void (on ? classes.add(c) : classes.delete(c)) } },
    querySelectorAll: () => metas,
  }
  return { doc, dark: () => classes.has('dark'), colors: () => metas.map((m) => m.content) }
}

/** Run public/theme.js as the browser would, with this stored theme and system setting. */
function runScript(stored: string | null, systemDark: boolean) {
  const p = page()
  const window = { matchMedia: () => ({ matches: systemDark }) }
  new Function('window', 'document', 'localStorage', 'matchMedia', script)(window, p.doc, { getItem: () => stored }, window.matchMedia)
  return p
}

describe('theme before the first paint (M-15)', () => {
  const cases: [string | null, boolean][] = [null, 'system', 'light', 'dark'].flatMap((s) => [[s, false], [s, true]] as [string | null, boolean][])

  it.each(cases)('stored %s, system dark %s: public/theme.js and applyTheme agree', (stored, systemDark) => {
    const before = runScript(stored, systemDark)
    const after = page()
    applyTheme(stored, systemDark, after.doc as unknown as Document)
    expect(before.dark()).toBe(isDark(stored, systemDark))
    expect(after.dark()).toBe(before.dark())
    expect(after.colors()).toEqual(before.colors())
  })

  it('a theme chosen against the system sets both theme-color tags to it', () => {
    expect(runScript('dark', false).colors()).toEqual([THEME_COLORS.dark, THEME_COLORS.dark])
    expect(runScript('light', true).colors()).toEqual([THEME_COLORS.light, THEME_COLORS.light])
    // Following the system again puts each tag back to its own.
    expect(themeColorFor({ media: '(prefers-color-scheme: dark)' }, 'system', false)).toBe(THEME_COLORS.dark)
  })

  it('survives storage that throws (private mode)', () => {
    const p = page()
    const window = { matchMedia: () => ({ matches: true }) }
    const throwing = { getItem: () => { throw new Error('denied') } }
    new Function('window', 'document', 'localStorage', 'matchMedia', script)(window, p.doc, throwing, window.matchMedia)
    expect(p.dark()).toBe(true)
  })

  it('index.html loads it as a blocking external script, with a theme-color per system theme', () => {
    expect(html).toMatch(/<script src="\/theme\.js"><\/script>/)
    expect(html).not.toMatch(/<script>(?!\s*<\/script>)/) // no inline script: the CSP forbids it
    expect(html).toContain(`<meta name="theme-color" content="${THEME_COLORS.light}" media="(prefers-color-scheme: light)" />`)
    expect(html).toContain(`<meta name="theme-color" content="${THEME_COLORS.dark}" media="(prefers-color-scheme: dark)" />`)
    expect(script).toContain(`'${THEME_COLORS.light}'`)
    expect(script).toContain(`'${THEME_COLORS.dark}'`)
  })
})
