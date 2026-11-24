/**
 * A saved copy of a web page, for reading later: the article's text, headings, lists, quotes,
 * code, tables, links and pictures, in the app's own simple style. Everything else is left out:
 * scripts, styles, forms and frames. The copy is built with the browser's HTML parser into a new
 * document, element by element, from a short list of plain tags with almost no attributes, so
 * nothing from the page can run; it's also shown in a sandboxed frame with no scripts.
 *
 * Pictures are never loaded from the site when the copy is read: `pageImages` lists them, the
 * Worker fetches them while saving, the app redraws each one, and the copy carries them inside
 * itself as data: URLs. One that couldn't be fetched is left out.
 */

/** Tags kept as they are. */
const KEEP = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's',
  'del', 'ins', 'mark', 'small', 'sub', 'sup', 'kbd', 'samp', 'var', 'abbr', 'cite', 'q', 'time', 'br', 'hr', 'a', 'table',
  'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'details', 'summary',
])
/** Blocks that only group others: kept as a plain <div>. */
const GROUP = new Set(['div', 'section', 'article', 'main', 'header', 'footer', 'center', 'address', 'hgroup'])
/** Left out with everything inside them. */
const DROP = new Set([
  'script', 'style', 'noscript', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input',
  'button', 'select', 'textarea', 'option', 'label', 'fieldset', 'svg', 'math', 'canvas', 'video', 'audio', 'source', 'track',
  'map', 'area', 'link', 'meta', 'base', 'title', 'head', 'dialog', 'menu', 'nav', 'aside', 'slot',
])
/** Page furniture left out when there's no article to go by. */
const FURNITURE = new Set(['header', 'footer'])

/** Longest copy kept, in characters of HTML, pictures included: it must fit one encrypted blob (10 MB). */
export const MAX_COPY_CHARS = 9_500_000

const STYLE = `
:root { color-scheme: light dark; }
body { margin: 0; padding: 24px 20px 48px; font: 17px/1.65 ui-serif, Georgia, "Times New Roman", serif; color: #1f1d1a; background: #fbfaf7; overflow-wrap: anywhere; }
@media (prefers-color-scheme: dark) { body { color: #e9e6e1; background: #1c1b19; } a { color: #f0a46b; } pre, code { background: #2a2826; } th, td { border-color: #3a3835; } blockquote { border-color: #4a4743; color: #c9c5bf; } }
article { max-width: 42rem; margin: 0 auto; }
h1, h2, h3, h4, h5, h6 { font-family: ui-sans-serif, system-ui, sans-serif; line-height: 1.25; margin: 1.6em 0 0.5em; }
h1 { font-size: 1.9em; margin-top: 0.4em; }
a { color: #b4541a; }
pre, code { font: 0.88em/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; background: #f0ede7; border-radius: 4px; }
code { padding: 0.1em 0.3em; }
pre { padding: 0.8em 1em; overflow-x: auto; }
pre code { padding: 0; background: none; }
blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid #ddd6cc; color: #5b554d; }
table { border-collapse: collapse; margin: 1em 0; display: block; overflow-x: auto; }
th, td { border: 1px solid #ddd6cc; padding: 0.3em 0.6em; text-align: left; vertical-align: top; }
figure { margin: 1em 0; }
img { max-width: 100%; height: auto; border-radius: 4px; }
figcaption { font-size: 0.9em; color: #7a736a; }
hr { border: 0; border-top: 1px solid #ddd6cc; margin: 2em 0; }
`

/** The part of the page worth keeping: its longest <article>, else <main>, else the whole body. */
function pickRoot(doc: Document): { root: Element; whole: boolean } {
  const text = (el: Element) => el.textContent?.replace(/\s+/g, ' ').length ?? 0
  const articles = [...doc.querySelectorAll('article')].sort((a, b) => text(b) - text(a))
  if (articles[0] && text(articles[0]) > 400) return { root: articles[0], whole: false }
  const main = doc.querySelector('main, [role="main"]')
  if (main && text(main) > 200) return { root: main, whole: false }
  return { root: doc.body ?? doc.documentElement, whole: true }
}

function isHidden(el: Element) {
  return el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' || /display\s*:\s*none/i.test(el.getAttribute('style') ?? '')
}

/** A link worth keeping: http(s) or mailto, made absolute against the page. */
function safeHref(raw: string | null, base: string): string | null {
  if (!raw || raw.startsWith('#')) return null
  try {
    const u = new URL(raw, base)
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? u.href : null
  } catch {
    return null
  }
}

/** Where a picture comes from: its src, or the attribute a lazy-loading page keeps it in. Null for tracking pixels and inline data. */
function pictureSource(el: Element, base: string): string | null {
  for (const name of ['src', 'data-src', 'data-lazy-src', 'data-original']) {
    const raw = el.getAttribute(name)?.trim()
    if (!raw || raw.startsWith('data:')) continue
    const size = (a: string) => Number(el.getAttribute(a) ?? NaN)
    if (size('width') <= 2 || size('height') <= 2) return null
    try {
      const u = new URL(raw, base)
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.href
    } catch {
      /* try the next attribute */
    }
  }
  return null
}

interface CopyContext {
  out: Document
  base: string
  whole: boolean
  /** Fetched pictures, by link, as data: URLs. */
  pictures?: ReadonlyMap<string, string>
  /** Collects the links of the pictures the copy would show. */
  found?: string[]
}

/** Copy `from`'s children into `to`, keeping only what's on the lists. */
function copyChildren(from: Node, to: Node, ctx: CopyContext) {
  const { out, base, whole } = ctx
  for (const child of from.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      to.appendChild(out.createTextNode(child.textContent ?? ''))
      continue
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue
    const el = child as Element
    const tag = el.localName
    if (DROP.has(tag) || isHidden(el) || (whole && FURNITURE.has(tag))) continue
    if (tag === 'img') {
      const src = pictureSource(el, base)
      if (!src) continue
      ctx.found?.push(src)
      const data = ctx.pictures?.get(src)
      if (!data) continue
      const img = out.createElement('img')
      img.setAttribute('src', data)
      img.setAttribute('alt', (el.getAttribute('alt') ?? '').slice(0, 300))
      img.setAttribute('loading', 'lazy')
      to.appendChild(img)
      continue
    }
    if (KEEP.has(tag)) {
      const copy = out.createElement(tag)
      if (tag === 'a') {
        const href = safeHref(el.getAttribute('href'), base)
        if (href) {
          copy.setAttribute('href', href)
          copy.setAttribute('target', '_blank')
          copy.setAttribute('rel', 'noopener noreferrer')
        }
      } else if (tag === 'td' || tag === 'th') {
        for (const name of ['colspan', 'rowspan']) {
          const v = el.getAttribute(name)
          if (v && /^\d{1,3}$/.test(v)) copy.setAttribute(name, v)
        }
      } else if (tag === 'ol') {
        const start = el.getAttribute('start')
        if (start && /^-?\d{1,6}$/.test(start)) copy.setAttribute('start', start)
      }
      copyChildren(el, copy, ctx)
      to.appendChild(copy)
    } else if (GROUP.has(tag)) {
      const copy = out.createElement('div')
      copyChildren(el, copy, ctx)
      to.appendChild(copy)
    } else {
      // Anything else (span, font, picture, custom elements…): its contents, without it.
      copyChildren(el, to, ctx)
    }
  }
}

/** Remove blocks left with nothing in them (after buttons and pictures that couldn't be fetched went). */
function prune(el: Element) {
  for (const child of [...el.children]) {
    prune(child)
    const empty = !child.textContent?.trim() && !child.querySelector('img')
    if (!['br', 'hr', 'img'].includes(child.localName) && empty) child.remove()
  }
}

/** Unwrap a <div> that holds a single <div>, so the copy isn't many levels deep. */
function flatten(el: Element) {
  for (const child of [...el.children]) {
    flatten(child)
    while (child.localName === 'div' && child.childNodes.length === 1 && (child.firstChild as Element | null)?.localName === 'div') {
      child.replaceWith(child.firstChild!)
    }
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** The links of the pictures a copy of `html` would show, in order, at most `max`. */
export function pageImages(html: string, url: string, max = 12): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const out = document.implementation.createHTMLDocument('')
  const found: string[] = []
  const { root, whole } = pickRoot(doc)
  copyChildren(root, out.createElement('article'), { out, base: url, whole, found })
  return [...new Set(found)].slice(0, max)
}

/**
 * The saved copy of `html` (fetched from `url`) as a small, self-contained HTML document.
 * `pictures` maps a picture's link to the data: URL to show; any other picture is left out.
 */
export function readableCopy(html: string, url: string, title?: string, pictures?: ReadonlyMap<string, string>): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const out = document.implementation.createHTMLDocument('')
  const article = out.createElement('article')
  const { root, whole } = pickRoot(doc)
  copyChildren(root, article, { out, base: url, whole, pictures })
  prune(article)
  flatten(article)
  const name = (title ?? doc.title ?? '').trim()
  // The page's own title on top, unless the article starts with it.
  const first = article.querySelector('h1')
  if (name && (!first || first.textContent?.trim() !== name)) {
    const h1 = out.createElement('h1')
    h1.textContent = name
    article.prepend(h1)
  }
  const lang = doc.documentElement.getAttribute('lang')
  const body = article.outerHTML.slice(0, MAX_COPY_CHARS)
  return [
    '<!doctype html>',
    `<html${lang && /^[a-zA-Z-]{2,20}$/.test(lang) ? ` lang="${lang}"` : ''}>`,
    '<head><meta charset="utf-8">',
    // Belt and braces: the frame is sandboxed and the app's own policy applies too.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`,
    '<meta name="referrer" content="no-referrer">',
    `<title>${escapeHtml(name)}</title><style>${STYLE}</style></head>`,
    `<body>${body}</body></html>`,
  ].join('')
}
