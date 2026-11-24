import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { sqliteD1 } from './helpers/d1'
import { memoryR2 } from './helpers/r2'
import { purgeRetired, RETIRE_MS } from '../worker/files'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const SPACE = '11111111-2222-4333-8444-555555555555'
const FILE = '6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a'
const THUMB = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const KEY = btoa('k'.repeat(60))
const HEADER = btoa('h'.repeat(100))
const OWNER = 'alice@example.com'
const EDITOR = 'bob@example.com'
const VIEWER = 'carol@example.com'
const STRANGER = 'dave@example.com'

function setup() {
  const db = sqliteD1()
  const bucket = memoryR2()
  db.sqlite.prepare('INSERT INTO spaces (id, owner_id, meta, key_version, created_at, updated_at) VALUES (?, ?, ?, 1, 1, 1)').run(SPACE, OWNER, 'bWV0YQ==')
  for (const [user, role] of [[OWNER, 'owner'], [EDITOR, 'editor'], [VIEWER, 'viewer']] as const) {
    db.sqlite.prepare('INSERT INTO space_members (space_id, user_id, role, wrapped_key, key_version, added_by, added_at) VALUES (?, ?, ?, ?, 1, ?, 1)').run(SPACE, user, role, 'd3JhcA==', OWNER)
  }
  const call = (user: string, method: string, path: string, init: { json?: unknown; bytes?: Uint8Array } = {}) => {
    const headers: Record<string, string> = {}
    let body: BodyInit | undefined
    if (init.json !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(init.json)
    } else if (init.bytes) {
      headers['Content-Length'] = String(init.bytes.length)
      body = init.bytes as Uint8Array<ArrayBuffer>
    }
    const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, DB: db, ATTACHMENTS: bucket } as never
    return worker.fetch(new Request(`http://localhost/api${path}`, { method, body, headers }) as never, env, { waitUntil() {} } as never)
  }
  const upload = async (user: string, id = FILE) => {
    const bytes = new Uint8Array(500).fill(7)
    const created = await call(user, 'POST', `/files?space=${SPACE}`, { json: { id, size: bytes.length, key: KEY, header: HEADER } })
    if (created.status !== 201) return created.status
    await call(user, 'PUT', `/files/${id}/parts/1?space=${SPACE}`, { bytes })
    return (await call(user, 'POST', `/files/${id}/complete?space=${SPACE}`, { json: {} })).status
  }
  return { db, bucket, call, upload }
}

describe('files in shared notebooks', () => {
  it('are added by owners and editors, stored as the notebook’s, and read by its members only', async () => {
    const { call, upload, bucket, db } = setup()
    expect(await upload(VIEWER)).toBe(403)
    expect(await upload(STRANGER)).toBe(403)
    expect(await upload(EDITOR)).toBe(200)
    // Stored under the notebook, not the person who added it.
    expect([...bucket.objects.keys()]).toEqual([`space:${SPACE}/${FILE}`])
    expect(await db.prepare('SELECT space_id, created_by FROM space_objects WHERE id = ?').bind(FILE).first()).toEqual({ space_id: SPACE, created_by: EDITOR })

    for (const member of [OWNER, EDITOR, VIEWER]) {
      const got = await call(member, 'GET', `/files/${FILE}`)
      expect(got.status, member).toBe(200)
      expect(got.headers.get('X-File-Key')).toBe(KEY)
    }
    expect((await call(STRANGER, 'GET', `/files/${FILE}`)).status).toBe(404)

    // A small version (a one-piece blob) goes the same way.
    expect((await call(VIEWER, 'PUT', `/blobs/${THUMB}?space=${SPACE}`, { bytes: new Uint8Array(40) })).status).toBe(403)
    expect((await call(EDITOR, 'PUT', `/blobs/${THUMB}?space=${SPACE}`, { bytes: new Uint8Array(40) })).status).toBe(201)
    expect((await call(VIEWER, 'GET', `/blobs/${THUMB}`)).status).toBe(200)
    expect((await call(STRANGER, 'GET', `/blobs/${THUMB}`)).status).toBe(404)
  })

  it('are removed by owners and editors, not viewers, and go with the notebook', async () => {
    const { call, upload, bucket, db } = setup()
    await upload(EDITOR)
    await call(EDITOR, 'PUT', `/blobs/${THUMB}?space=${SPACE}`, { bytes: new Uint8Array(40) })

    await call(VIEWER, 'DELETE', `/blobs/${FILE}`)
    const retired = () => db.prepare('SELECT owner FROM retired_objects WHERE id = ?').bind(FILE).first()
    expect(await retired()).toBeNull()
    expect((await call(OWNER, 'DELETE', `/blobs/${FILE}`)).status).toBe(204)
    // Kept for a while (a member's device may still show it): any member can say so.
    expect(await retired()).toEqual({ owner: `space:${SPACE}` })
    expect(((await (await call(VIEWER, 'GET', '/attachments/retired')).json()) as { ids: string[] }).ids).toEqual([FILE])
    expect(((await (await call(STRANGER, 'GET', '/attachments/retired')).json()) as { ids: string[] }).ids).toEqual([])
    expect(((await (await call(VIEWER, 'POST', '/attachments/keep', { json: { ids: [FILE] } })).json()) as { kept: number }).kept).toBe(1)
    expect(await retired()).toBeNull()
    // Deleted again and not kept: gone after 30 days, with its record.
    await call(EDITOR, 'DELETE', `/blobs/${FILE}`)
    await purgeRetired(db as never, bucket as never, Date.now() + RETIRE_MS + 60_000)
    expect(bucket.objects.has(`space:${SPACE}/${FILE}`)).toBe(false)
    expect(await db.prepare('SELECT 1 FROM space_objects WHERE id = ?').bind(FILE).first()).toBeNull()

    expect((await call(OWNER, 'DELETE', `/spaces/${SPACE}`)).status).toBe(204)
    expect([...bucket.objects.keys()]).toEqual([])
  })

  it('leave your own files as they were', async () => {
    const { call, bucket } = setup()
    expect((await call(STRANGER, 'PUT', `/blobs/${THUMB}`, { bytes: new Uint8Array(40) })).status).toBe(201)
    expect([...bucket.objects.keys()]).toEqual([`${STRANGER}/${THUMB}`])
    expect((await call(STRANGER, 'GET', `/blobs/${THUMB}`)).status).toBe(200)
    expect((await call(OWNER, 'GET', `/blobs/${THUMB}`)).status).toBe(404)
  })
})
