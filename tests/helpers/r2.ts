/**
 * An in-memory R2 bucket with what the Worker uses: put, get (with a range), head, delete, list
 * and multipart uploads. Like R2, every part but the last must be at least 5 MiB and all of them
 * the same size, and completing needs each part's etag.
 */
const MIN_PART = 5 * 1024 * 1024

interface Stored {
  data: Uint8Array
  customMetadata: Record<string, string>
  etag: string
}

export function memoryR2() {
  const objects = new Map<string, Stored>()
  const uploads = new Map<string, { key: string; customMetadata: Record<string, string>; parts: Map<number, { data: Uint8Array; etag: string }> }>()
  /** How each body arrived: the Worker should pass streams through, not buffer them. */
  const received: ('stream' | 'buffer')[] = []
  let seq = 0

  const read = async (value: ReadableStream | ArrayBuffer | Uint8Array | string) => {
    received.push(value instanceof ReadableStream ? 'stream' : 'buffer')
    return new Uint8Array(await new Response(value as BodyInit).arrayBuffer())
  }
  const meta = (key: string, o: Stored) => ({ key, size: o.data.length, etag: o.etag, httpEtag: `"${o.etag}"`, customMetadata: o.customMetadata })

  const bucket = {
    objects,
    uploads,
    received,
    async put(key: string, value: ReadableStream | ArrayBuffer | Uint8Array | string, opts?: { customMetadata?: Record<string, string> }) {
      const o: Stored = { data: await read(value), customMetadata: opts?.customMetadata ?? {}, etag: `e${++seq}` }
      objects.set(key, o)
      return meta(key, o)
    },
    async head(key: string) {
      const o = objects.get(key)
      return o ? meta(key, o) : null
    },
    async get(key: string, opts?: { range?: { offset: number; length: number } }) {
      const o = objects.get(key)
      if (!o) return null
      const r = opts?.range
      const data = r ? o.data.slice(r.offset, r.offset + r.length) : o.data
      return { ...meta(key, o), body: new Blob([data as Uint8Array<ArrayBuffer>]).stream(), range: r }
    },
    async delete(key: string) {
      objects.delete(key)
    },
    async list(opts: { prefix?: string; cursor?: string; limit?: number } = {}) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(opts.prefix ?? '')).sort()
      const start = opts.cursor ? Number(opts.cursor) : 0
      const limit = opts.limit ?? 1000
      return {
        objects: keys.slice(start, start + limit).map((k) => meta(k, objects.get(k)!)),
        truncated: start + limit < keys.length,
        cursor: String(start + limit),
      }
    },
    async createMultipartUpload(key: string, opts?: { customMetadata?: Record<string, string> }) {
      const uploadId = `upload-${++seq}`
      uploads.set(uploadId, { key, customMetadata: opts?.customMetadata ?? {}, parts: new Map() })
      return { key, uploadId }
    },
    resumeMultipartUpload(key: string, uploadId: string) {
      const upload = () => {
        const u = uploads.get(uploadId)
        if (!u || u.key !== key) throw new Error('NoSuchUpload')
        return u
      }
      return {
        key,
        uploadId,
        async uploadPart(partNumber: number, value: ReadableStream | ArrayBuffer | Uint8Array) {
          const u = upload()
          const etag = `p${++seq}`
          u.parts.set(partNumber, { data: await read(value), etag })
          return { partNumber, etag }
        },
        async complete(parts: { partNumber: number; etag: string }[]) {
          const u = upload()
          const chosen = parts.map((p) => {
            const part = u.parts.get(p.partNumber)
            if (!part || part.etag !== p.etag) throw new Error('InvalidPart')
            return part.data
          })
          chosen.slice(0, -1).forEach((d) => {
            if (d.length < MIN_PART || d.length !== chosen[0].length) throw new Error('EntityTooSmall')
          })
          const data = new Uint8Array(chosen.reduce((n, d) => n + d.length, 0))
          let at = 0
          for (const d of chosen) (data.set(d, at), (at += d.length))
          const o: Stored = { data, customMetadata: u.customMetadata, etag: `e${++seq}` }
          objects.set(key, o)
          uploads.delete(uploadId)
          return meta(key, o)
        },
        async abort() {
          uploads.delete(uploadId)
        },
      }
    },
  }
  return bucket
}
