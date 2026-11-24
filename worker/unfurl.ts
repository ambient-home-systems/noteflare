/**
 * Title, description, site name and icon of a web page, for a bookmark being saved.
 *
 * The browser can't read other sites (cross-origin rules and the app's own CSP), so the Worker
 * fetches the page. It sees the link at that moment and stores nothing; the app encrypts what
 * comes back, icon included, so the bookmark list never loads anything from other sites.
 *
 * Guard rails, since this fetches whatever link it is given:
 * - http(s) on the standard ports only, no credentials in the link;
 * - no IP-literal hosts, no single-label or local names, never this deployment's own host;
 * - every redirect is checked the same way, at most 5 of them;
 * - at most 1 MB of the page, 100 KB of the icon and 2 MB of the preview image are read, within 5 seconds each;
 * - no cookies or credentials are sent (the Worker has none to send), and the caller is rate-limited.
 * Only the page's <head> matters, so it is read with a small parser rather than a DOM.
 */

import type { UnfurlResult } from '../shared/types'

export type { UnfurlResult }

export type UnfurlErrorCode = 'bad_url' | 'blocked' | 'too_many_redirects' | 'fetch_failed'

export class UnfurlError extends Error {
  constructor(readonly code: UnfurlErrorCode) {
    super(`unfurl: ${code}`)
  }
}

export interface UnfurlOptions {
  /** This deployment's hostnames: never fetched. */
  ownHosts: string[]
  fetcher?: typeof fetch
  timeoutMs?: number
  /** Also fetch the page's preview image (og:image), for the card view. */
  image?: boolean
  /** Also send the page itself back, for a saved copy. The app keeps only a cleaned-up, encrypted copy. */
  page?: boolean
}

const MAX_PAGE_BYTES = 1024 * 1024
const MAX_ICON_BYTES = 100 * 1024
const MAX_IMAGE_BYTES = 2 * 1024 * 1024
/** Pictures for a saved copy: at most this many per page, each and in all at most these sizes. */
export const MAX_PAGE_PICTURES = 12
const MAX_PICTURE_BYTES = 1536 * 1024
const MAX_PICTURES_TOTAL = 8 * 1024 * 1024
/** Image types the app can draw into its own smaller copy. SVG is left out: it's a document, not a picture. */
const PREVIEW_TYPES = /^image\/(png|jpeg|gif|webp|avif)$/
const MAX_REDIRECTS = 5
const TIMEOUT_MS = 5000
const MAX_URL = 4096
const HEADERS = {
  Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
  'User-Agent': 'Mozilla/5.0 (compatible; NoteFlare bookmark preview)',
}

/** The link as a URL this endpoint may fetch, or an UnfurlError saying why not. */
export function checkTarget(raw: string, ownHosts: string[]): URL {
  if (raw.length > MAX_URL) throw new UnfurlError('bad_url')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new UnfurlError('bad_url')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnfurlError('bad_url')
  if (url.username || url.password) throw new UnfurlError('blocked')
  // The URL parser drops a scheme's default port, so any port left is a non-standard one.
  if (url.port) throw new UnfurlError('blocked')
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')
  const local = !host.includes('.') || /(^|\.)(localhost|local|internal|lan|home\.arpa)$/.test(host)
  const own = ownHosts.some((h) => host === h.toLowerCase() || host.endsWith(`.${h.toLowerCase()}`))
  if (isIp || local || own) throw new UnfurlError('blocked')
  return url
}

/** Fetch a checked URL, following at most 5 redirects, each checked too. */
async function fetchChecked(start: URL, opts: UnfurlOptions, accept?: string): Promise<{ url: URL; res: Response }> {
  const fetcher = opts.fetcher ?? fetch
  let url = start
  for (let hop = 0; ; hop++) {
    let res: Response
    try {
      res = await fetcher(url.href, {
        redirect: 'manual',
        headers: accept ? { ...HEADERS, Accept: accept } : HEADERS,
        signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
      })
    } catch {
      throw new UnfurlError('fetch_failed')
    }
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('Location') : null
    if (!location) return { url, res }
    await res.body?.cancel().catch(() => {})
    if (hop >= MAX_REDIRECTS) throw new UnfurlError('too_many_redirects')
    let next: string
    try {
      next = new URL(location, url).href
    } catch {
      throw new UnfurlError('fetch_failed')
    }
    url = checkTarget(next, opts.ownHosts)
  }
}

/** At most `max` bytes of a body; the rest is never read. */
async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < max) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value.subarray(0, max - size))
      size += Math.min(value.length, max - size)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) (out.set(c, at), (at += c.length))
  return out
}

function decodeText(bytes: Uint8Array, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

/** Text from HTML: entities decoded, whitespace collapsed, at most `max` characters. */
function clean(s: string | undefined, max: number): string | undefined {
  if (!s) return undefined
  const text = s
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
      }
      return ENTITIES[e.toLowerCase()] ?? m
    })
    .replace(/\s+/g, ' ')
    .trim()
  return text ? text.slice(0, max) : undefined
}

/** The attributes of each <tag …> in the HTML, names lowercased. */
function tags(html: string, name: string): Record<string, string>[] {
  const out: Record<string, string>[] = []
  for (const m of html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gi'))) {
    const attrs: Record<string, string> = {}
    for (const a of m[1].matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? ''
    }
    out.push(attrs)
  }
  return out
}

/** What a page's <head> says about it. Exported for tests. */
export function parseHead(html: string, base: URL): { title?: string; description?: string; siteName?: string; icons: URL[]; image?: URL } {
  const end = html.search(/<\/head>|<body[\s>]/i)
  const head = end > 0 ? html.slice(0, end) : html
  const meta = new Map<string, string>()
  for (const m of tags(head, 'meta')) {
    const key = (m.property ?? m.name ?? '').toLowerCase()
    if (key && m.content !== undefined && !meta.has(key)) meta.set(key, m.content)
  }
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1]
  // Best icon first: the large touch icon, then PNG or SVG icons, then any other, then /favicon.ico.
  const links = tags(head, 'link').filter((l) => l.href && /(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/i.test(l.rel ?? ''))
  const rank = (l: Record<string, string>) =>
    /apple-touch-icon/i.test(l.rel) ? 0 : /png|svg/i.test(`${l.type ?? ''} ${l.href}`) ? 1 : 2
  const icons: URL[] = []
  for (const l of links.sort((a, b) => rank(a) - rank(b))) {
    try {
      const u = new URL(l.href, base)
      if (u.protocol === 'http:' || u.protocol === 'https:') icons.push(u)
    } catch {
      /* skip a broken href */
    }
  }
  icons.push(new URL('/favicon.ico', base))
  let image: URL | undefined
  for (const key of ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']) {
    const v = meta.get(key)?.trim()
    if (!v) continue
    try {
      const u = new URL(v, base)
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        image = u
        break
      }
    } catch {
      /* try the next one */
    }
  }
  return {
    title: clean(meta.get('og:title') ?? titleTag ?? meta.get('twitter:title'), 300),
    description: clean(meta.get('og:description') ?? meta.get('description') ?? meta.get('twitter:description'), 2000),
    siteName: clean(meta.get('og:site_name') ?? meta.get('application-name'), 200),
    icons,
    ...(image && { image }),
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** The first icon candidate that is a small image; none is fine. */
async function fetchIcon(candidates: URL[], opts: UnfurlOptions): Promise<UnfurlResult['icon']> {
  for (const candidate of candidates.slice(0, 3)) {
    try {
      const target = checkTarget(candidate.href, opts.ownHosts)
      const { res } = await fetchChecked(target, opts, 'image/*')
      const type = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase()
      const size = Number(res.headers.get('Content-Length') ?? 0)
      if (!res.ok || !type.startsWith('image/') || size > MAX_ICON_BYTES) {
        await res.body?.cancel().catch(() => {})
        continue
      }
      const bytes = await readCapped(res, MAX_ICON_BYTES + 1)
      if (!bytes.length || bytes.length > MAX_ICON_BYTES) continue
      return { type, data: toBase64(bytes) }
    } catch {
      /* try the next one */
    }
  }
  return undefined
}

/** The page's preview image, when it is a picture of a sensible size; none is fine. */
async function fetchImage(candidate: URL, opts: UnfurlOptions): Promise<UnfurlResult['image']> {
  try {
    const { res } = await fetchChecked(checkTarget(candidate.href, opts.ownHosts), opts, 'image/*')
    const type = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase()
    const size = Number(res.headers.get('Content-Length') ?? 0)
    if (!res.ok || !PREVIEW_TYPES.test(type) || size > MAX_IMAGE_BYTES) {
      await res.body?.cancel().catch(() => {})
      return undefined
    }
    const bytes = await readCapped(res, MAX_IMAGE_BYTES + 1)
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return undefined
    return { type, data: toBase64(bytes) }
  } catch {
    return undefined
  }
}

/**
 * The pictures of a page being saved, for its copy: up to MAX_PAGE_PICTURES links, each checked
 * like any link, pictures only (no SVG), each at most 1.5 MB and 8 MB in all, a few at a time.
 * Those that can't be fetched are left out. The app redraws each before keeping it.
 */
export async function fetchPictures(urls: unknown, opts: UnfurlOptions): Promise<Record<string, { type: string; data: string }>> {
  const list = Array.isArray(urls) ? [...new Set(urls.filter((u): u is string => typeof u === 'string'))].slice(0, MAX_PAGE_PICTURES) : []
  const out: Record<string, { type: string; data: string }> = {}
  let total = 0
  const one = async (raw: string) => {
    try {
      const { res } = await fetchChecked(checkTarget(raw, opts.ownHosts), opts, 'image/*')
      const type = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase()
      const size = Number(res.headers.get('Content-Length') ?? 0)
      if (!res.ok || !PREVIEW_TYPES.test(type) || size > MAX_PICTURE_BYTES || total + size > MAX_PICTURES_TOTAL) {
        await res.body?.cancel().catch(() => {})
        return
      }
      const bytes = await readCapped(res, MAX_PICTURE_BYTES + 1)
      if (!bytes.length || bytes.length > MAX_PICTURE_BYTES || total + bytes.length > MAX_PICTURES_TOTAL) return
      total += bytes.length
      out[raw] = { type, data: toBase64(bytes) }
    } catch {
      /* left out */
    }
  }
  // Three at a time: quick enough, and gentle on the site.
  for (let i = 0; i < list.length; i += 3) await Promise.all(list.slice(i, i + 3).map(one))
  return out
}

/** Fetch a page and say what it is. Throws UnfurlError when the link can't or mustn't be fetched. */
export async function unfurl(raw: string, opts: UnfurlOptions): Promise<UnfurlResult> {
  const { url, res } = await fetchChecked(checkTarget(raw, opts.ownHosts), opts)
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new UnfurlError('fetch_failed')
  }
  const contentType = res.headers.get('Content-Type') ?? ''
  // A PDF, an image, a download: worth bookmarking, but there's no <head> to read.
  if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
    await res.body?.cancel().catch(() => {})
    return { url: url.href }
  }
  let html: string
  try {
    html = decodeText(await readCapped(res, MAX_PAGE_BYTES), contentType)
  } catch {
    throw new UnfurlError('fetch_failed')
  }
  const { icons, image: imageUrl, ...meta } = parseHead(html, url)
  const [icon, image] = await Promise.all([fetchIcon(icons, opts), opts.image && imageUrl ? fetchImage(imageUrl, opts) : undefined])
  return { url: url.href, ...meta, ...(icon && { icon }), ...(image && { image }), ...(opts.page && { page: html }) }
}
