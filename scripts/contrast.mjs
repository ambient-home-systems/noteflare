#!/usr/bin/env node
/**
 * Contrast of the theme's text and control colors, read from src/index.css, in both themes.
 *
 *   node scripts/contrast.mjs            a Markdown report
 *   node scripts/contrast.mjs --check    the same, and exit 1 if any pair misses WCAG AA
 *
 * Text (muted, link, syntax) needs 4.5:1 on every note tint; the input border and the focus ring
 * need 3:1. Syntax colors are measured on a code block's background (the tint with 7% of the text
 * color over it), which is where they're drawn. tests/contrast.test.ts runs the check.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const TINTS = ['default', 'sand', 'sage', 'sky', 'lilac', 'rose', 'clay', 'slate']
const SYNTAX = ['attr', 'code-inline', 'command', 'comment', 'deleted', 'function', 'heading', 'inserted', 'keyword', 'link', 'literal', 'meta', 'number', 'operator', 'property', 'selector', 'string', 'tag', 'type', 'variable']
const CSS = fileURLToPath(new URL('../src/index.css', import.meta.url))

/** The custom properties set on :root and .dark, in order: later blocks win. */
export function themeTokens(css) {
  const light = {}
  const dark = {}
  for (const m of css.matchAll(/(^|\n)\s*(:root|\.dark)\s*\{([^}]*)\}/g)) {
    const into = m[2] === ':root' ? light : dark
    for (const d of m[3].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) into[d[1]] = d[2].trim()
  }
  return { light, dark: { ...light, ...dark } }
}

// ---- color math: sRGB hex, color-mix in oklab, WCAG contrast

const hex = (s) => {
  const h = s.slice(1)
  const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h
  const n = (i) => parseInt(full.slice(i, i + 2), 16) / 255
  return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? n(6) : 1 }
}
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
const clamp = (x) => Math.min(1, Math.max(0, x))

function toOklab({ r, g, b }) {
  const [R, G, B] = [r, g, b].map(toLinear)
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, A: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s }
}
function fromOklab({ L, A, B }) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const R = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
  const G = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
  const Bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  return { r: clamp(toGamma(R)), g: clamp(toGamma(G)), b: clamp(toGamma(Bl)) }
}

/** color-mix(in oklab, a p, b): b may be transparent, which only lowers the alpha. */
function mix(a, p, b) {
  if (b === 'transparent') return { ...a, a: a.a * p }
  const x = toOklab(a)
  const y = toOklab(b)
  const lab = { L: x.L * p + y.L * (1 - p), A: x.A * p + y.A * (1 - p), B: x.B * p + y.B * (1 - p) }
  return { ...fromOklab(lab), a: a.a * p + b.a * (1 - p) }
}

/** A token's value as a color, following var() and color-mix(). */
export function resolve(value, tokens, depth = 0) {
  if (depth > 10) throw new Error(`var() loop at ${value}`)
  const v = value.trim()
  if (v === 'transparent') return 'transparent'
  if (v.startsWith('#')) return hex(v)
  const ref = v.match(/^var\((--[\w-]+)\)$/)
  if (ref) return resolve(tokens[ref[1]], tokens, depth + 1)
  const cm = v.match(/^color-mix\(in oklab,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+)\)$/)
  if (cm) return mix(resolve(cm[1], tokens, depth + 1), Number(cm[2]) / 100, resolve(cm[3], tokens, depth + 1))
  throw new Error(`can't read color ${v}`)
}

/** A color with alpha laid over an opaque one. */
const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 })
const luminance = ({ r, g, b }) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
export function contrast(fg, bg) {
  const solid = fg.a < 1 ? over(fg, bg) : fg
  const [a, b] = [luminance(solid), luminance(bg)].sort((x, y) => y - x)
  return (a + 0.05) / (b + 0.05)
}

/** Every pair the report measures, per theme: what, on what, the ratio and what it needs. */
export function measure(css = readFileSync(CSS, 'utf8')) {
  const themes = themeTokens(css)
  const rows = []
  for (const [theme, tokens] of Object.entries(themes)) {
    const color = (name) => resolve(`var(${name})`, tokens)
    const fgColor = color('--foreground')
    for (const tint of TINTS) {
      const bg = color(`--note-${tint}`)
      for (const name of ['--muted-foreground', '--link']) rows.push({ theme, fg: name, bg: tint, ratio: contrast(color(name), bg), need: 4.5 })
      // Code blocks: the tint with 7% of the text color over it (.md pre in index.css).
      const pre = over({ ...fgColor, a: 0.07 }, bg)
      for (const s of SYNTAX) rows.push({ theme, fg: `--th-${s}`, bg: tint, ratio: contrast(color(`--th-${s}`), pre), need: 4.5 })
    }
    for (const bg of ['--background', '--surface', '--muted']) rows.push({ theme, fg: '--muted-foreground', bg, ratio: contrast(color('--muted-foreground'), color(bg)), need: 4.5 })
    for (const bg of ['--surface', '--background']) rows.push({ theme, fg: '--input', bg, ratio: contrast(color('--input'), color(bg)), need: 3 })
    for (const bg of ['--background', '--surface', ...TINTS.map((t) => `--note-${t}`)]) rows.push({ theme, fg: '--ring', bg, ratio: contrast(color('--ring'), color(bg)), need: 3 })
    rows.push({ theme, fg: '--destructive-foreground', bg: '--destructive', ratio: contrast(color('--destructive-foreground'), color('--destructive')), need: 4.5 })
    rows.push({ theme, fg: '--primary-foreground', bg: '--primary', ratio: contrast(color('--primary-foreground'), color('--primary')), need: 4.5 })
    // Find in note: the marked words while reading (their own ink) and while editing (the theme's text over the mark).
    for (const [fg, bg] of [['--find-ink', '--find'], ['--find-ink', '--find-current'], ['--foreground', '--find-under'], ['--foreground', '--find-under-current']])
      rows.push({ theme, fg, bg, ratio: contrast(color(fg), color(bg)), need: 4.5 })
  }
  return rows
}

const cell = (r) => `${r.ratio.toFixed(2)}${r.ratio < r.need ? ' ✗' : ''}`

/** The report as Markdown tables. */
export function report(rows = measure()) {
  const out = []
  const themes = ['light', 'dark']
  out.push('### Muted text and links on note tints (need 4.5)', '')
  out.push(`| Theme | Color | ${TINTS.join(' | ')} |`, `|---|---|${TINTS.map(() => '---:').join('|')}|`)
  for (const theme of themes)
    for (const fg of ['--muted-foreground', '--link'])
      out.push(`| ${theme} | \`${fg}\` | ${TINTS.map((t) => cell(rows.find((r) => r.theme === theme && r.fg === fg && r.bg === t))).join(' | ')} |`)
  out.push('', '### Syntax colors on code blocks, lowest over all tints (need 4.5)', '')
  out.push('| Color | Light | Dark |', '|---|---:|---:|')
  for (const s of SYNTAX) {
    const worst = (theme) => rows.filter((r) => r.theme === theme && r.fg === `--th-${s}`).sort((a, b) => a.ratio - b.ratio)[0]
    out.push(`| \`--th-${s}\` | ${themes.map((th) => `${cell(worst(th))} (${worst(th).bg})`).join(' | ')} |`)
  }
  out.push('', '### Other pairs', '')
  out.push('| Pair | Need | Light | Dark |', '|---|---:|---:|---:|')
  const others = rows.filter((r) => r.theme === 'light' && !r.fg.startsWith('--th-') && !TINTS.includes(r.bg) && !(r.fg === '--ring' && r.bg.startsWith('--note-')))
  for (const r of others) {
    const d = rows.find((x) => x.theme === 'dark' && x.fg === r.fg && x.bg === r.bg)
    out.push(`| \`${r.fg}\` on \`${r.bg}\` | ${r.need} | ${cell(r)} | ${cell(d)} |`)
  }
  const ringOnTints = (theme) => rows.filter((r) => r.theme === theme && r.fg === '--ring' && r.bg.startsWith('--note-')).sort((a, b) => a.ratio - b.ratio)[0]
  out.push(`| \`--ring\` on note tints, lowest | 3 | ${cell(ringOnTints('light'))} (${ringOnTints('light').bg.slice(7)}) | ${cell(ringOnTints('dark'))} (${ringOnTints('dark').bg.slice(7)}) |`)
  const failing = rows.filter((r) => r.ratio < r.need)
  out.push('', failing.length ? `**${failing.length} pairs miss AA.**` : 'Every pair meets WCAG AA.')
  return { text: out.join('\n'), failing }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { text, failing } = report()
  console.log(text)
  if (process.argv.includes('--check') && failing.length) process.exit(1)
}
