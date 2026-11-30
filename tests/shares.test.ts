import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { purgeShares } from '../worker/shares'
import { createShareLink, openShare, sealShare, shareUrl } from '../src/lib/share'
import { api, ApiError } from '../src/lib/api'
import type { ShareInfo, SharedNote } from '../shared/types'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const NOTE_ID = '11111111-2222-4333-8444-555555555555'
const ME = 'me@example.com'

interface Share { id: string; user: string; noteId: string; ciphertext: string; iv: string; expiresAt: number | null; createdAt: number }
interface NoteRow { id: string; user: string; trashedAt: number | null }

/** A tiny D1 stand-in with the notes and shares tables. */
function fakeDb() {
  const notes: NoteRow[] = [{ id: NOTE_ID, user: ME, trashedAt: null }]
  const shares: Share[] = []
  const noteRow = (n: NoteRow) => ({ id: n.id, ciphertext: 'Y3Q=', iv: 'aXY=', pinned: 0, archived: 0, trashed_at: n.trashedAt, position: 0, version: 1, created_at: 1, updated_at: 1 })
  const run = (sql: string, a: unknown[]) => {
    if (sql.includes('FROM settings')) return { results: [] }
    // Earlier versions (worker/revisions.ts) aren't what these tests are about: none are kept.
    if (sql.includes('note_revisions') || sql.includes('storage_usage')) return { changes: 0, results: [], first: null }
    if (sql.startsWith('SELECT s.ciphertext')) {
      const [id] = a as [string]
      const s = shares.find((x) => x.id === id)
      const n = s && notes.find((x) => x.user === s.user && x.id === s.noteId && x.trashedAt === null)
      return { first: s && n ? { ciphertext: s.ciphertext, iv: s.iv, expires_at: s.expiresAt } : null }
    }
    if (sql.startsWith('SELECT id, ciphertext') && sql.includes('FROM notes')) {
      const n = notes.find((x) => x.user === a[0] && x.id === a[1])
      return { first: n ? noteRow(n) : null }
    }
    if (sql.startsWith('SELECT COUNT(*) AS n FROM shares'))
      return { first: { n: shares.filter((s) => s.user === a[0] && (s.expiresAt === null || s.expiresAt > (a[1] as number))).length } }
    if (sql.startsWith('SELECT id, note_id')) {
      const results = shares
        .filter((s) => s.user === a[0] && (s.expiresAt === null || s.expiresAt > (a[1] as number)))
        .map((s) => ({ id: s.id, note_id: s.noteId, expires_at: s.expiresAt, created_at: s.createdAt }))
      return { results }
    }
    if (sql.startsWith('INSERT INTO shares')) {
      const [id, user, noteId, ciphertext, iv, expiresAt, createdAt] = a as [string, string, string, string, string, number | null, number]
      if (shares.some((s) => s.id === id)) return { changes: 0 }
      shares.push({ id, user, noteId, ciphertext, iv, expiresAt, createdAt })
      return { changes: 1 }
    }
    if (sql.startsWith('DELETE FROM shares WHERE user_id = ? AND id = ?')) return { changes: remove((s) => s.user === a[0] && s.id === a[1]) }
    if (sql.startsWith('DELETE FROM shares WHERE user_id = ? AND note_id = ?')) return { changes: remove((s) => s.user === a[0] && s.noteId === a[1]) }
    if (sql.startsWith('DELETE FROM shares WHERE expires_at')) return { changes: remove((s) => s.expiresAt !== null && s.expiresAt <= (a[0] as number)) }
    if (sql.startsWith('DELETE FROM shares WHERE NOT EXISTS')) return { changes: remove((s) => !notes.some((n) => n.user === s.user && n.id === s.noteId)) }
    if (sql.startsWith('UPDATE notes SET')) {
      const n = notes.find((x) => x.user === a[a.length - 3] && x.id === a[a.length - 2])
      if (!n) return { changes: 0 }
      n.trashedAt = a[6] as number | null
      return { changes: 1 }
    }
    if (sql.startsWith('DELETE FROM notes')) {
      const i = notes.findIndex((x) => x.user === a[0] && x.id === a[1] && x.trashedAt !== null)
      if (i < 0) return { changes: 0 }
      notes.splice(i, 1)
      return { changes: 1 }
    }
    throw new Error(`unexpected SQL: ${sql}`)
  }
  const remove = (f: (s: Share) => boolean) => {
    const before = shares.length
    for (let i = shares.length - 1; i >= 0; i--) if (f(shares[i])) shares.splice(i, 1)
    return before - shares.length
  }
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    all: async () => ({ results: run(sql, args).results ?? [] }),
    first: async () => run(sql, args).first ?? null,
    run: async () => ({ meta: { changes: run(sql, args).changes ?? 0 } }),
  })
  return {
    notes,
    shares,
    prepare: (sql: string) => stmt(sql.trim().replace(/\s+/g, ' ')),
    batch: (statements: ReturnType<typeof stmt>[]) => Promise.all(statements.map((x) => x.run())),
  }
}

type Db = ReturnType<typeof fakeDb>
const devEnv = (db: Db) => ({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: ME, DB: db }) as never
/** A deployment behind Access, called without an Access token. */
const accessEnv = (db: Db) => ({ ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com', ACCESS_AUD: 'aud', DB: db }) as never
const call = (e: never, method: string, path: string, body?: unknown, host = 'localhost') =>
  worker.fetch(
    new Request(`http://${host}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }) as never,
    e,
    { waitUntil: () => {}, passThroughOnException: () => {} } as never,
  )

const note = { id: NOTE_ID, title: 'Groceries', body: 'eggs\nmilk' }

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))

/** A link as made before v0.9: 16-byte id, AES-256-GCM key. */
async function sealOldShare() {
  const id = b64url(crypto.getRandomValues(new Uint8Array(16)))
  const raw = crypto.getRandomValues(new Uint8Array(32))
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const pt = new TextEncoder().encode(JSON.stringify({ title: note.title, body: note.body }))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`share:${id}`) }, key, pt))
  return { body: { id, noteId: note.id, ciphertext: b64(ct), iv: b64(iv), days: 7 as const }, key: b64url(raw) }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('share crypto', () => {
  it('round-trips a snapshot, and only with the right key and id', async () => {
    const { body, key } = await sealShare(note, 7)
    expect(await openShare(body.id, key, body.ciphertext, body.iv)).toEqual({ title: 'Groceries', body: 'eggs\nmilk' })
    const other = await sealShare(note, 7)
    await expect(openShare(body.id, other.key, body.ciphertext, body.iv)).rejects.toThrow()
    await expect(openShare(other.body.id, key, body.ciphertext, body.iv)).rejects.toThrow()
  })

  it('never puts the key in what is sent to the server', async () => {
    const { body, key } = await sealShare(note, null)
    expect(key).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(body.id).toMatch(/^[A-Za-z0-9_-]{11}$/)
    expect(JSON.stringify(body)).not.toContain(key)
    expect(Object.keys(body).sort()).toEqual(['ciphertext', 'days', 'id', 'iv', 'noteId'])
    expect(JSON.stringify(body)).not.toContain('Groceries')
    expect(shareUrl(body.id, key, 'https://n.example')).toBe(`https://n.example/s/${body.id}#${key}`)
  })

  it('shares a note as large as the server accepts', async () => {
    // About 380 KB of text: the largest note the server stores. Spreading that many bytes into
    // one call throws in V8 (Chrome, Edge, Android), so the encoding must work in chunks.
    const big = { id: NOTE_ID, title: 'Log', body: 'x'.repeat(380 * 1024) }
    const { body, key } = await sealShare(big, 7)
    expect(await openShare(body.id, key, body.ciphertext, body.iv)).toEqual({ title: 'Log', body: big.body })
  })

  it('still opens a link made in the old, longer format', async () => {
    const { body, key } = await sealOldShare()
    expect(body.id).toHaveLength(22)
    expect(key).toHaveLength(43)
    expect(await openShare(body.id, key, body.ciphertext, body.iv)).toEqual({ title: 'Groceries', body: 'eggs\nmilk' })
  })

  it('seals again under a new id when the id is taken', async () => {
    vi.stubGlobal('location', { origin: 'https://n.example' })
    const sent: string[] = []
    vi.spyOn(api, 'createShare').mockImplementation(async (body) => {
      sent.push(body.id)
      if (sent.length === 1) throw new ApiError(409, { error: 'conflict' })
      return { id: body.id, noteId: body.noteId, expiresAt: null, createdAt: 1 }
    })
    const { url, info } = await createShareLink(note, null)
    expect(sent).toHaveLength(2)
    expect(sent[1]).not.toBe(sent[0])
    expect(info.id).toBe(sent[1])
    expect(url).toContain(`/s/${sent[1]}#`)
  })

  it('does not retry other refusals', async () => {
    const create = vi.spyOn(api, 'createShare').mockRejectedValue(new ApiError(409, { error: 'too_many_shares' }))
    await expect(createShareLink(note, null)).rejects.toBeInstanceOf(ApiError)
    expect(create).toHaveBeenCalledTimes(1)
  })
})

describe('share routes', () => {
  const create = async (db: Db, days: 1 | 7 | 30 | null = 7) => {
    const sealed = await sealShare(note, days)
    const res = await call(devEnv(db), 'POST', '/api/shares', sealed.body)
    return { res, sealed }
  }

  it('stores only ciphertext and serves it publicly, behind Access too', async () => {
    const db = fakeDb()
    const { res, sealed } = await create(db)
    expect(res.status).toBe(201)
    const info = (await res.json()) as ShareInfo
    expect(info).toMatchObject({ id: sealed.body.id, noteId: NOTE_ID })
    expect(JSON.stringify(db.shares)).not.toContain(sealed.key)

    const pub = await call(accessEnv(db), 'GET', `/api/share/${sealed.body.id}`, undefined, 'notes.example.com')
    expect(pub.status).toBe(200)
    const shared = (await pub.json()) as SharedNote
    expect(Object.keys(shared).sort()).toEqual(['ciphertext', 'expiresAt', 'iv'])
    expect(await openShare(sealed.body.id, sealed.key, shared.ciphertext, shared.iv)).toEqual({ title: 'Groceries', body: 'eggs\nmilk' })

    const list = (await (await call(devEnv(db), 'GET', '/api/shares')).json()) as ShareInfo[]
    expect(list.map((s) => s.id)).toEqual([sealed.body.id])
  })

  it('keeps every other API route behind Access', async () => {
    const db = fakeDb()
    for (const [m, p] of [
      ['GET', '/api/shares'],
      ['POST', '/api/shares'],
      ['GET', '/api/notes'],
      ['GET', '/api/vault'],
      ['GET', '/api/v1/notes'],
      ['GET', '/api/share'],
    ] as const) {
      const res = await call(accessEnv(db), m, p, m === 'POST' ? {} : undefined, 'notes.example.com')
      expect([401, 403], `${m} ${p}`).toContain(res.status)
    }
  })

  it('returns 404 for revoked, trashed-note and unknown links', async () => {
    const db = fakeDb()
    const pub = (id: string) => call(devEnv(db), 'GET', `/api/share/${id}`)

    const revoked = await create(db)
    expect((await call(devEnv(db), 'DELETE', `/api/shares/${revoked.sealed.body.id}`)).status).toBe(204)
    expect((await pub(revoked.sealed.body.id)).status).toBe(404)

    const trashed = await create(db, null)
    db.notes[0].trashedAt = Date.now()
    expect((await pub(trashed.sealed.body.id)).status).toBe(404)

    expect((await pub('A'.repeat(22))).status).toBe(404)
    expect((await pub('bad')).status).toBe(404)
  })

  it('answers 410 with the date for an expired link, keeps it 30 days for that, then 404', async () => {
    const db = fakeDb()
    const pub = (id: string) => call(devEnv(db), 'GET', `/api/share/${id}`)
    const expiring = await create(db, 1)
    const at = db.shares[0].expiresAt!
    vi.useFakeTimers({ now: at + 3600_000, toFake: ['Date'] })
    const res = await pub(expiring.sealed.body.id)
    expect(res.status).toBe(410)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toEqual({ error: 'expired', expiresAt: at })
    // No ciphertext for an expired link, and it isn't counted as a view or listed for its owner.
    expect(JSON.stringify(body)).not.toContain(db.shares[0].ciphertext)
    expect(((await (await call(devEnv(db), 'GET', '/api/shares')).json()) as unknown[]).length).toBe(0)
    await purgeShares(db as never)
    expect(db.shares).toHaveLength(1)
    vi.setSystemTime(at + 31 * 24 * 3600_000)
    await purgeShares(db as never)
    expect(db.shares).toHaveLength(0)
    expect((await pub(expiring.sealed.body.id)).status).toBe(404)
  })

  it('doesn’t count expired links against the limit', async () => {
    const db = fakeDb()
    for (let i = 0; i < 3; i++) await create(db, 1)
    vi.useFakeTimers({ now: Date.now() + 2 * 24 * 3600_000, toFake: ['Date'] })
    const res = await call(devEnv(db), 'GET', '/api/shares')
    expect(((await res.json()) as unknown[]).length).toBe(0)
    const count = await db.prepare('SELECT COUNT(*) AS n FROM shares WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)').bind(ME, Date.now()).first()
    expect(count).toEqual({ n: 0 })
  })

  it('revokes a note’s links when it is deleted, and refuses links to trashed notes', async () => {
    const db = fakeDb()
    await create(db)
    db.notes[0].trashedAt = Date.now()
    expect((await create(db)).res.status).toBe(404)
    expect((await call(devEnv(db), 'DELETE', `/api/notes/${NOTE_ID}`)).status).toBe(204)
    expect(db.shares).toHaveLength(0)
  })

  it('serves a link made in the old format', async () => {
    const db = fakeDb()
    const old = await sealOldShare()
    expect((await call(devEnv(db), 'POST', '/api/shares', old.body)).status).toBe(201)
    const pub = await call(accessEnv(db), 'GET', `/api/share/${old.body.id}`, undefined, 'notes.example.com')
    expect(pub.status).toBe(200)
    const shared = (await pub.json()) as SharedNote
    expect(await openShare(old.body.id, old.key, shared.ciphertext, shared.iv)).toEqual({ title: 'Groceries', body: 'eggs\nmilk' })
  })

  it('never replaces a link whose id is taken', async () => {
    const db = fakeDb()
    const { sealed } = await create(db)
    const stored = { ...db.shares[0] }
    const again = await sealShare(note, 30)
    const res = await call(devEnv(db), 'POST', '/api/shares', { ...again.body, id: sealed.body.id })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('conflict')
    expect(db.shares).toEqual([stored])
  })

  it('rejects ids of any other length or alphabet', async () => {
    const db = fakeDb()
    const { body } = await sealShare(note, 7)
    for (const id of ['A'.repeat(10), 'A'.repeat(12), 'A'.repeat(21), 'A'.repeat(23), 'A'.repeat(43), 'A'.repeat(10) + '+', 'A'.repeat(10) + '/', 'A'.repeat(21) + '=']) {
      expect((await call(devEnv(db), 'POST', '/api/shares', { ...body, id })).status).toBe(400)
      expect((await call(accessEnv(db), 'GET', `/api/share/${encodeURIComponent(id)}`, undefined, 'notes.example.com')).status).toBe(404)
    }
    expect(db.shares).toHaveLength(0)
  })

  it('rejects malformed links', async () => {
    const db = fakeDb()
    const { body } = await sealShare(note, 7)
    for (const bad of [{}, { ...body, id: 'short' }, { ...body, days: 3 }, { ...body, ciphertext: 'not base64!' }, { ...body, noteId: 'x' }]) {
      expect((await call(devEnv(db), 'POST', '/api/shares', bad)).status).toBe(400)
    }
    expect(db.shares).toHaveLength(0)
  })

  it('accepts both link formats in the share page script', async () => {
    const html = await (await call(accessEnv(fakeDb()), 'GET', `/s/${'A'.repeat(11)}`, undefined, 'notes.example.com')).text()
    const [idRe, keyRe] = [...html.matchAll(/if \(!\/(\^.+?\$)\/\.test\((id|key)\)\)/g)].map((m) => new RegExp(m[1]))
    const fresh = await sealShare(note, 7)
    const old = await sealOldShare()
    for (const s of [fresh, old]) {
      expect(idRe.test(s.body.id)).toBe(true)
      expect(keyRe.test(s.key)).toBe(true)
    }
    expect(idRe.test('A'.repeat(12))).toBe(false)
    expect(keyRe.test('A'.repeat(23))).toBe(false)
    expect(keyRe.test('')).toBe(false)
  })

  it('serves the share page publicly with a strict CSP', async () => {
    const res = await call(accessEnv(fakeDb()), 'GET', `/s/${'A'.repeat(22)}`, undefined, 'notes.example.com')
    expect(res.status).toBe(200)
    const csp = res.headers.get('Content-Security-Policy') ?? ''
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toMatch(/script-src 'nonce-[\w-]+'/)
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const html = await res.text()
    expect(html).toContain('textContent')
    expect(html).not.toContain('innerHTML')
  })

  it('tells an expired link from a revoked one, with the date, in every language', async () => {
    const html = await (await call(accessEnv(fakeDb()), 'GET', `/s/${'A'.repeat(22)}`, undefined, 'notes.example.com')).text()
    expect(html).toContain('res.status === 410')
    const strings = JSON.parse(/const S = (\{.*?\});\n/s.exec(html)![1]) as Record<string, { expired: string; gone: string }>
    expect(Object.keys(strings).sort()).toEqual(['de', 'en', 'es', 'fr', 'pt', 'vi'])
    for (const [lang, t] of Object.entries(strings)) {
      expect(t.expired, lang).toContain('{date}')
      expect(t.gone, lang).not.toBe(t.expired)
    }
  })
})

describe('the shared note page shows Markdown formatted', () => {
  const RENDERER = '(function(){window.noteflareMarkdown=function(){}})()'
  const served: string[] = []
  const env = (assets: 'built' | 'missing' | 'none', shareHost?: string) =>
    ({
      ACCESS_TEAM_DOMAIN: '',
      ACCESS_AUD: '',
      SHARE_HOST: shareHost,
      ...(assets !== 'none' && {
        ASSETS: {
          fetch: async (r: Request) => {
            const path = new URL(r.url).pathname
            served.push(path)
            // A built deployment has the file; without it, the single-page fallback answers with the app's HTML.
            return assets === 'built' && path === '/share/markdown.js'
              ? new Response(RENDERER, { headers: { 'Content-Type': 'application/javascript' } })
              : new Response('<!doctype html>app', { headers: { 'Content-Type': 'text/html' } })
          },
        },
      }),
    }) as never
  const get = (e: never, url: string) => worker.fetch(new Request(url) as never, e, { waitUntil: () => {}, passThroughOnException: () => {} } as never)

  afterEach(() => void (served.length = 0))

  it('loads the renderer with the page’s nonce, and keeps plain text as the fallback', async () => {
    const res = await get(env('built'), `http://notes.example.com/s/${'A'.repeat(22)}`)
    const html = await res.text()
    const nonce = /script-src 'nonce-([\w-]+)'/.exec(res.headers.get('Content-Security-Policy') ?? '')![1]
    expect(html).toContain(`<script nonce="${nonce}" src="/s/markdown.js"></script>`)
    expect(html).toContain('window.noteflareMarkdown')
    expect(html).toContain("$('body').textContent = body")
    expect(html).not.toContain('innerHTML')
  })

  it('offers Contents in every language, scrolling with buttons and never through the address', async () => {
    const html = await (await get(env('built'), `http://notes.example.com/s/${'A'.repeat(22)}`)).text()
    expect(html.match(/"contents":/g)).toHaveLength(6)
    expect(html).toContain('button[data-h]')
    expect(html).toContain('.toc')
    expect(html).not.toContain('innerHTML')
    expect(html).not.toMatch(/location\.hash\s*=[^=]|location\.(?:assign|replace)|history\.(?:push|replace)State|href="#/)
  })

  it('serves the renderer from the build on the share host, and only that file of the build', async () => {
    const res = await get(env('built', 'share.example.com'), 'http://share.example.com/s/markdown.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/javascript; charset=utf-8')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(await res.text()).toBe(RENDERER)
    expect(served).toEqual(['/share/markdown.js'])
    // The share host still serves nothing else of the app, the build's own path included.
    for (const path of ['/share/markdown.js', '/s/other.js', '/index.html']) {
      expect((await get(env('built', 'share.example.com'), `http://share.example.com${path}`)).status, path).toBe(404)
    }
    expect(served).toEqual(['/share/markdown.js'])
  })

  it('answers 404, never the app’s HTML, when the renderer isn’t built', async () => {
    for (const e of [env('missing'), env('none')]) {
      const res = await get(e, 'http://notes.example.com/s/markdown.js')
      expect(res.status).toBe(404)
      expect(await res.text()).not.toContain('<!doctype html>')
    }
  })
})
