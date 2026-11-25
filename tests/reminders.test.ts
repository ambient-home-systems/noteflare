import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyNote, type Note } from '../src/lib/noteModel'
import {
  dueToNotify,
  isOverdue,
  loadNotified,
  markNotified,
  overdueReminders,
  reminderPatch,
  reminderPresets,
  withReminders,
} from '../src/lib/reminders'
import { api, ApiError } from '../src/lib/api'
import { applyResult, enqueue, enqueueOps, flushQueue, loadQueue, loadSent, planSchedule, type ScheduleOp, type SentMap } from '../src/lib/push'

const note = (patch: Partial<Note>): Note => ({ ...emptyNote(), ...patch })

describe('reminders', () => {
  describe('reminderPresets', () => {
    it('handles Sunday before 17:00', () => {
      // 2026-11-15 is Sunday
      const now = new Date(2026, 10, 15, 14, 30)
      const presets = reminderPresets(now)
      expect(presets.laterToday).toBe(new Date(2026, 10, 15, 18, 0).getTime())
      expect(presets.tomorrowMorning).toBe(new Date(2026, 10, 16, 8, 0).getTime())
      expect(presets.nextWeek).toBe(new Date(2026, 10, 16, 8, 0).getTime())
    })

    it('handles Sunday after 17:00 (laterToday is null)', () => {
      // 2026-11-15 17:00 or later
      const now = new Date(2026, 10, 15, 18, 30)
      const presets = reminderPresets(now)
      expect(presets.laterToday).toBeNull()
      expect(presets.tomorrowMorning).toBe(new Date(2026, 10, 16, 8, 0).getTime())
      expect(presets.nextWeek).toBe(new Date(2026, 10, 16, 8, 0).getTime())
    })

    it('handles Monday (nextWeek is the Monday after)', () => {
      // 2026-11-16 is Monday
      const now = new Date(2026, 10, 16, 10, 0)
      const presets = reminderPresets(now)
      expect(presets.laterToday).toBe(new Date(2026, 10, 16, 18, 0).getTime())
      expect(presets.tomorrowMorning).toBe(new Date(2026, 10, 17, 8, 0).getTime())
      expect(presets.nextWeek).toBe(new Date(2026, 10, 23, 8, 0).getTime())
    })
  })

  describe('withReminders', () => {
    it('returns non-trashed notes sorted ascending by reminder', () => {
      const a = note({ id: 'a', reminder: 300 })
      const b = note({ id: 'b', reminder: 100 })
      const c = note({ id: 'c', reminder: 200 })
      const noRem = note({ id: 'd' })
      const trashed = note({ id: 'e', reminder: 50, trashedAt: Date.now() })

      const result = withReminders([a, b, c, noRem, trashed])
      expect(result.map((n) => n.id)).toEqual(['b', 'c', 'a'])
    })
  })

  describe('dueToNotify', () => {
    it('skips archived, trashed, future, and already-notified notes', () => {
      const now = 1000
      const due = note({ id: 'due', reminder: 900 })
      const exact = note({ id: 'exact', reminder: 1000 })
      const future = note({ id: 'future', reminder: 1001 })
      const archived = note({ id: 'arch', reminder: 800, archived: true })
      const trashed = note({ id: 'trash', reminder: 800, trashedAt: 500 })
      const notified = note({ id: 'notified', reminder: 800 })

      const notifiedSet = new Set([`notified:800`])
      const res = dueToNotify([due, exact, future, archived, trashed, notified], now, notifiedSet)

      expect(res.map((n) => n.id)).toEqual(['due', 'exact'])
    })
  })

  describe('isOverdue', () => {
    it('checks whether timestamp is at or before now', () => {
      const now = 5000
      expect(isOverdue(4999, now)).toBe(true)
      expect(isOverdue(5000, now)).toBe(true)
      expect(isOverdue(5001, now)).toBe(false)
    })
  })

  describe('storage', () => {
    const mem = new Map<string, string>()
    beforeEach(() => {
      mem.clear()
      globalThis.localStorage = {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => void mem.set(k, String(v)),
        removeItem: (k: string) => void mem.delete(k),
        clear: () => mem.clear(),
        key: () => null,
        length: 0,
      } as Storage
    })

    it('loads empty set by default and stores newest 500 keys', () => {
      expect(loadNotified().size).toBe(0)

      const keys: string[] = []
      for (let i = 0; i < 600; i++) keys.push(`key-${i}`)
      markNotified(keys)

      const loaded = loadNotified()
      expect(loaded.size).toBe(500)
      expect(loaded.has('key-0')).toBe(false)
      expect(loaded.has('key-599')).toBe(true)
    })
  })

  describe('reminderPatch', () => {
    it('gives a new reminder a random token, keeps it when the time moves, and clears both', () => {
      const set = reminderPatch(1000, {})
      expect(set.reminder).toBe(1000)
      expect(set.reminderToken).toMatch(/^[A-Za-z0-9_-]{22}$/)
      expect(reminderPatch(1000, {}).reminderToken).not.toBe(set.reminderToken)
      expect(reminderPatch(2000, { reminderToken: set.reminderToken })).toEqual({ reminder: 2000, reminderToken: set.reminderToken })
      const cleared = reminderPatch(null, { reminderToken: set.reminderToken })
      expect(cleared).toEqual({ reminder: undefined, reminderToken: undefined })
      expect('reminderToken' in cleared).toBe(true) // so spreading it over a note removes the token
    })
  })
})

describe('push schedule', () => {
  const NOW = 1_800_000_000_000
  const T1 = 'AAAAAAAAAAAAAAAAAAAAAA'
  const T2 = 'BBBBBBBBBBBBBBBBBBBBBB'
  const withRem = (id: string, at: number, token: string, patch: Partial<Note> = {}) => note({ id, reminder: at, reminderToken: token, ...patch })

  it('schedules future reminders with a token, once per time', () => {
    const notes = [withRem('a', NOW + 60_000, T1), note({ id: 'b', reminder: NOW + 60_000 }), withRem('c', NOW - 1000, T2)]
    const plan = planSchedule(notes, {}, [], NOW)
    expect(plan.ops).toEqual([{ op: 'put', token: T1, fireAt: NOW + 60_000, note: 'a' }])
    // Already sent at that time, or waiting in the queue: nothing again.
    expect(planSchedule(notes, { [T1]: { at: NOW + 60_000, note: 'a' } }, [], NOW).ops).toEqual([])
    expect(planSchedule(notes, {}, plan.ops, NOW).ops).toEqual([])
    // Moved: sent again.
    expect(planSchedule([withRem('a', NOW + 120_000, T1)], { [T1]: { at: NOW + 60_000, note: 'a' } }, [], NOW).ops).toEqual([
      { op: 'put', token: T1, fireAt: NOW + 120_000, note: 'a' },
    ])
    // Moved into the past: the old time is cancelled.
    expect(planSchedule([withRem('a', NOW - 1, T1)], { [T1]: { at: NOW + 60_000, note: 'a' } }, [], NOW).ops).toEqual([{ op: 'del', token: T1 }])
  })

  it('cancels a reminder cleared, done, archived or trashed, when its note is loaded', () => {
    const sent: SentMap = { [T1]: { at: NOW + 60_000, note: 'a' } }
    for (const n of [note({ id: 'a' }), withRem('a', NOW + 60_000, T1, { archived: true }), withRem('a', NOW + 60_000, T1, { trashedAt: NOW })]) {
      expect(planSchedule([n], sent, [], NOW).ops).toEqual([{ op: 'del', token: T1 }])
    }
    // A new reminder on the same note: the old token goes, the new one is scheduled.
    expect(planSchedule([withRem('a', NOW + 90_000, T2)], sent, [], NOW).ops).toEqual([
      { op: 'put', token: T2, fireAt: NOW + 90_000, note: 'a' },
      { op: 'del', token: T1 },
    ])
  })

  it('never cancels the reminder of a note that isn’t loaded (Protected while locked, a notebook still loading)', () => {
    const sent: SentMap = { [T1]: { at: NOW + 60_000, note: 'locked' } }
    expect(planSchedule([note({ id: 'other' })], sent, [], NOW)).toEqual({ ops: [], forget: [] })
    // Unless the app knows it was deleted.
    expect(planSchedule([], sent, [], NOW, (id) => id === 'locked').ops).toEqual([{ op: 'del', token: T1 }])
    // Long past: forgotten on this device (the server forgot it too).
    expect(planSchedule([], { [T1]: { at: NOW - 40 * 86_400_000, note: 'locked' } }, [], NOW).forget).toEqual([T1])
  })

  it('leaves someone else’s reminder alone (a 409 from the server)', () => {
    const sent: SentMap = { [T1]: { at: NOW + 60_000, note: 'a', foreign: true } }
    expect(planSchedule([withRem('a', NOW + 120_000, T1)], sent, [], NOW)).toEqual({ ops: [], forget: [] })
    expect(planSchedule([note({ id: 'a' })], sent, [], NOW)).toEqual({ ops: [], forget: [T1] })
  })

  it('keeps one queued op per token, the newest', () => {
    let q: ScheduleOp[] = []
    q = enqueue(q, { op: 'put', token: T1, fireAt: 1, note: 'a' })
    q = enqueue(q, { op: 'put', token: T2, fireAt: 2, note: 'b' })
    q = enqueue(q, { op: 'del', token: T1 })
    expect(q).toEqual([{ op: 'put', token: T2, fireAt: 2, note: 'b' }, { op: 'del', token: T1 }])
    expect(applyResult({}, { op: 'put', token: T1, fireAt: 1, note: 'a' }, 'foreign')).toEqual({ [T1]: { at: 1, note: 'a', foreign: true } })
    expect(applyResult({ [T1]: { at: 1, note: 'a' } }, { op: 'del', token: T1 }, 'ok')).toEqual({})
  })

  describe('sending', () => {
    const mem = new Map<string, string>()
    beforeEach(() => {
      mem.clear()
      globalThis.localStorage = {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => void mem.set(k, String(v)),
        removeItem: (k: string) => void mem.delete(k),
        clear: () => mem.clear(),
        key: () => null,
        length: 0,
      } as Storage
    })
    afterEach(() => vi.restoreAllMocks())

    it('sends the queue in order, remembers what the server has, and keeps it while offline', async () => {
      const put = vi.spyOn(api, 'putReminder').mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(undefined)
      const del = vi.spyOn(api, 'deleteReminder').mockRejectedValue(new ApiError(404, null))
      enqueueOps([{ op: 'put', token: T1, fireAt: NOW, note: 'a' }, { op: 'del', token: T2 }])
      await flushQueue()
      expect(loadQueue()).toHaveLength(2) // offline: nothing lost
      await flushQueue()
      expect(put).toHaveBeenLastCalledWith(T1, NOW)
      expect(del).toHaveBeenCalledWith(T2)
      expect(loadQueue()).toEqual([])
      expect(loadSent()).toEqual({ [T1]: { at: NOW, note: 'a' } })
    })

    it('drops someone else’s token silently and marks it', async () => {
      vi.spyOn(api, 'putReminder').mockRejectedValue(new ApiError(409, { error: 'not_yours' }))
      enqueueOps([{ op: 'put', token: T1, fireAt: NOW, note: 'a' }])
      await flushQueue()
      expect(loadQueue()).toEqual([])
      expect(loadSent()[T1]).toEqual({ at: NOW, note: 'a', foreign: true })
    })

    it('waits on a rate limit or an expired session', async () => {
      vi.spyOn(api, 'putReminder').mockRejectedValue(new ApiError(429, null))
      enqueueOps([{ op: 'put', token: T1, fireAt: NOW, note: 'a' }])
      await flushQueue()
      expect(loadQueue()).toHaveLength(1)
      expect(loadSent()).toEqual({})
    })
  })
})

describe('overdueReminders (the panel after unlocking)', () => {
  const n = (id: string, reminder: number | undefined, extra: Record<string, unknown> = {}) => ({ id, title: id, body: '', labels: [], reminder, ...extra }) as unknown as Note
  it('lists reminders that came due, oldest first, without archived, trashed or dismissed ones', () => {
    const notes = [n('late', 50), n('later', 90), n('future', 200), n('none', undefined), n('arch', 10, { archived: true }), n('bin', 10, { trashedAt: 5 }), n('seen', 20)]
    expect(overdueReminders(notes, 100, new Set(['seen:20'])).map((x) => x.id)).toEqual(['late', 'later'])
  })
  it('shows a dismissed note again once its reminder moves (snoozed and due again)', () => {
    expect(overdueReminders([n('a', 80)], 100, new Set(['a:20'])).map((x) => x.id)).toEqual(['a'])
  })
})
