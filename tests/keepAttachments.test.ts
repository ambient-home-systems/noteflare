import { describe, expect, it } from 'vitest'
import { keepUsedAttachments } from '../src/lib/keepAttachments'
import { emptyNote } from '../src/lib/noteModel'

const A = '6f1c2b0e-3a52-4c1e-9d0b-1f2e3d4c5b6a'
const B = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const T = '11111111-2222-4333-8444-555555555555'
const ICON = '22222222-3333-4444-8555-666666666666'

describe('keeping deleted attachments a note here still uses', () => {
  it('keeps the ones notes, the trash and bookmarks use, and only those', async () => {
    const asked: string[][] = []
    const http = {
      retiredAttachments: async () => ({ ids: [A.toUpperCase(), B, T, ICON] }),
      keepAttachments: async (ids: string[]) => (asked.push(ids), { kept: ids.length }),
    }
    const items = [
      { ...emptyNote(), body: `![x](/api/files/${A}#w=1&h=1&t=${T})` },
      { ...emptyNote(), body: 'no images', trashedAt: 1 },
      { ...emptyNote(), body: '', bookmark: { url: 'https://example.com', favicon: ICON } },
    ]
    expect(await keepUsedAttachments(items, http)).toBe(3)
    expect(asked.map((a) => a.sort())).toEqual([[A, ICON, T].sort()])
  })

  it('asks for nothing when nothing is kept, and never throws', async () => {
    let calls = 0
    expect(await keepUsedAttachments([{ ...emptyNote(), body: `/api/files/${A}` }], { retiredAttachments: async () => ({ ids: [] }), keepAttachments: async () => (calls++, { kept: 0 }) })).toBe(0)
    expect(calls).toBe(0)
    expect(await keepUsedAttachments([], { retiredAttachments: () => Promise.reject(new Error('offline')), keepAttachments: async () => ({ kept: 0 }) })).toBe(0)
  })
})
