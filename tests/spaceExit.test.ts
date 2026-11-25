import { describe, expect, it, vi } from 'vitest'
import { confirmStore } from '../src/lib/confirm'
import { exitSpace } from '../src/components/SpaceDialogs'
import type { SpacesManager, SpaceView } from '../src/lib/sync/spaces'

const space = (role: 'owner' | 'editor' | 'viewer') =>
  ({ id: 'sp1', meta: { name: 'Family' }, info: { role, members: [] } }) as unknown as SpaceView
const manager = (fail = false) => {
  const call = () => vi.fn(() => (fail ? Promise.reject(new Error('offline')) : Promise.resolve()))
  const m = { deleteSpace: call(), leave: call() }
  return m as unknown as SpacesManager & typeof m
}
/** Answer the confirmation exitSpace shows, once it's up. */
const answer = async (ok: boolean) => {
  await Promise.resolve()
  const q = confirmStore.current()!
  confirmStore.answer(q.id, ok)
  return q
}

describe('exitSpace', () => {
  it('deletes a notebook you own, after a destructive confirmation, and says so first', async () => {
    const m = manager()
    const departing = vi.fn()
    const done = exitSpace(space('owner'), m, departing)
    const q = await answer(true)
    expect(q).toMatchObject({ confirmLabel: 'Delete notebook for everyone', destructive: true })
    await expect(done).resolves.toBe(true)
    expect(m.deleteSpace).toHaveBeenCalledWith('sp1')
    expect(m.leave).not.toHaveBeenCalled()
    expect(departing).toHaveBeenCalledWith('sp1')
  })

  it('leaves a notebook you were added to', async () => {
    const m = manager()
    const done = exitSpace(space('viewer'), m, () => {})
    expect((await answer(true)).confirmLabel).toBe('Leave notebook')
    await expect(done).resolves.toBe(true)
    expect(m.leave).toHaveBeenCalledWith('sp1')
    expect(m.deleteSpace).not.toHaveBeenCalled()
  })

  it('does nothing when cancelled', async () => {
    const m = manager()
    const departing = vi.fn()
    const done = exitSpace(space('owner'), m, departing)
    await answer(false)
    await expect(done).resolves.toBe(false)
    expect(m.deleteSpace).not.toHaveBeenCalled()
    expect(departing).not.toHaveBeenCalled()
  })

  it('resolves false when the server call fails', async () => {
    const done = exitSpace(space('editor'), manager(true), () => {})
    await answer(true)
    await expect(done).resolves.toBe(false)
  })
})
