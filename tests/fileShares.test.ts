import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { browserFamily, purgeFileShares, TICKET_MS } from '../worker/fileShares'
import { createFileKey, decryptFile, decryptFileHeader, encryptFile, encryptFileHeader, wrapFileKey } from '../src/lib/crypto'
import { fileShareUrl, openFileShareKey, openOwnerKey, openOwnerPassword, sealFileShare } from '../src/lib/fileShare'
import type { FileShareInfo, PublicFileShare, ShareEvent } from '../shared/types'
import { downloadCount, endOfDay } from '../src/components/FileShareDialog'
import { sqliteD1 } from './helpers/d1'
import { memoryR2 } from './helpers/r2'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))
afterEach(() => vi.useRealTimers())

const ME = 'me@example.com'
const FILE = '6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a'
const CHUNK = 16

/** A deployment with one stored v2 file, and a way to call it as the owner or as anyone. */
async function setup(opts: { shareHost?: string } = {}) {
  const db = sqliteD1()
  const bucket = memoryR2()
  const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const { key, raw } = await createFileKey()
  const plain = new TextEncoder().encode('the quarterly report, all 47 bytes of it.....')
  const wrapped = await wrapFileKey(dek, FILE, raw)
  const header = await encryptFileHeader(key, FILE, { name: 'report.pdf', type: 'application/pdf', size: plain.length, chunk: CHUNK })
  await bucket.put(`${ME}/${FILE}`, await encryptFile(key, FILE, plain, CHUNK), { customMetadata: { key: wrapped, header } })
  const assets: string[] = []
  const env = {
    ACCESS_TEAM_DOMAIN: '',
    ACCESS_AUD: '',
    DEV_USER_EMAIL: ME,
    DB: db,
    ATTACHMENTS: bucket,
    SHARE_HOST: opts.shareHost,
    ASSETS: { fetch: async (r: Request) => (assets.push(new URL(r.url).pathname), new Response('<!doctype html>app')) },
  } as never
  const call = (method: string, url: string, init: { json?: unknown; headers?: Record<string, string> } = {}) =>
    worker.fetch(
      new Request(url.startsWith('http') ? url : `http://localhost${url}`, {
        method,
        headers: { ...(init.json !== undefined && { 'Content-Type': 'application/json' }), ...init.headers },
        body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
      }) as never,
      env,
      {} as never,
    )
  const share = async (o: Parameters<typeof sealFileShare>[3]) => {
    const sealed = await sealFileShare(dek, FILE, wrapped, o)
    const res = await call('POST', '/api/file-shares', { json: sealed.body })
    return { sealed, res, info: (await res.clone().json()) as FileShareInfo }
  }
  return { db, bucket, dek, plain, call, share, assets }
}

const json = async <T,>(res: Response) => (await res.json()) as T

describe('file links', () => {
  it('lets a recipient decrypt the file with the key in the link, counting views and downloads', async () => {
    const s = await setup()
    const { sealed, res, info } = await s.share({ expiresAt: null, maxDownloads: null, message: 'Here you go' })
    expect(res.status).toBe(201)
    expect(info).toMatchObject({ fileId: FILE, downloads: 0, views: 0, password: false, maxDownloads: null })
    const id = sealed.body.id
    expect(fileShareUrl('https://share.example', id, sealed.key)).toBe(`https://share.example/f/${id}#${sealed.key}`)
    // The owner can rebuild the link later from their own copy of its key.
    expect(await openOwnerKey(s.dek, id, info.ownerKey!)).toBe(sealed.key)

    const pub = await json<PublicFileShare>(await s.call('GET', `/f/${id}/info`))
    expect(pub).toMatchObject({ fileId: FILE, downloadsLeft: null, expiresAt: null })
    const { fileKey, message } = await openFileShareKey(id, pub, { key: sealed.key })
    expect(message).toBe('Here you go')
    const key = await crypto.subtle.importKey('raw', fileKey, 'AES-GCM', false, ['decrypt'])
    const header = await decryptFileHeader(key, FILE, pub.header)
    expect(header).toMatchObject({ name: 'report.pdf', type: 'application/pdf' })

    const start = await s.call('POST', `/f/${id}/start`)
    expect(start.status).toBe(200)
    const { ticket } = await json<{ ticket: string; downloadsLeft: null }>(start)
    const data = await s.call('GET', `/f/${id}/data?t=${ticket}`)
    expect(data.status).toBe(200)
    expect(await decryptFile(key, FILE, header, new Uint8Array(await data.arrayBuffer()))).toEqual(s.plain)
    // Resuming with a range uses the same ticket and isn't counted again.
    const part = await s.call('GET', `/f/${id}/data?t=${ticket}`, { headers: { Range: 'bytes=5-9' } })
    expect(part.status).toBe(206)

    const [listed] = await json<FileShareInfo[]>(await s.call('GET', '/api/file-shares'))
    expect(listed).toMatchObject({ views: 1, downloads: 1 })
    expect(listed.lastDownloadAt).toBeGreaterThan(0)
    const events = await json<ShareEvent[]>(await s.call('GET', `/api/share-events/${id}`))
    expect(events.map((e) => e.kind).sort()).toEqual(['download', 'view'])
    expect(JSON.stringify(events)).not.toMatch(/\d+\.\d+\.\d+\.\d+/)
  })

  it('never gives out more downloads than the limit, even to two at once', async () => {
    const s = await setup()
    const { sealed } = await s.share({ expiresAt: null, maxDownloads: 1 })
    const id = sealed.body.id
    expect((await json<PublicFileShare>(await s.call('GET', `/f/${id}/info`))).downloadsLeft).toBe(1)
    const both = await Promise.all([s.call('POST', `/f/${id}/start`), s.call('POST', `/f/${id}/start`)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 410])
    const after = await s.call('GET', `/f/${id}/info`)
    expect(after.status).toBe(410)
    expect(await json<{ error: string }>(after)).toEqual({ error: 'used_up' })
    // Raising the limit opens it again.
    expect((await s.call('PATCH', `/api/file-shares/${id}`, { json: { maxDownloads: 3 } })).status).toBe(200)
    expect((await s.call('POST', `/f/${id}/start`)).status).toBe(200)
  })

  it('takes any date up to a year ahead and any download count up to 10,000, and nothing outside them', async () => {
    const s = await setup()
    const status = async (o: { expiresAt: number | null; maxDownloads: number | null }) => (await s.share(o)).res.status
    expect(await status({ expiresAt: Date.now() + 200 * 86400_000, maxDownloads: 37 })).toBe(201)
    expect(await status({ expiresAt: null, maxDownloads: 10_000 })).toBe(201)
    expect(await status({ expiresAt: Date.now() + 367 * 86400_000, maxDownloads: null })).toBe(400)
    expect(await status({ expiresAt: null, maxDownloads: 10_001 })).toBe(400)
    expect(await status({ expiresAt: null, maxDownloads: 0 })).toBe(400)
    expect(await status({ expiresAt: null, maxDownloads: 2.5 })).toBe(400)
  })

  it('reads a picked day and a typed count the way the dialog does', () => {
    const now = new Date(2026, 10, 24, 10, 0).getTime()
    expect(endOfDay('2026-11-24', now)).toBe(new Date(2026, 10, 24, 23, 59, 59, 999).getTime())
    expect(endOfDay('2026-12-31', now)).toBe(new Date(2026, 11, 31, 23, 59, 59, 999).getTime())
    expect(endOfDay('2026-11-23', now)).toBeNull()
    expect(endOfDay('2028-01-01', now)).toBeNull()
    expect(endOfDay('', now)).toBeNull()
    expect(downloadCount('25')).toBe(25)
    for (const bad of ['0', '-1', '2.5', '10001', 'abc', '']) expect(downloadCount(bad), bad).toBeNull()
  })

  it('stops at its expiry, can be extended, and is purged once expired', async () => {
    const s = await setup()
    const { sealed } = await s.share({ expiresAt: Date.now() + 60_000, maxDownloads: null })
    const id = sealed.body.id
    expect((await s.call('GET', `/f/${id}/info`)).status).toBe(200)
    vi.useFakeTimers({ now: Date.now() + 120_000, toFake: ['Date'] })
    expect((await s.call('GET', `/f/${id}/info`)).status).toBe(410)
    expect((await s.call('POST', `/f/${id}/start`)).status).toBe(410)
    expect((await s.call('PATCH', `/api/file-shares/${id}`, { json: { expiresAt: Date.now() - 1 } })).status).toBe(400)
    expect((await s.call('PATCH', `/api/file-shares/${id}`, { json: { expiresAt: Date.now() + 7 * 86400_000 } })).status).toBe(200)
    expect((await s.call('GET', `/f/${id}/info`)).status).toBe(200)
    vi.useFakeTimers({ now: Date.now() + 8 * 86400_000, toFake: ['Date'] })
    await purgeFileShares(s.db as never)
    expect(await s.db.prepare('SELECT COUNT(*) AS n FROM file_shares').first()).toEqual({ n: 0 })
    expect(await s.db.prepare('SELECT COUNT(*) AS n FROM share_events').first()).toEqual({ n: 0 })
  })

  it('serves bytes only with a ticket for that link, and not after it is revoked or old', async () => {
    const s = await setup()
    const a = (await s.share({ expiresAt: null, maxDownloads: null })).sealed.body.id
    const b = (await s.share({ expiresAt: null, maxDownloads: null })).sealed.body.id
    const { ticket } = await json<{ ticket: string }>(await s.call('POST', `/f/${a}/start`))
    expect((await s.call('GET', `/f/${a}/data`)).status).toBe(403)
    expect((await s.call('GET', `/f/${a}/data?t=${'x'.repeat(32)}`)).status).toBe(403)
    expect((await s.call('GET', `/f/${b}/data?t=${ticket}`)).status).toBe(403)
    expect((await s.call('GET', `/f/${a}/data?t=${ticket}`, { headers: { Range: 'bytes=9999-' } })).status).toBe(416)
    vi.useFakeTimers({ now: Date.now() + TICKET_MS + 1000, toFake: ['Date'] })
    expect((await s.call('GET', `/f/${a}/data?t=${ticket}`)).status).toBe(403)
    vi.useRealTimers()
    const fresh = (await json<{ ticket: string }>(await s.call('POST', `/f/${a}/start`))).ticket
    expect((await s.call('DELETE', `/api/file-shares/${a}`)).status).toBe(204)
    expect((await s.call('GET', `/f/${a}/data?t=${fresh}`)).status).toBe(403)
    expect((await s.call('GET', `/f/${a}/info`)).status).toBe(404)
  })

  it('opens a password link with the password only, before anything is counted', async () => {
    const s = await setup()
    const { sealed, info } = await s.share({ expiresAt: null, maxDownloads: 1, password: 'correct horse', iterations: 100_000 })
    expect(sealed.key).toBeUndefined()
    expect(info.password).toBe(true)
    expect(info.ownerKey).toBeUndefined()
    const pub = await json<PublicFileShare>(await s.call('GET', `/f/${sealed.body.id}/info`))
    expect(pub.kdf).toMatchObject({ name: 'PBKDF2-SHA256', iterations: 100_000 })
    await expect(openFileShareKey(sealed.body.id, pub, { password: 'wrong horse' })).rejects.toThrow()
    expect((await openFileShareKey(sealed.body.id, pub, { password: 'correct horse' })).fileKey).toHaveLength(32)
  })

  it('keeps the password for its owner, sealed, so link and password can be copied later (19b)', async () => {
    const s = await setup()
    const { sealed, info } = await s.share({ expiresAt: null, maxDownloads: null, password: 'correct horse', iterations: 100_000 })
    expect(info.ownerPassword).toBeTruthy()
    expect(JSON.stringify(await s.db.prepare('SELECT * FROM file_shares').all())).not.toContain('correct horse')
    expect(await openOwnerPassword(s.dek, sealed.body.id, info.ownerPassword!)).toBe('correct horse')
    // Sealed for this link only, and refused without a password to keep.
    await expect(openOwnerPassword(s.dek, 'AAAAAAAAAAA', info.ownerPassword!)).rejects.toThrow()
    const plain = await sealFileShare(s.dek, FILE, (await s.bucket.head(`${ME}/${FILE}`))!.customMetadata.key, { expiresAt: null, maxDownloads: null })
    expect((await s.call('POST', '/api/file-shares', { json: { ...plain.body, ownerPassword: info.ownerPassword } })).status).toBe(400)
  })

  it('refuses links to files that are not this user’s chunked files, and bad settings', async () => {
    const s = await setup()
    const sealed = await sealFileShare(s.dek, FILE, (await s.bucket.head(`${ME}/${FILE}`))!.customMetadata.key, { expiresAt: null, maxDownloads: null })
    const other = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
    await s.bucket.put(`${ME}/${other}`, new Uint8Array(40)) // an older one-piece attachment: no file key to share
    expect((await s.call('POST', '/api/file-shares', { json: { ...sealed.body, fileId: other } })).status).toBe(404)
    expect((await s.call('POST', '/api/file-shares', { json: { ...sealed.body, maxDownloads: 0 } })).status).toBe(400)
    expect((await s.call('POST', '/api/file-shares', { json: { ...sealed.body, expiresAt: Date.now() - 5 } })).status).toBe(400)
    expect((await s.call('POST', '/api/file-shares', { json: { ...sealed.body, kdf: { name: 'PBKDF2-SHA256', salt: 'AAAA', iterations: 10 } } })).status).toBe(400)
    expect((await s.call('POST', '/api/file-shares', { json: sealed.body })).status).toBe(201)
    expect((await s.call('POST', '/api/file-shares', { json: sealed.body })).status).toBe(409)
  })

  it('takes a file’s links with it when the file is deleted', async () => {
    const s = await setup()
    const id = (await s.share({ expiresAt: null, maxDownloads: null })).sealed.body.id
    expect((await s.call('DELETE', `/api/blobs/${FILE}`)).status).toBe(204)
    expect((await s.call('GET', `/f/${id}/info`)).status).toBe(404)
    expect(await json<unknown[]>(await s.call('GET', '/api/file-shares'))).toEqual([])
  })

  it('counts views of note links and lets their owner extend them', async () => {
    const s = await setup()
    const NOTE = '11111111-2222-4333-8444-555555555555'
    await s.db
      .prepare(`INSERT INTO notes (user_id, id, ciphertext, iv, pinned, archived, trashed_at, position, version, created_at, updated_at) VALUES (?, ?, 'AA==', 'AAAAAAAAAAAAAAAA', 0, 0, NULL, 0, 1, 1, 1)`)
      .bind(ME, NOTE)
      .run()
    const id = 'abcdefghijk'
    expect((await s.call('POST', '/api/shares', { json: { id, noteId: NOTE, ciphertext: 'AA==', iv: 'AAAAAAAAAAAAAAAA', days: 1, ownerKey: 'AAAA' } })).status).toBe(201)
    await s.call('GET', `/api/share/${id}`, { headers: { 'User-Agent': 'Mozilla/5.0 Firefox/130.0' } })
    const [link] = await json<{ views: number; ownerKey?: string; expiresAt: number }[]>(await s.call('GET', '/api/shares'))
    expect(link).toMatchObject({ views: 1, ownerKey: 'AAAA' })
    expect((await json<ShareEvent[]>(await s.call('GET', `/api/share-events/${id}`)))[0]).toMatchObject({ kind: 'view', browser: 'Firefox' })
    const later = Date.now() + 20 * 86400_000
    expect(await json(await s.call('PATCH', `/api/shares/${id}`, { json: { expiresAt: later } }))).toMatchObject({ expiresAt: later })
    expect((await s.call('PATCH', `/api/shares/${id}`, { json: { expiresAt: 'soon' } })).status).toBe(400)
  })
})

describe('the share host', () => {
  it('serves shared links and nothing else; the main host serves the app but not file links', async () => {
    const s = await setup({ shareHost: 'share.example.com' })
    const id = (await s.share({ expiresAt: null, maxDownloads: null })).sealed.body.id
    const page = await s.call('GET', `http://share.example.com/f/${id}`)
    expect(page.status).toBe(200)
    expect(page.headers.get('Content-Security-Policy')).toContain("media-src blob:")
    expect(page.headers.get('Content-Security-Policy')).toContain("default-src 'none'")
    expect(page.headers.get('Content-Security-Policy')).toContain("worker-src 'self'")
    expect((await s.call('GET', `http://share.example.com/f/${id}/info`)).status).toBe(200)
    // Its download worker, and nothing at the path that worker answers.
    const sw = await s.call('GET', 'http://share.example.com/f/sw.js')
    expect(sw.status).toBe(200)
    expect(sw.headers.get('Content-Type')).toContain('javascript')
    expect(await sw.text()).toContain('/f/__download/')
    expect((await s.call('GET', 'http://share.example.com/f/__download/6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a')).status).toBe(404)
    for (const path of ['/', '/index.html', '/sw.js', '/api/me', '/api/vault', '/api/v1/notes', `/api/blobs/${FILE}`]) {
      expect((await s.call('GET', `http://share.example.com${path}`)).status, path).toBe(404)
    }
    expect(s.assets).toEqual([])
    // The main host: the app comes from the assets; file links live only on the share host.
    expect(await (await s.call('GET', '/')).text()).toContain('app')
    expect(s.assets).toEqual(['/'])
    expect((await s.call('GET', `/f/${id}/info`)).status).toBe(404)
    expect(await json(await s.call('GET', '/api/me'))).toMatchObject({ shareOrigin: 'https://share.example.com' })
  })

  it('names browser families without keeping the rest of the user agent', () => {
    expect(browserFamily('Mozilla/5.0 (Macintosh) AppleWebKit/605 Version/17 Safari/605.1')).toBe('Safari')
    expect(browserFamily('Mozilla/5.0 Chrome/130.0 Safari/537.36')).toBe('Chrome')
    expect(browserFamily('Mozilla/5.0 Chrome/130.0 Safari/537.36 Edg/130.0')).toBe('Edge')
    expect(browserFamily('Slackbot-LinkExpanding 1.0')).toBe('Bot')
    expect(browserFamily(undefined)).toBeNull()
  })
})
