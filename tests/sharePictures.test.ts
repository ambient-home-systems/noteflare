import { describe, expect, it, vi } from 'vitest'
import { pictureKeys, sharePictures, type PictureDeps } from '../src/lib/sharePictures'
import { qrModules, qrPath } from '../src/lib/qr'
import { MAX_SHARE_FILE_BYTES, MAX_SHARE_FILES } from '../shared/types'

const id = (n: number) => `${String(n).padStart(8, '0')}-1c1d-4f6e-9a7b-2c3d4e5f6a7b`
const V2 = id(1)
const V1 = id(2)
const VIDEO = id(3)
const dek = {} as CryptoKey

/** Every file is small and has a 32-byte key, unless the test says otherwise. */
const deps = (over: Partial<PictureDeps> = {}): PictureDeps => ({ size: async () => 1000, key: async () => new Uint8Array(32).fill(7), ...over })

describe('which pictures a note link shows', () => {
  const body = [`![one](/api/files/${V2}#w=4&h=3)`, `![old](/api/blobs/${V1})`, `![clip](/api/files/${VIDEO}#video=1&t=${id(4)})`, `[ticket.pdf](/api/files/${id(5)})`, `![again](/api/files/${V2})`].join('\n\n')

  it('pictures only, each once: never videos or file links', () => {
    expect(sharePictures(body)).toEqual([
      { id: V2, v2: true, alt: 'one' },
      { id: V1, v2: false, alt: 'old' },
    ])
  })

  it('gives each picture’s key, and skips an older one when it can’t be saved again', async () => {
    const r = await pictureKeys(dek, body, { deps: deps() })
    expect(Object.keys(r.files)).toEqual([V2])
    expect(r.files[V2]).toBe(btoa(String.fromCharCode(...new Uint8Array(32).fill(7))))
    expect(r).toMatchObject({ body, skipped: 1 })
  })

  it('saves an older picture again first, and the text points at the new file', async () => {
    const fresh = id(9)
    const upgrade = vi.fn(async () => fresh)
    const r = await pictureKeys(dek, body, { upgrade, deps: deps() })
    expect(upgrade).toHaveBeenCalledWith(V1, 'old')
    expect(Object.keys(r.files).sort()).toEqual([V2, fresh].sort())
    expect(r.body).toContain(`/api/files/${fresh}`)
    expect(r.body).not.toContain(V1)
    expect(r.skipped).toBe(0)
  })

  it('leaves out pictures over 25 MB, past 30, or that can’t be loaded', async () => {
    const many = Array.from({ length: MAX_SHARE_FILES + 3 }, (_, i) => `![p${i}](/api/files/${id(100 + i)})`).join('\n')
    const r = await pictureKeys(dek, many, {
      deps: deps({
        size: async (f) => (f === id(100) ? MAX_SHARE_FILE_BYTES + 1 : 10),
        key: async (_, f) => {
          if (f === id(101)) throw new Error('offline')
          return new Uint8Array(32)
        },
      }),
    })
    expect(Object.keys(r.files)).toHaveLength(MAX_SHARE_FILES)
    expect(r.files[id(100)]).toBeUndefined()
    expect(r.files[id(101)]).toBeUndefined()
    expect(r.skipped).toBe(3)
  })
})

describe('QR codes', () => {
  it('is square, with the quiet border of four light modules and a finder pattern in the corner', () => {
    const m = qrModules('https://share.example.com/s/abcdefghijk#' + 'k'.repeat(22))
    expect(m.length).toBe(m[0].length)
    expect(m.length).toBeGreaterThanOrEqual(21 + 8)
    for (let i = 0; i < 4; i++) expect(m[i].every((on) => !on)).toBe(true)
    expect(m.every((row) => row.slice(0, 4).every((on) => !on))).toBe(true)
    // The top-left finder: a 7×7 dark ring right inside the border.
    for (let k = 0; k < 7; k++) {
      expect(m[4][4 + k]).toBe(true)
      expect(m[10][4 + k]).toBe(true)
      expect(m[4 + k][4]).toBe(true)
    }
  })

  it('draws every dark module and nothing else', () => {
    const m = qrModules('hello')
    const dark = m.flat().filter(Boolean).length
    const path = qrPath(m)
    const area = [...path.matchAll(/h(\d+)/g)].reduce((a, x) => a + Number(x[1]), 0)
    expect(area).toBe(dark)
  })
})
