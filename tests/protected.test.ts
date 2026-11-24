import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { generateToken, hashToken } from '../worker/tokens'
import { buildServerBackup } from '../worker/backups'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const ME = 'me@example.com'
const DAY = 24 * 60 * 60 * 1000
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as never
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const note = (over: Record<string, unknown> = {}) => ({ ciphertext: 'Y3Q=', iv: 'aXZpdml2aXZpdml2', pinned: false, archived: false, trashedAt: null, position: 5, ...over })

function setup() {
  const db = sqliteD1()
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: ME, UPDATE_CHECK_REPO: 'off', DB: db } as never
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await worker.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }) as never,
      env,
      ctx,
    )
    return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) }
  }
  return { db, env, call, sqlite: db.sqlite }
}

describe('protected notes on the Worker', () => {
  it('are kept apart from your notes', async () => {
    const { call } = setup()
    expect((await call('PUT', `/notes/${id(1)}`, { ...note(), baseVersion: 0 })).status).toBe(200)
    expect((await call('PUT', `/protected/${id(2)}`, { ...note({ ciphertext: 'c2VjcmV0' }), baseVersion: 0 })).status).toBe(200)

    const notes = (await call('GET', '/notes?since=0')).body as { id: string }[]
    const prot = (await call('GET', '/protected?since=0')).body as { id: string; ciphertext: string }[]
    expect(notes.map((n) => n.id)).toEqual([id(1)])
    expect(prot.map((n) => [n.id, n.ciphertext])).toEqual([[id(2), 'c2VjcmV0']])
    expect(((await call('GET', '/notes/index')).body as { id: string }[]).map((n) => n.id)).toEqual([id(1)])
    expect(((await call('GET', '/protected/index')).body as { id: string }[]).map((n) => n.id)).toEqual([id(2)])
    expect((await call('GET', `/notes/${id(2)}`)).status).toBe(404)
    expect((await call('GET', `/protected/${id(2)}`)).status).toBe(200)

    // Saves, conflicts and delete forever work as for notes.
    expect((await call('PUT', `/protected/${id(2)}`, { ...note(), baseVersion: 3 })).status).toBe(409)
    expect((await call('DELETE', `/protected/${id(2)}`)).status).toBe(404) // not in the trash
    expect((await call('PUT', `/protected/${id(2)}`, { ...note({ trashedAt: 1 }), baseVersion: 1 })).status).toBe(200)
    expect((await call('DELETE', `/protected/${id(2)}`)).status).toBe(204)
    expect((await call('GET', '/protected/index')).body).toEqual([])
  })

  it('are never served to an API token', async () => {
    const { call, sqlite } = setup()
    const token = generateToken()
    sqlite
      .prepare('INSERT INTO api_tokens (id, user_id, name, prefix, hash, scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id(9), ME, 'cli', token.slice(0, 8), await hashToken(token), 'write', Date.now())
    await call('PUT', `/protected/${id(2)}`, { ...note(), baseVersion: 0 })
    const auth = { Authorization: `Bearer ${token}` }
    expect((await call('GET', '/v1/notes?since=0', undefined, auth)).status).toBe(200)
    for (const [method, path, body] of [
      ['GET', '/v1/protected?since=0'],
      ['GET', '/v1/protected/index'],
      ['GET', `/v1/protected/${id(2)}`],
      ['PUT', `/v1/protected/${id(3)}`, { ...note(), baseVersion: 0 }],
      ['POST', '/v1/protected/batch', { notes: [{ ...note(), id: id(4) }] }],
      ['DELETE', `/v1/protected/${id(2)}`],
      ['POST', '/v1/protected/move', { id: id(2), to: 'notes', baseVersion: 1, ciphertext: 'Y3Q=', iv: 'aXZpdml2aXZpdml2' }],
    ] as const) {
      const r = await call(method, path, body, auth)
      expect(r.status, `${method} ${path} ${JSON.stringify(r.body)}`).toBe(403)
    }
  })

  it('move in and out in one step, keeping id, flags and creation time', async () => {
    const { call, sqlite } = setup()
    await call('PUT', `/notes/${id(1)}`, { ...note({ pinned: true, position: 42 }), baseVersion: 0 })
    await call('PUT', `/notes/${id(1)}`, { ...note({ pinned: true, position: 42 }), baseVersion: 1 })
    const created = (sqlite.prepare('SELECT created_at FROM notes WHERE id = ?').get(id(1)) as { created_at: number }).created_at
    // A public link to it ends when it goes into Protected.
    sqlite.prepare('INSERT INTO shares (id, user_id, note_id, ciphertext, iv, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('abcdefghijk', ME, id(1), 'Y3Q=', 'aXZpdml2aXZpdml2', 1)

    // An app that hasn't seen the latest version is told so, and nothing moves.
    const stale = await call('POST', '/protected/move', { id: id(1), to: 'protected', baseVersion: 1, ciphertext: 'bmV3', iv: 'aXZpdml2aXZpdml2' })
    expect(stale.status).toBe(409)
    expect((stale.body as { current: { version: number } }).current.version).toBe(2)
    expect((await call('GET', '/protected/index')).body).toEqual([])

    const moved = await call('POST', '/protected/move', { id: id(1), to: 'protected', baseVersion: 2, ciphertext: 'bmV3', iv: 'aXZpdml2aXZpdml2' })
    expect(moved.status).toBe(200)
    expect(moved.body).toMatchObject({ id: id(1), ciphertext: 'bmV3', pinned: true, position: 42, version: 1, createdAt: created })
    expect((await call('GET', '/notes/index')).body).toEqual([])
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM shares').get()).toEqual({ n: 0 })

    // And back.
    const back = await call('POST', '/protected/move', { id: id(1), to: 'notes', baseVersion: 1, ciphertext: 'b2xk', iv: 'aXZpdml2aXZpdml2' })
    expect(back.status).toBe(200)
    expect((await call('GET', '/protected/index')).body).toEqual([])
    expect((await call('GET', `/notes/${id(1)}`)).body).toMatchObject({ ciphertext: 'b2xk', version: 1, createdAt: created })

    // Nothing there to move.
    expect((await call('POST', '/protected/move', { id: id(7), to: 'protected', baseVersion: 1, ciphertext: 'bmV3', iv: 'aXZpdml2aXZpdml2' })).status).toBe(404)
    expect((await call('POST', '/protected/move', { id: id(1), to: 'elsewhere', baseVersion: 1, ciphertext: 'bmV3', iv: 'aXZpdml2aXZpdml2' })).status).toBe(400)
  })

  it('leaves both sides alone when the other side already has that id', async () => {
    const { call } = setup()
    await call('PUT', `/notes/${id(1)}`, { ...note(), baseVersion: 0 })
    await call('PUT', `/protected/${id(1)}`, { ...note({ ciphertext: 'b3RoZXI=' }), baseVersion: 0 })
    const res = await call('POST', '/protected/move', { id: id(1), to: 'protected', baseVersion: 1, ciphertext: 'bmV3', iv: 'aXZpdml2aXZpdml2' })
    expect(res).toMatchObject({ status: 409, body: { error: 'exists' } })
    expect((await call('GET', `/notes/${id(1)}`)).status).toBe(200)
    expect((await call('GET', `/protected/${id(1)}`)).body).toMatchObject({ ciphertext: 'b3RoZXI=' })
  })

  it('empty their trash after 30 days and go into the daily backup, still encrypted', async () => {
    const { call, env, db, sqlite } = setup()
    await call('PUT', `/protected/${id(1)}`, { ...note(), baseVersion: 0 })
    await call('PUT', `/protected/${id(2)}`, { ...note({ trashedAt: 1 }), baseVersion: 0 })
    sqlite.prepare('UPDATE protected_notes SET trashed_at = ? WHERE id = ?').run(Date.now() - 31 * DAY, id(2))
    await worker.scheduled({} as never, env, ctx)
    expect(((await call('GET', '/protected/index')).body as { id: string }[]).map((n) => n.id)).toEqual([id(1)])

    sqlite
      .prepare('INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1, 1)')
      .run(ME, JSON.stringify({ alg: 'argon2id' }), 'd3JhcA==', 'cmVj')
    const backup = await buildServerBackup(db as never, ME, new Date())
    expect(backup?.notes).toEqual([])
    expect(backup?.protected?.map((n) => n.id)).toEqual([id(1)])
  })
})
