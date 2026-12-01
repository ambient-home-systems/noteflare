/** The app's background in each theme: the browser's and the phone status bar's color follow it. */
export const THEME_COLORS = { light: '#f7f6f4', dark: '#18181a' } as const

export type Theme = 'light' | 'dark' | 'system'

/** Dark or not: the stored choice, or the system's when there is none (or it's "system"). */
export const isDark = (theme: string | null, systemDark: boolean) => theme === 'dark' || (theme !== 'light' && systemDark)

/**
 * What each `<meta name="theme-color">` should say. index.html has one for light and one for dark
 * (`media="(prefers-color-scheme: …)"`), so with Follow system the browser picks before any script runs;
 * a theme chosen in NoteFlare that differs from the system's sets both to it (M-15).
 */
export function themeColorFor(meta: { media: string }, theme: string | null, systemDark: boolean): string {
  if (theme === 'light' || theme === 'dark') return THEME_COLORS[theme]
  if (/dark/.test(meta.media)) return THEME_COLORS.dark
  if (/light/.test(meta.media)) return THEME_COLORS.light
  return THEME_COLORS[systemDark ? 'dark' : 'light']
}

/** The dark class and the theme-color tags for this theme. public/theme.js does the same before the first paint. */
export function applyTheme(theme: string | null, systemDark: boolean, doc: Document = document) {
  doc.documentElement.classList.toggle('dark', isDark(theme, systemDark))
  doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', themeColorFor(m, theme, systemDark)))
}
