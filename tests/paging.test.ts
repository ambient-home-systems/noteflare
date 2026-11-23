import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { sqliteD1 } from './helpers/d1'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const ME = 'me@example.com'
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as never
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function setup() {
  const db = sqliteD1()
  // Ten notes; several share an updated_at, as writes in one millisecond can.
  const times = [100, 100, 100, 200, 300, 300, 400, 500, 500, 500]
  times.forEach((t, i) =>
    db.sqlite
      .prepare(`INSERT INTO notes (id, user_id, ciphertext, iv, version, created_at, updated_at) VALUES (?, ?, 'Y3Q=', 'aXY=', 1, ?, ?)`)
      .run(id(10 - i), ME, t, t),
  )
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: ME, UPDATE_CHECK_REPO: 'off', DB: db } as never
  const get = async (query: string) => {
    const res = await worker.fetch(new Request(`http://localhost/api/notes?${query}`) as never, env, ctx)
    return { status: res.status, rows: res.status === 200 ? ((await res.json()) as { id: string; updatedAt: number }[]) : [] }
  }
  return { get }
}

describe('GET /notes in pages', () => {
  it('returns every note exactly once, in (updatedAt, id) order, across pages', async () => {
    const { get } = setup()
    const all = (await get('since=0')).rows.map((r) => r.id)
    expect(all).toHaveLength(10)

    const seen: string[] = []
    let since = 0
    let after = ''
    for (let i = 0; i < 10; i++) {
      const { rows } = await get(`since=${since}&limit=3${after ? `&after=${after}` : ''}`)
      seen.push(...rows.map((r) => r.id))
      if (rows.length < 3) break
      since = rows[rows.length - 1].updatedAt
      after = rows[rows.length - 1].id
    }
    expect(seen).toEqual(all)
  })

  it('without a limit, answers as before: everything after `since`', async () => {
    const { get } = setup()
    expect((await get('since=300')).rows.map((r) => r.updatedAt)).toEqual([400, 500, 500, 500])
  })

  it('refuses a bad page size or cursor', async () => {
    const { get } = setup()
    for (const q of ['since=0&limit=0', 'since=0&limit=5000', 'since=0&limit=2.5', 'since=0&limit=3&after=nope']) {
      expect((await get(q)).status, q).toBe(400)
    }
  })
})
