import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { checkTarget, fetchPictures, MAX_PAGE_PICTURES, parseHead, unfurl, UnfurlError } from '../worker/unfurl'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const OWN = ['notes.example.org']
type Page = () => Response | Promise<Response>

/** A tiny web: URL → response. Records what was fetched, and how. */
function web(pages: Record<string, Page>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const page = pages[url]
    if (!page) return new Response('not found', { status: 404 })
    return page()
  }) as unknown as typeof fetch
  return { fetcher, calls }
}
const html = (body: string, type = 'text/html; charset=utf-8') => () => new Response(body, { headers: { 'Content-Type': type } })
const png = (bytes = 64) => () => new Response(new Uint8Array(bytes).fill(7), { headers: { 'Content-Type': 'image/png' } })
const redirect = (to: string, status = 301) => () => new Response(null, { status, headers: { Location: to } })
const code = async (p: Promise<unknown>) => {
  try {
    await p
    return 'ok'
  } catch (e) {
    return e instanceof UnfurlError ? e.code : String(e)
  }
}

describe('reading a page', () => {
  it('takes the Open Graph title, description, site name and touch icon', async () => {
    const { fetcher } = web({
      'https://example.com/post': html(`<!doctype html><html><head>
        <title>Fallback</title>
        <meta property="og:title" content="A &quot;great&quot; post &amp; more">
        <meta property='og:description' content='All   about
          cats &#39;n&#x27; dogs'>
        <meta property="og:site_name" content="Example">
        <link rel="icon" href="/favicon.ico">
        <link rel="apple-touch-icon" href="/touch.png">
        </head><body><meta property="og:title" content="not in head"></body></html>`),
      'https://example.com/touch.png': png(),
    })
    const r = await unfurl('https://example.com/post', { ownHosts: OWN, fetcher })
    expect(r).toMatchObject({ url: 'https://example.com/post', title: 'A "great" post & more', description: "All about cats 'n' dogs", siteName: 'Example' })
    expect(r.icon?.type).toBe('image/png')
    expect(atob(r.icon!.data)).toHaveLength(64)
  })

  it('falls back to <title>, the description meta and /favicon.ico', async () => {
    const { fetcher, calls } = web({
      'https://example.com/': html('<head><title> Plain page </title><meta name="description" content="Plain."></head>'),
      'https://example.com/favicon.ico': () => new Response(new Uint8Array(30), { headers: { 'Content-Type': 'image/x-icon' } }),
    })
    const r = await unfurl('https://example.com/', { ownHosts: OWN, fetcher })
    expect(r).toMatchObject({ title: 'Plain page', description: 'Plain.', icon: { type: 'image/x-icon' } })
    // Never sends cookies or credentials: there are none to send, and redirects are followed by hand.
    expect(calls.every((c) => c.init.redirect === 'manual' && !new Headers(c.init.headers).has('Cookie'))).toBe(true)
  })

  it('keeps a link to something that is not a page, without a title', async () => {
    const { fetcher } = web({ 'https://example.com/paper.pdf': () => new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }) })
    expect(await unfurl('https://example.com/paper.pdf', { ownHosts: OWN, fetcher })).toEqual({ url: 'https://example.com/paper.pdf' })
  })

  it('decodes the page’s character set', async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('<title>Caf'), 0xe9, ...new TextEncoder().encode('</title>')])
    const { fetcher } = web({ 'https://example.com/': () => new Response(bytes, { headers: { 'Content-Type': 'text/html; charset=iso-8859-1' } }) })
    expect((await unfurl('https://example.com/', { ownHosts: OWN, fetcher })).title).toBe('Café')
  })

  it('reads at most 1 MB of a page', async () => {
    let served = 0
    const chunk = new TextEncoder().encode(' '.repeat(64 * 1024))
    const endless = () =>
      new Response(
        new ReadableStream({
          pull(c) {
            served += chunk.length
            if (served > 8 * 1024 * 1024) c.close()
            else c.enqueue(chunk)
          },
        }),
        { headers: { 'Content-Type': 'text/html' } },
      )
    const { fetcher } = web({ 'https://example.com/': endless })
    const r = await unfurl('https://example.com/', { ownHosts: OWN, fetcher })
    expect(r.title).toBeUndefined()
    expect(served).toBeLessThan(2 * 1024 * 1024)
  })

  it('skips an icon that is too large or not an image', async () => {
    const { fetcher } = web({
      'https://example.com/': html('<head><link rel="icon" href="/big.png"><link rel="shortcut icon" href="/page.png"></head>'),
      'https://example.com/big.png': () => new Response(new Uint8Array(200 * 1024), { headers: { 'Content-Type': 'image/png' } }),
      'https://example.com/page.png': html('<html>'),
    })
    expect((await unfurl('https://example.com/', { ownHosts: OWN, fetcher })).icon).toBeUndefined()
  })

  it('fetches the preview image and sends the page back only when asked', async () => {
    const page = `<head><meta property="og:image" content="/cover.jpg"><meta name="twitter:image" content="/other.png"></head><body>Text</body>`
    const { fetcher, calls } = web({
      'https://example.com/a': html(page),
      'https://example.com/cover.jpg': () => new Response(new Uint8Array(500).fill(3), { headers: { 'Content-Type': 'image/jpeg' } }),
    })
    const plain = await unfurl('https://example.com/a', { ownHosts: OWN, fetcher })
    expect(plain.image).toBeUndefined()
    expect(plain.page).toBeUndefined()
    expect(calls.some((c) => c.url.endsWith('/cover.jpg'))).toBe(false)

    const full = await unfurl('https://example.com/a', { ownHosts: OWN, fetcher, image: true, page: true })
    expect(full.image?.type).toBe('image/jpeg')
    expect(atob(full.image!.data)).toHaveLength(500)
    expect(full.page).toBe(page)
  })

  it('skips a preview image that is too large, an SVG, or not an image, and checks its host like any link', async () => {
    const at = (src: string) => html(`<head><meta property="og:image" content="${src}"></head>`)
    const { fetcher } = web({
      'https://example.com/big': at('/big.png'),
      'https://example.com/big.png': () => new Response(new Uint8Array(2 * 1024 * 1024 + 10), { headers: { 'Content-Type': 'image/png' } }),
      'https://example.com/svg': at('/x.svg'),
      'https://example.com/x.svg': () => new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }),
      'https://example.com/local': at('http://127.0.0.1/x.png'),
      'https://example.com/own': at('https://notes.example.org/api/blobs/x'),
    })
    for (const path of ['big', 'svg', 'local', 'own']) {
      const r = await unfurl(`https://example.com/${path}`, { ownHosts: OWN, fetcher, image: true })
      expect(r.image, path).toBeUndefined()
    }
  })

  it('orders icon candidates: touch icon, then PNG or SVG, then any, then /favicon.ico', () => {
    const { icons } = parseHead(
      '<head><link rel="icon" href="a.ico"><link rel="icon" type="image/svg+xml" href="b.svg"><link rel="apple-touch-icon" href="c.png"><link rel="mask-icon" href="d.svg"></head>',
      new URL('https://example.com/x/'),
    )
    expect(icons.map((u) => u.pathname)).toEqual(['/x/c.png', '/x/b.svg', '/x/a.ico', '/favicon.ico'])
  })
})

describe('pictures for a saved copy', () => {
  const pic = (bytes: number, type = 'image/jpeg') => () => new Response(new Uint8Array(bytes).fill(5), { headers: { 'Content-Type': type } })

  it('fetches pictures only, checks each link, and leaves out what it can’t take', async () => {
    const { fetcher, calls } = web({
      'https://example.com/a.jpg': pic(300),
      'https://example.com/b.png': pic(200, 'image/png'),
      'https://example.com/c.svg': pic(50, 'image/svg+xml'),
      'https://example.com/page': html('<html>'),
      'https://example.com/huge.jpg': pic(1536 * 1024 + 1),
    })
    const got = await fetchPictures(
      ['https://example.com/a.jpg', 'https://example.com/b.png', 'https://example.com/c.svg', 'https://example.com/page', 'https://example.com/huge.jpg', 'http://192.168.1.2/x.jpg', 'https://notes.example.org/api/blobs/x', 'https://example.com/a.jpg', 42],
      { ownHosts: OWN, fetcher },
    )
    expect(Object.keys(got).sort()).toEqual(['https://example.com/a.jpg', 'https://example.com/b.png'])
    expect(got['https://example.com/a.jpg']).toMatchObject({ type: 'image/jpeg' })
    expect(atob(got['https://example.com/a.jpg'].data)).toHaveLength(300)
    // The local and own-host links were never fetched; the repeated one only once.
    expect(calls.map((c) => c.url).filter((u) => /192\.168|notes\.example/.test(u))).toEqual([])
    expect(calls.filter((c) => c.url === 'https://example.com/a.jpg')).toHaveLength(1)
  })

  it('takes at most 12 pictures and 8 MB in all', async () => {
    const pages: Record<string, Page> = {}
    const urls = Array.from({ length: 20 }, (_, i) => `https://example.com/${i}.jpg`)
    for (const u of urls) pages[u] = pic(1024 * 1024)
    const { fetcher, calls } = web(pages)
    const got = await fetchPictures(urls, { ownHosts: OWN, fetcher })
    expect(calls.length).toBeLessThanOrEqual(MAX_PAGE_PICTURES)
    expect(Object.keys(got)).toHaveLength(8)
  })

  it('is a route for the web app only, like the page fetch', async () => {
    const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: 'me@example.com', DB: {} as never } as never
    const res = await worker.fetch(new Request('http://localhost/api/unfurl/images', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"urls":"x"}' }) as never, env, {} as never)
    expect(res.status).toBe(400)
  })
})

describe('guard rails', () => {
  it('only fetches public http(s) links on standard ports', () => {
    const blocked = [
      'http://127.0.0.1/',
      'http://2130706433/', // 127.0.0.1 written as one number
      'http://0x7f.0.0.1/',
      'http://[::1]/',
      'http://localhost/',
      'http://printer.local/',
      'http://router.lan/',
      'http://nas/',
      'https://example.com:8443/',
      'https://user:pass@example.com/',
      'https://notes.example.org/api/vault',
      'https://cdn.notes.example.org/',
    ]
    for (const u of blocked) expect(() => checkTarget(u, OWN), u).toThrow(UnfurlError)
    for (const u of ['ftp://example.com/', 'javascript:alert(1)', 'not a url']) expect(() => checkTarget(u, OWN), u).toThrow(/bad_url/)
    expect(checkTarget('https://example.com:443/a', OWN).href).toBe('https://example.com/a')
  })

  it('checks every redirect, and follows at most five', async () => {
    const intoLan = web({ 'https://example.com/': redirect('http://10.0.0.5/admin') })
    expect(await code(unfurl('https://example.com/', { ownHosts: OWN, fetcher: intoLan.fetcher }))).toBe('blocked')
    expect(intoLan.calls).toHaveLength(1)

    const chain: Record<string, Page> = {}
    for (let i = 0; i < 7; i++) chain[`https://example.com/${i}`] = redirect(`/${i + 1}`, 302)
    expect(await code(unfurl('https://example.com/0', { ownHosts: OWN, fetcher: web(chain).fetcher }))).toBe('too_many_redirects')

    const fine = web({ 'https://example.com/old': redirect('/new'), 'https://example.com/new': html('<title>New</title>') })
    expect(await unfurl('https://example.com/old', { ownHosts: OWN, fetcher: fine.fetcher })).toMatchObject({ url: 'https://example.com/new', title: 'New' })
  })

  it('gives up on a page that does not answer in time', async () => {
    const hang = (async (_u: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError'))))) as unknown as typeof fetch
    expect(await code(unfurl('https://example.com/', { ownHosts: OWN, fetcher: hang, timeoutMs: 50 }))).toBe('fetch_failed')
  })

  it('reports a page that answers with an error', async () => {
    expect(await code(unfurl('https://example.com/missing', { ownHosts: OWN, fetcher: web({}).fetcher }))).toBe('fetch_failed')
  })
})

describe('the /unfurl route', () => {
  const DB = { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }), first: async () => null }) }) }
  const env = (extra: object = {}) => ({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: 'me@example.com', DB, ...extra }) as never
  const call = (e: never, body: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json' }, path = '/api/unfurl') =>
    worker.fetch(new Request(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body), headers }) as never, e, {} as never)

  it('is for the web app only, takes JSON and is rate-limited', async () => {
    expect((await call(env(), { url: 'http://127.0.0.1/' })).status).toBe(422)
    expect(await (await call(env(), { url: 'http://127.0.0.1/' })).json()).toEqual({ error: 'blocked' })
    expect((await call(env(), { nope: 1 })).status).toBe(400)
    expect((await call(env(), { url: 'https://example.com/' }, { 'Content-Type': 'text/plain' })).status).toBe(415)
    const limited = env({ UNFURL_LIMITER: { limit: async () => ({ success: false }) } })
    expect((await call(limited, { url: 'https://example.com/' })).status).toBe(429)
    // API tokens can't use it: /api/v1 answers 401 or 403, never fetching anything.
    const v1 = await call(env(), { url: 'https://example.com/' }, { 'Content-Type': 'application/json', Authorization: `Bearer nf_${'a'.repeat(43)}` }, '/api/v1/unfurl')
    expect([401, 403]).toContain(v1.status)
  })
})
