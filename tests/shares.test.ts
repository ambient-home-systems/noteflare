import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { purgeShares } from '../worker/shares'
import { createShareLink, openShare, openShareWith, ownerSecret, sealShare, shareUrl, updateShareLink } from '../src/lib/share'
import { api, ApiError } from '../src/lib/api'
import type { ShareInfo, SharedNote } from '../shared/types'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const NOTE_ID = '11111111-2222-4333-8444-555555555555'
const ME = 'me@example.com'

interface Share { id: string; user: string; noteId: string; ciphertext: string; iv: string; expiresAt: number | null; createdAt: number; ownerKey?: string | null; kdf?: string | null; ownerPassword?: string | null; updatedAt?: number | null }
interface NoteRow { id: string; user: string; trashedAt: number | null }

/** A tiny D1 stand-in with the notes and shares tables. */
function fakeDb() {
  const notes: NoteRow[] = [{ id: NOTE_ID, user: ME, trashedAt: null }]
  const shares: Share[] = []
  const shareFiles: { shareId: string; fileId: string }[] = []
  const columns = (s: Share) => ({
    id: s.id,
    note_id: s.noteId,
    expires_at: s.expiresAt,
    created_at: s.createdAt,
    owner_key: s.ownerKey ?? null,
    kdf: s.kdf ?? null,
    owner_password: s.ownerPassword ?? null,
    updated_at: s.updatedAt ?? null,
    files: shareFiles.filter((f) => f.shareId === s.id).length,
  })
  const noteRow = (n: NoteRow) => ({ id: n.id, ciphertext: 'Y3Q=', iv: 'aXY=', pinned: 0, archived: 0, trashed_at: n.trashedAt, position: 0, version: 1, created_at: 1, updated_at: 1 })
  const run = (sql: string, a: unknown[]) => {
    if (sql.includes('FROM settings')) return { results: [] }
    // Earlier versions (worker/revisions.ts) aren't what these tests are about: none are kept.
    if (sql.includes('note_revisions') || sql.includes('storage_usage')) return { changes: 0, results: [], first: null }
    if (sql.startsWith('SELECT s.ciphertext')) {
      const [id] = a as [string]
      const s = shares.find((x) => x.id === id)
      const n = s && notes.find((x) => x.user === s.user && x.id === s.noteId && x.trashedAt === null)
      return { first: s && n ? { ciphertext: s.ciphertext, iv: s.iv, expires_at: s.expiresAt, kdf: s.kdf ?? null } : null }
    }
    // Update link: the link, if it still works and its note isn't in the trash.
    if (sql.startsWith('SELECT s.note_id FROM shares s')) {
      const [user, id, now] = a as [string, string, number]
      const s = shares.find((x) => x.user === user && x.id === id && (x.expiresAt === null || x.expiresAt > now))
      const n = s && notes.find((x) => x.user === s.user && x.id === s.noteId && x.trashedAt === null)
      return { first: s && n ? { note_id: s.noteId } : null }
    }
    if (sql.startsWith('UPDATE shares SET ciphertext')) {
      const [ciphertext, iv, at, user, id] = a as [string, string, number, string, string]
      const s = shares.find((x) => x.user === user && x.id === id)
      if (!s) return { changes: 0 }
      Object.assign(s, { ciphertext, iv, updatedAt: at })
      return { changes: 1 }
    }
    // A picture of a link: only one it lists, while it works and its note isn't in the trash.
    if (sql.startsWith('SELECT s.user_id FROM shares s')) {
      const [id, fileId, now] = a as [string, string, number]
      const s = shares.find((x) => x.id === id && (x.expiresAt === null || x.expiresAt > now))
      const n = s && notes.find((x) => x.user === s.user && x.id === s.noteId && x.trashedAt === null)
      const listed = s && shareFiles.some((f) => f.shareId === id && f.fileId === fileId)
      return { first: s && n && listed ? { user_id: s.user } : null }
    }
    if (sql.startsWith('DELETE FROM share_files WHERE share_id = ?')) {
      const before = shareFiles.length
      for (let i = shareFiles.length - 1; i >= 0; i--) if (shareFiles[i].shareId === a[0]) shareFiles.splice(i, 1)
      return { changes: before - shareFiles.length }
    }
    if (sql.startsWith('DELETE FROM share_files WHERE share_id NOT IN')) {
      const before = shareFiles.length
      for (let i = shareFiles.length - 1; i >= 0; i--) if (!shares.some((x) => x.id === shareFiles[i].shareId)) shareFiles.splice(i, 1)
      return { changes: before - shareFiles.length }
    }
    if (sql.startsWith('INSERT INTO share_files')) {
      shareFiles.push({ shareId: a[0] as string, fileId: a[1] as string })
      return { changes: 1 }
    }
    if (sql.startsWith('SELECT id, ciphertext') && sql.includes('FROM notes')) {
      const n = notes.find((x) => x.user === a[0] && x.id === a[1])
      return { first: n ? noteRow(n) : null }
    }
    if (sql.startsWith('SELECT COUNT(*) AS n FROM shares'))
      return { first: { n: shares.filter((s) => s.user === a[0] && (s.expiresAt === null || s.expiresAt > (a[1] as number))).length } }
    if (sql.startsWith('SELECT id, note_id') && sql.endsWith('WHERE id = ?')) {
      const s = shares.find((x) => x.id === a[0])
      return { first: s ? columns(s) : null }
    }
    if (sql.startsWith('SELECT id, note_id')) {
      const results = shares.filter((s) => s.user === a[0] && (s.expiresAt === null || s.expiresAt > (a[1] as number))).map(columns)
      return { results }
    }
    if (sql.startsWith('INSERT INTO shares')) {
      const [id, user, noteId, ciphertext, iv, expiresAt, createdAt, ownerKey, kdf, ownerPassword] = a as [string, string, string, string, string, number | null, number, string | null, string | null, string | null]
      if (shares.some((s) => s.id === id)) return { changes: 0 }
      shares.push({ id, user, noteId, ciphertext, iv, expiresAt, createdAt, ownerKey, kdf, ownerPassword })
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
    shareFiles,
    prepare: (sql: string) => stmt(sql.trim().replace(/\s+/g, ' ')),
    batch: (statements: ReturnType<typeof stmt>[]) => Promise.all(statements.map((x) => x.run())),
  }
}

type Db = ReturnType<typeof fakeDb>
const devEnv = (db: Db, bucket?: ReturnType<typeof fakeBucket>) => ({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: ME, DB: db, ...(bucket && { ATTACHMENTS: bucket }) }) as never

/** A tiny R2 stand-in holding stored files (`<user>/<id>`) with their wrapped key and encrypted header. */
function fakeBucket() {
  const objects = new Map<string, { body: Uint8Array; header: string; key: string }>()
  const meta = (o: { body: Uint8Array; header: string; key: string }) => ({ size: o.body.length, customMetadata: { header: o.header, key: o.key } })
  return {
    objects,
    put: (user: string, id: string, body: Uint8Array, header = 'aGVhZGVy') => void objects.set(`${user}/${id}`, { body, header, key: 'a2V5' }),
    head: async (k: string) => (objects.has(k) ? meta(objects.get(k)!) : null),
    get: async (k: string) => (objects.has(k) ? { ...meta(objects.get(k)!), body: new Blob([objects.get(k)!.body]).stream() } : null),
  }
}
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
    expect(await openShare(body.id, key!, body.ciphertext, body.iv)).toMatchObject({ title: 'Groceries', body: 'eggs\nmilk' })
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
    expect(await openShare(body.id, key!, body.ciphertext, body.iv)).toMatchObject({ title: 'Log', body: big.body })
  })

  it('still opens a link made in the old, longer format', async () => {
    const { body, key } = await sealOldShare()
    expect(body.id).toHaveLength(22)
    expect(key).toHaveLength(43)
    expect(await openShare(body.id, key!, body.ciphertext, body.iv)).toMatchObject({ title: 'Groceries', body: 'eggs\nmilk' })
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
    expect(JSON.stringify(db.shares)).not.toContain(sealed.key!)

    const pub = await call(accessEnv(db), 'GET', `/api/share/${sealed.body.id}`, undefined, 'notes.example.com')
    expect(pub.status).toBe(200)
    const shared = (await pub.json()) as SharedNote
    expect(Object.keys(shared).sort()).toEqual(['ciphertext', 'expiresAt', 'iv'])
    expect(await openShare(sealed.body.id, sealed.key!, shared.ciphertext, shared.iv)).toMatchObject({ title: 'Groceries', body: 'eggs\nmilk' })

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
    expect(await openShare(old.body.id, old.key, shared.ciphertext, shared.iv)).toMatchObject({ title: 'Groceries', body: 'eggs\nmilk' })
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
    const [idRe, keyRe] = [...html.matchAll(/if \(!\/(\^.+?\$)\/\.test\((id|frag)\)\)/g)].map((m) => new RegExp(m[1]))
    const fresh = await sealShare(note, 7)
    const old = await sealOldShare()
    for (const s of [fresh, old]) {
      expect(idRe.test(s.body.id)).toBe(true)
      expect(keyRe.test(s.key!)).toBe(true)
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

describe('share link additions (docs/PLAN.md section 19)', () => {
  const ITER = 100_000 // the server's lowest: keeps the tests quick
  const dekOf = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const FILE = '0b0e5a3e-1c1d-4f6e-9a7b-2c3d4e5f6a7b'
  const OTHER = '1b0e5a3e-1c1d-4f6e-9a7b-2c3d4e5f6a7b'
  const fileKey = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  const pub = (db: Db, path: string, bucket?: ReturnType<typeof fakeBucket>) => call(devEnv(db, bucket), 'GET', path)

  describe('c. a password on note links', () => {
    it('carries no key; the right password opens it, any other yields nothing', async () => {
      const db = fakeDb()
      const dek = await dekOf()
      const sealed = await sealShare(note, 7, dek, { password: 'correct horse battery', iterations: ITER })
      expect(sealed.key).toBeUndefined()
      expect(sealed.body.ownerKey).toBeUndefined()
      expect(shareUrl(sealed.body.id, sealed.key, 'https://share.example.com')).toBe(`https://share.example.com/s/${sealed.body.id}`)
      expect((await call(devEnv(db), 'POST', '/api/shares', sealed.body)).status).toBe(201)
      expect(JSON.stringify(db.shares)).not.toContain('correct horse')

      const res = await pub(db, `/api/share/${sealed.body.id}`)
      const shared = (await res.json()) as SharedNote
      expect(shared.kdf).toEqual(sealed.body.kdf)
      await expect(openShareWith(sealed.body.id, { password: 'wrong', kdf: shared.kdf! }, shared.ciphertext, shared.iv)).rejects.toThrow()
      await expect(openShareWith(sealed.body.id, { password: '', kdf: shared.kdf! }, shared.ciphertext, shared.iv)).rejects.toThrow()
      expect(await openShareWith(sealed.body.id, { password: 'correct horse battery', kdf: shared.kdf! }, shared.ciphertext, shared.iv)).toMatchObject({
        title: 'Groceries',
        body: 'eggs\nmilk',
      })
    })

    it('refuses weak settings, and a password link that also sends a key', async () => {
      const db = fakeDb()
      const sealed = await sealShare(note, 7, undefined, { password: 'pw', iterations: ITER })
      for (const kdf of [{ ...sealed.body.kdf!, iterations: 1000 }, { ...sealed.body.kdf!, name: 'MD5' }, { ...sealed.body.kdf!, salt: '***' }])
        expect((await call(devEnv(db), 'POST', '/api/shares', { ...sealed.body, kdf })).status).toBe(400)
      expect((await call(devEnv(db), 'POST', '/api/shares', { ...sealed.body, ownerKey: 'a2V5' })).status).toBe(400)
    })

    it('the page asks for the password and makes the key the same way', async () => {
      const html = await (await call(accessEnv(fakeDb()), 'GET', `/s/${'A'.repeat(11)}`, undefined, 'notes.example.com')).text()
      expect(html).toContain('<input id="pwi" type="password"')
      expect(html).toContain("name: 'PBKDF2', hash: 'SHA-256'")
      expect(html).toContain(".normalize('NFKC')")
      // A settings change can't make the page hang: rounds outside the server's range are refused.
      expect(html).toContain('kdf.iterations > 10000000')
    })
  })

  describe('b. copy link and password', () => {
    it('the owner keeps the password sealed under the data key, and reads it back', async () => {
      const db = fakeDb()
      const dek = await dekOf()
      const sealed = await sealShare(note, 7, dek, { password: 'tiramisu for six', iterations: ITER })
      await call(devEnv(db), 'POST', '/api/shares', sealed.body)
      const [info] = (await (await call(devEnv(db), 'GET', '/api/shares')).json()) as ShareInfo[]
      expect(info.ownerPassword).toBeTruthy()
      expect(info.kdf).toEqual(sealed.body.kdf)
      expect(await ownerSecret(dek, info)).toEqual({ password: 'tiramisu for six', kdf: sealed.body.kdf })
      // Another key opens nothing.
      await expect(ownerSecret(await dekOf(), info)).rejects.toThrow()
    })
  })

  describe('f. shared on, and Update link', () => {
    it('the snapshot says when it was taken', async () => {
      const sealed = await sealShare(note, 7, undefined, { now: 1_700_000_000_000 })
      expect(await openShare(sealed.body.id, sealed.key!, sealed.body.ciphertext, sealed.body.iv)).toEqual({ title: 'Groceries', body: 'eggs\nmilk', sharedAt: 1_700_000_000_000 })
    })

    it('an updated link opens at the old address with the old key, showing the note as it is now', async () => {
      const db = fakeDb()
      const dek = await dekOf()
      const sealed = await sealShare(note, 7, dek, { now: 1 })
      await call(devEnv(db), 'POST', '/api/shares', sealed.body)
      const [info] = (await (await call(devEnv(db), 'GET', '/api/shares')).json()) as ShareInfo[]
      vi.spyOn(api, 'replaceShare').mockImplementation(async (id, body) => (await call(devEnv(db), 'PUT', `/api/shares/${id}`, body)).json() as never)
      const updated = await updateShareLink(dek, info, { title: 'Groceries', body: 'eggs\nmilk\nbread' }, { now: 2 })
      expect(updated).toMatchObject({ id: info.id, updatedAt: expect.any(Number) })
      const shared = (await (await pub(db, `/api/share/${info.id}`)).json()) as SharedNote
      expect(await openShare(info.id, sealed.key!, shared.ciphertext, shared.iv)).toEqual({ title: 'Groceries', body: 'eggs\nmilk\nbread', sharedAt: 2 })
    })

    it('updates a password link with the kept password, and refuses links that can’t be', async () => {
      const db = fakeDb()
      const dek = await dekOf()
      const sealed = await sealShare(note, 7, dek, { password: 'pw for update', iterations: ITER })
      await call(devEnv(db), 'POST', '/api/shares', sealed.body)
      const [info] = (await (await call(devEnv(db), 'GET', '/api/shares')).json()) as ShareInfo[]
      vi.spyOn(api, 'replaceShare').mockImplementation(async (id, body) => (await call(devEnv(db), 'PUT', `/api/shares/${id}`, body)).json() as never)
      await updateShareLink(dek, info, { title: 'New', body: 'text' })
      const shared = (await (await pub(db, `/api/share/${info.id}`)).json()) as SharedNote
      expect(await openShareWith(info.id, { password: 'pw for update', kdf: shared.kdf! }, shared.ciphertext, shared.iv)).toMatchObject({ title: 'New', body: 'text' })
      // An older link with no owner copy can't be updated.
      expect(await updateShareLink(dek, { id: info.id }, note)).toBeNull()
    })

    it('the server replaces a snapshot only for a link that works, of a note not in the trash', async () => {
      const db = fakeDb()
      const sealed = await sealShare(note, 1)
      await call(devEnv(db), 'POST', '/api/shares', sealed.body)
      const body = { ciphertext: sealed.body.ciphertext, iv: sealed.body.iv }
      expect((await call(devEnv(db), 'PUT', `/api/shares/${sealed.body.id}`, body)).status).toBe(200)
      expect((await call(devEnv(db), 'PUT', `/api/shares/${sealed.body.id}`, { ...body, iv: '!!' })).status).toBe(400)
      expect((await call(devEnv(db), 'PUT', `/api/shares/${'B'.repeat(11)}`, body)).status).toBe(404)
      db.notes[0].trashedAt = Date.now()
      expect((await call(devEnv(db), 'PUT', `/api/shares/${sealed.body.id}`, body)).status).toBe(404)
      db.notes[0].trashedAt = null
      vi.useFakeTimers({ now: Date.now() + 2 * 24 * 3600_000, toFake: ['Date'] })
      expect((await call(devEnv(db), 'PUT', `/api/shares/${sealed.body.id}`, body)).status).toBe(404)
    })
  })

  describe('g. pictures in shared notes', () => {
    const withPicture = { id: NOTE_ID, title: 'Trip', body: `![view](/api/files/${FILE}#w=4&h=3)` }

    it('lists the pictures, keeps their keys inside the snapshot, and the server learns only their ids', async () => {
      const db = fakeDb()
      const bucket = fakeBucket()
      bucket.put(ME, FILE, new Uint8Array([1, 2, 3]))
      const sealed = await sealShare(withPicture, 7, undefined, { files: { [FILE]: fileKey } })
      expect(sealed.body.files).toEqual([FILE])
      expect(JSON.stringify(sealed.body)).not.toContain(fileKey)
      expect((await call(devEnv(db, bucket), 'POST', '/api/shares', sealed.body)).status).toBe(201)
      expect(db.shareFiles).toEqual([{ shareId: sealed.body.id, fileId: FILE }])
      expect((await openShare(sealed.body.id, sealed.key!, sealed.body.ciphertext, sealed.body.iv)).files).toEqual({ [FILE]: fileKey })
    })

    it('serves a picture only for a live link that lists it', async () => {
      const db = fakeDb()
      const bucket = fakeBucket()
      bucket.put(ME, FILE, new Uint8Array([1, 2, 3]))
      bucket.put(ME, OTHER, new Uint8Array([4, 5, 6]))
      const sealed = await sealShare(withPicture, 1, undefined, { files: { [FILE]: fileKey } })
      await call(devEnv(db, bucket), 'POST', '/api/shares', sealed.body)
      const get = (f: string, id = sealed.body.id) => pub(db, `/api/share/${id}/files/${f}`, bucket)

      const ok = await get(FILE)
      expect(ok.status).toBe(200)
      expect(ok.headers.get('X-File-Header')).toBe('aGVhZGVy')
      expect(ok.headers.get('Cache-Control')).toBe('no-store')
      expect([...new Uint8Array(await ok.arrayBuffer())]).toEqual([1, 2, 3])
      // Not listed, though stored and the same owner's.
      expect((await get(OTHER)).status).toBe(404)
      // Not a file id at all, or another link.
      expect((await get('not-a-file')).status).toBe(404)
      expect((await get(FILE, 'C'.repeat(11))).status).toBe(404)
      // The note in the trash: at once.
      db.notes[0].trashedAt = Date.now()
      expect((await get(FILE)).status).toBe(404)
      db.notes[0].trashedAt = null
      // Past its date.
      vi.useFakeTimers({ now: Date.now() + 2 * 24 * 3600_000, toFake: ['Date'] })
      expect((await get(FILE)).status).toBe(404)
      vi.useRealTimers()
      // Revoked.
      expect((await get(FILE)).status).toBe(200)
      await call(devEnv(db, bucket), 'DELETE', `/api/shares/${sealed.body.id}`)
      expect((await get(FILE)).status).toBe(404)
      expect(db.shareFiles).toEqual([])
    })

    it('is reached on the share host, and only there for that path', async () => {
      const db = fakeDb()
      const bucket = fakeBucket()
      bucket.put(ME, FILE, new Uint8Array([7]))
      const sealed = await sealShare(withPicture, 7, undefined, { files: { [FILE]: fileKey } })
      await call(devEnv(db, bucket), 'POST', '/api/shares', sealed.body)
      const env = { ...(devEnv(db, bucket) as object), SHARE_HOST: 'share.example.com' } as never
      expect((await call(env, 'GET', `/api/share/${sealed.body.id}/files/${FILE}`, undefined, 'share.example.com')).status).toBe(200)
      expect((await call(env, 'GET', `/api/share/${sealed.body.id}/files/${FILE}/x`, undefined, 'share.example.com')).status).toBe(404)
    })

    it('refuses pictures that aren’t stored files of this person, too many, or repeated', async () => {
      const db = fakeDb()
      const bucket = fakeBucket()
      bucket.put('someone@else.com', FILE, new Uint8Array([1]))
      const post = (files: unknown) => sealShare(withPicture, 7).then((s) => call(devEnv(db, bucket), 'POST', '/api/shares', { ...s.body, files }))
      expect((await post([FILE])).status).toBe(400)
      bucket.put(ME, FILE, new Uint8Array([1]))
      expect((await post([FILE, FILE])).status).toBe(400)
      expect((await post(['../etc'])).status).toBe(400)
      expect((await post(Array.from({ length: 31 }, (_, i) => `${String(i).padStart(8, '0')}-1c1d-4f6e-9a7b-2c3d4e5f6a7b`))).status).toBe(400)
      expect((await post([FILE])).status).toBe(201)
      // No storage set up: no pictures.
      expect((await sealShare(withPicture, 7).then((s) => call(devEnv(db), 'POST', '/api/shares', { ...s.body, files: [FILE] }))).status).toBe(400)
    })

    it('the page allows pictures from blob: addresses only, and decrypts them itself', async () => {
      const res = await call(accessEnv(fakeDb()), 'GET', `/s/${'A'.repeat(11)}`, undefined, 'notes.example.com')
      const csp = res.headers.get('Content-Security-Policy') ?? ''
      expect(csp).toContain('img-src blob:')
      expect(csp).not.toMatch(/img-src[^;]*(https?:|data:|\*)/)
      const html = await res.text()
      expect(html).toContain("'/api/share/' + id + '/files/' + fid")
      expect(html).toContain("'file:' + fid + ':header'")
    })
  })
})
