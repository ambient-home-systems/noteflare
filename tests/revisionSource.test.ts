import { describe, expect, it } from 'vitest'
import { daysAgo, groupByDay, revisionSource, type RevisionHttp } from '../src/lib/revisions'
import { dekCipher } from '../src/lib/sync/engine'
import { emptyNote } from '../src/lib/noteModel'
import type { NoteRevision, NoteRevisionInfo } from '../shared/types'

const info = (version: number, savedAt: number): NoteRevisionInfo => ({ version, savedAt, keptAt: savedAt, size: 10 })

describe('grouping versions by day', () => {
  it('puts them under the day they were saved, on this device, newest first', () => {
    const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime()
    const days = groupByDay([info(1, at(28, 9)), info(4, at(30, 8)), info(2, at(28, 23, 59)), info(3, at(29, 0, 1)), info(5, at(30, 9))])
    expect(days.map((d) => [new Date(d.day).getDate(), d.revisions.map((r) => r.version)])).toEqual([
      [30, [5, 4]],
      [29, [3]],
      [28, [2, 1]],
    ])
    expect(groupByDay([])).toEqual([])
  })

  it('says how many days ago a day was', () => {
    const now = new Date(2026, 10, 30, 10).getTime()
    expect(daysAgo(new Date(2026, 10, 30).getTime(), now)).toBe(0)
    expect(daysAgo(new Date(2026, 10, 29).getTime(), now)).toBe(1)
    expect(daysAgo(new Date(2026, 9, 31).getTime(), now)).toBe(30)
  })
})

describe('a revision source', () => {
  it('opens versions with the notebook cipher and keeps the note before a restore', async () => {
    const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const cipher = dekCipher(dek)
    const note = { ...emptyNote(), title: 'Now', version: 4 }
    const sealed = await cipher.encrypt(note.id, { title: 'Then', body: 'old', color: 'default', labels: [] })
    const calls: string[] = []
    const http: RevisionHttp = {
      listRevisions: async (base) => (calls.push(`list ${base}`), [info(3, 1)]),
      getRevision: async (base, v) => (calls.push(`get ${base} ${v}`), { ...info(v, 1), ...sealed }) as NoteRevision,
      keepRevision: async (base, v) => (calls.push(`keep ${base} ${v}`), { ...info(v, 1), ...sealed }),
      deleteRevision: async (base, v) => void calls.push(`delete ${base} ${v}`),
      deleteRevisions: async (base) => void calls.push(`delete all ${base}`),
    }
    let localWork = false
    const store = { flush: () => calls.push('flush'), sync: async () => calls.push('sync'), hasLocalWork: () => localWork, current: () => note }
    const source = revisionSource({ base: (id) => `/notes/${id}`, cipher, store: () => store, http, canChange: true, shared: false })
    expect(await source.open(note.id, 3)).toEqual({ title: 'Then', body: 'old', live: false })
    expect(await source.prepareRestore(note.id)).toBe(true)
    expect(calls.slice(-3)).toEqual(['flush', 'sync', `keep /notes/${note.id} 4`])
    localWork = true
    expect(await source.prepareRestore(note.id)).toBe(false)
    await expect(source.open(note.id, 3).then(() => cipher.decrypt('other', sealed.ciphertext, sealed.iv))).rejects.toThrow()
  })
})
