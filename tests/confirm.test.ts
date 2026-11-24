import { describe, expect, it } from 'vitest'
import { createConfirmStore } from '../src/lib/confirm'

const ask = { title: 'Empty the trash?', message: "Delete all 3 notes in the trash forever? This can't be undone.", confirmLabel: 'Empty trash', destructive: true }

describe('confirm', () => {
  it('shows the question and resolves with the answer', async () => {
    const store = createConfirmStore()
    expect(store.current()).toBeNull()
    const answer = store.ask(ask)
    const open = store.current()
    expect(open).toMatchObject(ask)
    store.answer(open!.id, true)
    await expect(answer).resolves.toBe(true)
    expect(store.current()).toBeNull()
  })

  it('resolves false on cancel', async () => {
    const store = createConfirmStore()
    const answer = store.ask(ask)
    store.answer(store.current()!.id, false)
    await expect(answer).resolves.toBe(false)
  })

  it('answers an open question with no when a new one replaces it', async () => {
    const store = createConfirmStore()
    const first = store.ask(ask)
    const firstId = store.current()!.id
    const second = store.ask({ ...ask, title: 'Sign out?' })
    await expect(first).resolves.toBe(false)
    expect(store.current()?.title).toBe('Sign out?')
    // A late answer for the replaced question changes nothing.
    store.answer(firstId, true)
    expect(store.current()?.title).toBe('Sign out?')
    store.answer(store.current()!.id, true)
    await expect(second).resolves.toBe(true)
  })

  it('keeps the same snapshot until the question changes, and tells subscribers', () => {
    const store = createConfirmStore()
    let calls = 0
    const stop = store.subscribe(() => calls++)
    void store.ask(ask)
    const a = store.current()
    expect(store.current()).toBe(a)
    store.answer(a!.id, false)
    expect(calls).toBe(2)
    stop()
    void store.ask(ask)
    expect(calls).toBe(2)
  })
})
