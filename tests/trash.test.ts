import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { sqliteD1 } from './helpers/d1'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const ME = 'me@example.com'
const DAY = 24 * 60 * 60 * 1000
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as never

function setup() {
  const db = sqliteD1()
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: ME, UPDATE_CHECK_REPO: 'off', DB: db } as never
  const put = async (id: string, trashedAt: number | null, baseVersion: number) => {
    const res = await worker.fetch(
      new Request(`http://localhost/api/notes/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ciphertext: 'Y3Q=', iv: 'aXZpdml2aXZpdml2', pinned: false, archived: false, trashedAt, position: 1, baseVersion }),
      }) as never,
      env,
      ctx,
    )
    expect(res.status).toBe(200)
    return (await res.json()) as { trashedAt: number | null; version: number }
  }
  const row = (id: string) => db.sqlite.prepare('SELECT trashed_at FROM notes WHERE id = ?').get(id) as { trashed_at: number | null } | undefined
  const cron = () => worker.scheduled({} as never, env, ctx)
  const batch = (notes: { id: string; trashedAt: number | null }[]) =>
    worker.fetch(
      new Request('http://localhost/api/notes/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: notes.map((n) => ({ ...n, ciphertext: 'Y3Q=', iv: 'aXZpdml2aXZpdml2', pinned: false, archived: false, position: 1 })) }),
      }) as never,
      env,
      ctx,
    )
  return { put, row, cron, batch, sqlite: db.sqlite }
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('trash time', () => {
  it('comes from the server clock, not the device', async () => {
    const { put, row, cron } = setup()
    const before = Date.now()
    // A device whose clock is 60 days behind trashes a note it just created, and one it edits.
    const skewed = before - 60 * DAY
    const created = await put(id(1), skewed, 0)
    await put(id(2), null, 0)
    const edited = await put(id(2), skewed, 1)
    for (const note of [created, edited]) expect(note.trashedAt).toBeGreaterThanOrEqual(before)
    expect(row(id(1))!.trashed_at).toBeGreaterThanOrEqual(before)

    // The nightly purge must not delete notes that were trashed moments ago.
    await cron()
    expect(row(id(1))).toBeDefined()
    expect(row(id(2))).toBeDefined()
  })

  it('keeps the first trash time while the note stays in the trash, and clears it on restore', async () => {
    const { put, row } = setup()
    await put(id(3), Date.now(), 0)
    const first = row(id(3))!.trashed_at!
    // Another change while in the trash (a later client time) doesn't restart the 30 days.
    await put(id(3), Date.now() + 5 * DAY, 1)
    expect(row(id(3))!.trashed_at).toBe(first)
    await put(id(3), null, 2)
    expect(row(id(3))!.trashed_at).toBeNull()
  })

  it('still purges notes that have been in the trash for 30 days', async () => {
    const { put, row, cron, sqlite } = setup()
    await put(id(4), Date.now(), 0)
    await put(id(5), Date.now(), 0)
    // id(4) went to the trash 31 days ago by the server's own record.
    sqlite.prepare('UPDATE notes SET trashed_at = ? WHERE id = ?').run(Date.now() - 31 * DAY, id(4))
    await cron()
    expect(row(id(4))).toBeUndefined()
    expect(row(id(5))).toBeDefined()
  })

  it('is stamped by the server for imported notes too', async () => {
    const { batch, row } = setup()
    const before = Date.now()
    expect((await batch([{ id: id(6), trashedAt: 1 }, { id: id(7), trashedAt: null }])).status).toBe(200)
    expect(row(id(6))!.trashed_at).toBeGreaterThanOrEqual(before)
    expect(row(id(7))!.trashed_at).toBeNull()
  })
})
