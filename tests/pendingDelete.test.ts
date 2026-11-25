import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PendingDeletes, UNDO_DELETE_MS } from '../src/lib/pendingDelete'

class FakeTarget {
  visibilityState = 'visible'
  handlers = new Map<string, Set<() => void>>()
  addEventListener(type: string, fn: () => void) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set())
    this.handlers.get(type)!.add(fn)
  }
  removeEventListener(type: string, fn: () => void) {
    this.handlers.get(type)?.delete(fn)
  }
  fire(type: string) {
    for (const fn of [...(this.handlers.get(type) ?? [])]) fn()
  }
}

describe('PendingDeletes (Delete forever with Undo)', () => {
  let win: FakeTarget
  let doc: FakeTarget
  beforeEach(() => {
    vi.useFakeTimers()
    win = new FakeTarget()
    doc = new FakeTarget()
  })
  afterEach(() => vi.useRealTimers())

  it('hides the note at once and deletes only after the Undo time', async () => {
    const p = new PendingDeletes(UNDO_DELETE_MS, win, doc)
    const run = vi.fn()
    p.schedule('a', run)
    expect(p.hidden.has('a')).toBe(true)
    vi.advanceTimersByTime(UNDO_DELETE_MS - 1)
    await Promise.resolve()
    expect(run).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    await vi.runAllTimersAsync()
    expect(run).toHaveBeenCalledTimes(1)
    expect(p.hidden.has('a')).toBe(false)
  })

  it('Undo within the time sends nothing and shows the note again', async () => {
    const p = new PendingDeletes(UNDO_DELETE_MS, win, doc)
    const run = vi.fn()
    p.schedule('a', run)
    vi.advanceTimersByTime(5_000)
    expect(p.cancel('a')).toBe(true)
    expect(p.hidden.has('a')).toBe(false)
    await vi.runAllTimersAsync()
    expect(run).not.toHaveBeenCalled()
    expect(p.cancel('a')).toBe(false)
  })

  it('sends waiting deletes when the page is hidden or closed', async () => {
    const p = new PendingDeletes(UNDO_DELETE_MS, win, doc)
    const a = vi.fn()
    const b = vi.fn()
    p.schedule('a', a)
    p.schedule('b', b)
    doc.visibilityState = 'hidden'
    doc.fire('visibilitychange')
    await Promise.resolve()
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(1)
    // Nothing waits, so the listeners are gone and the timers do nothing more.
    expect(win.handlers.get('pagehide')?.size ?? 0).toBe(0)
    await vi.runAllTimersAsync()
    expect(a).toHaveBeenCalledTimes(1)
  })

  it('pagehide flushes too; becoming visible does not', async () => {
    const p = new PendingDeletes(UNDO_DELETE_MS, win, doc)
    const a = vi.fn()
    p.schedule('a', a)
    doc.fire('visibilitychange')
    await Promise.resolve()
    expect(a).not.toHaveBeenCalled()
    win.fire('pagehide')
    await Promise.resolve()
    expect(a).toHaveBeenCalledTimes(1)
  })

  it('tells subscribers when the hidden set changes', () => {
    const p = new PendingDeletes(UNDO_DELETE_MS, win, doc)
    const seen: number[] = []
    p.subscribe(() => seen.push(p.hidden.size))
    p.schedule('a', () => {})
    p.schedule('b', () => {})
    p.cancel('a')
    expect(seen).toEqual([1, 2, 1])
  })
})
