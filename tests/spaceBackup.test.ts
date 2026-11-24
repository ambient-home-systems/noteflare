import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { buildServerBackup } from '../worker/backups'
import { backupSpaces } from '../worker/spaces'
import { ApiError } from '../src/lib/api'
import { createIdentity } from '../src/lib/crypto'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { createLocalStore } from '../src/lib/sync/localStore'
import { SpacesManager, type SpacesHttp } from '../src/lib/sync/spaces'
import { buildBackup, parseBackup } from '../src/lib/exportNotes'
import { decryptSpacesBackup, intoOwnNotes } from '../src/lib/spaceBackup'
import { newCategory } from '../src/lib/categories'
import { sqliteD1 } from './helpers/d1'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const hooks = { onConflict() {}, onMerged() {}, onRejected() {}, onDeletedForever() {}, onLoadFailed() {}, conflictTitle: (t: string) => t }
let run = 0

function httpFor(db: ReturnType<typeof sqliteD1>, user: string): SpacesHttp {
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, DB: db } as never
  const req = async <T,>(method: string, path: string, json?: unknown): Promise<T> => {
    const res = await worker.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: json !== undefined ? { 'Content-Type': 'application/json' } : {},
        body: json !== undefined ? JSON.stringify(json) : undefined,
      }) as never,
      env,
      { waitUntil() {} } as never,
    )
    if (res.status === 204) return undefined as T
    const body = await res.json().catch(() => null)
    if (!res.ok) throw new ApiError(res.status, body)
    return body as T
  }
  return {
    listSpaces: () => req('GET', '/spaces'),
    createSpace: (b) => req('POST', '/spaces', b),
    updateSpace: (id, meta) => req('PATCH', `/spaces/${id}`, { meta }),
    deleteSpace: (id) => req('DELETE', `/spaces/${id}`),
    addSpaceMember: (id, b) => req('POST', `/spaces/${id}/members`, b),
    setSpaceRole: (id, email, role) => req('PATCH', `/spaces/${id}/members/${encodeURIComponent(email)}`, { role }),
    leaveSpace: (id) => req('DELETE', `/spaces/${id}/members/me`),
    rotateSpace: (id, b) => req('POST', `/spaces/${id}/rotate`, b),
    spaceKeyChain: (id) => req('GET', `/spaces/${id}/keys`),
    listSpaceItems: (id, since = 0) => req('GET', `/spaces/${id}/items?since=${since}`),
    spaceItemIndex: (id) => req('GET', `/spaces/${id}/items/index`),
    getSpaceItem: (id, item) => req('GET', `/spaces/${id}/items/${item}`),
    putSpaceItem: (id, item, b) => req('PUT', `/spaces/${id}/items/${item}`, b),
    deleteSpaceItem: (id, item) => req('DELETE', `/spaces/${id}/items/${item}`),
    putSpaceItemFlags: (id, item, f) => req('PUT', `/spaces/${id}/items/${item}/flags`, f),
    getUserKey: (email) => req('GET', `/keys/${encodeURIComponent(email)}`),
  } as SpacesHttp
}

async function person(db: ReturnType<typeof sqliteD1>, email: string) {
  const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const identity = await createIdentity(dek)
  const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: email, DB: db } as never
  await worker.fetch(
    new Request('http://localhost/api/keys/me', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ publicKey: identity.publicKey, wrappedPrivate: identity.wrappedPrivate }) }) as never,
    env,
    {} as never,
  )
  const n = ++run
  const manager = new SpacesManager({ me: email, identity, http: httpFor(db, email), storeFor: (id) => createLocalStore(`bk-${n}-${id}`), hooks })
  return { email, dek, manager }
}

const settle = async (m: SpacesManager, id: string) => {
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 5))
    await m.engine(id)?.flush()
  }
}
const note = (title: string, extra: Partial<Note> = {}): Note => ({ ...emptyNote(), title, body: `${title} body`, ...extra })

describe('shared notebooks in backups', () => {
  it('back up still encrypted, and open again with the backup’s data key alone, through older keys too', async () => {
    const db = sqliteD1()
    const alice = await person(db, 'alice@example.com')
    const bob = await person(db, 'bob@example.com')
    const id = await alice.manager.create({ name: 'Family', color: 'sage' })
    await alice.manager.addMember(id, bob.email, 'editor')
    const recipes = newCategory('Recipes')
    alice.manager.engine(id)!.upsert(recipes, { immediate: true })
    alice.manager.engine(id)!.upsert(note('Soup', { category: recipes.id }), { immediate: true })
    await settle(alice.manager, id)
    // Removing Bob moves the notebook to key 2; a note written after it is under the new key.
    await alice.manager.removeMember(id, bob.email)
    alice.manager.engine(id)!.upsert(note('Bread'), { immediate: true })
    await settle(alice.manager, id)

    const shared = await backupSpaces(db as never, 'alice@example.com')
    expect(shared?.spaces).toHaveLength(1)
    expect(shared!.spaces[0].keyVersion).toBe(2)
    expect(JSON.stringify(shared)).not.toContain('Soup')

    // Through the file format, as a downloaded backup would be.
    const file = parseBackup(JSON.stringify(buildBackup({ kdf: {} as never, wrappedDek: 'x', recoveryDek: 'y', version: 1 }, [], new Date(), [], shared)))
    const [space] = await decryptSpacesBackup(file, alice.dek)
    expect(space.name).toBe('Family')
    expect(space.failed).toBe(0)
    expect(space.notes.map((n) => n.title).sort()).toEqual(['Bread', 'Recipes', 'Soup'])

    // Another data key opens nothing.
    const stranger = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    expect((await decryptSpacesBackup(file, stranger))[0].notes).toEqual([])

    // Into your own notes: under a category named after the notebook, its categories nested inside.
    const mine = intoOwnNotes(space, 'Shared notebook')
    const root = mine.find((n) => n.kind === 'category' && n.title === 'Family')!
    const sub = mine.find((n) => n.kind === 'category' && n.title === 'Recipes')!
    expect(sub.parentId).toBe(root.sourcePath)
    expect(mine.find((n) => n.title === 'Soup')!.category).toBe(sub.sourcePath)
    expect(mine.find((n) => n.title === 'Bread')!.category).toBe(root.sourcePath)

    // The daily backup carries the same.
    db.sqlite
      .prepare('INSERT INTO vaults (user_id, kdf, wrapped_dek, recovery_dek, version, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1, 1)')
      .run('alice@example.com', JSON.stringify({ alg: 'argon2id' }), 'd3JhcA==', 'cmVj')
    const daily = await buildServerBackup(db as never, 'alice@example.com', new Date())
    expect(daily?.spaces?.[0].items).toHaveLength(3)
    expect(daily?.spacesFor).toBe('alice@example.com')
  })

  it('leave out people with no shared notebooks', async () => {
    const db = sqliteD1()
    await person(db, 'carol@example.com')
    expect(await backupSpaces(db as never, 'carol@example.com')).toBeNull()
  })
})
