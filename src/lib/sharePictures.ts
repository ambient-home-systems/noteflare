/**
 * Pictures in a note link (docs/PLAN.md section 19g): which of a note's pictures a link can show, and
 * their file keys, which go inside the link's snapshot (so under the link key). Pictures only, never
 * videos or other files (share those with a file link); at most MAX_SHARE_FILES, each at most
 * MAX_SHARE_FILE_BYTES. One in the older one-piece format is saved again in the chunked one first,
 * as for a file link, when the caller can change the note.
 */
import { MAX_SHARE_FILE_BYTES, MAX_SHARE_FILES } from '../../shared/types'
import { attachmentMotion, attachmentRef, upgradeLinks } from './attachments'
import { toB64, unwrapFileKeyBytes } from './crypto'
import { storedSize } from './files'
import { wrappedFileKey } from './fileShare'

export interface SharePicture {
  /** The attachment id, lowercase. */
  id: string
  /** In the chunked format (only those can be shared). */
  v2: boolean
  alt: string
}

const IMAGE = /!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

/** A note's pictures, each once, in order: not videos, not file links. */
export function sharePictures(body: string): SharePicture[] {
  const seen = new Map<string, SharePicture>()
  for (const m of body.matchAll(IMAGE)) {
    const ref = attachmentRef(m[2])
    if (!ref || attachmentMotion(m[2]) === 'video' || seen.has(ref.id)) continue
    seen.set(ref.id, { id: ref.id, v2: ref.v2, alt: m[1] })
  }
  return [...seen.values()]
}

export interface PictureKeys {
  /** The text to share: with pictures saved again pointing at their new files. */
  body: string
  /** File id → file key (base64), for the snapshot. */
  files: Record<string, string>
  /** Pictures that stay "not shared": too large, past the limit, older format, or not loadable. */
  skipped: number
}

/** What a picture's file key takes: injectable for tests. */
export interface PictureDeps {
  size: (id: string) => Promise<number>
  key: (dek: CryptoKey, id: string) => Promise<Uint8Array>
}
const live: PictureDeps = {
  size: storedSize,
  key: async (dek, id) => unwrapFileKeyBytes(dek, id, await wrappedFileKey(id)),
}

/**
 * The file keys of the pictures a link will show. `upgrade` saves a one-piece picture again and
 * returns its new id (the caller updates the note with the returned body); without it, such a
 * picture is skipped.
 */
export async function pictureKeys(dek: CryptoKey, body: string, opts: { upgrade?: (id: string, alt: string) => Promise<string>; deps?: PictureDeps } = {}): Promise<PictureKeys> {
  const deps = opts.deps ?? live
  const files: Record<string, string> = {}
  let text = body
  let skipped = 0
  for (const p of sharePictures(body)) {
    if (Object.keys(files).length >= MAX_SHARE_FILES) {
      skipped++
      continue
    }
    try {
      let id = p.id
      if (!p.v2) {
        if (!opts.upgrade) {
          skipped++
          continue
        }
        id = (await opts.upgrade(p.id, p.alt)).toLowerCase()
        text = upgradeLinks(text, p.id, id)
      }
      // The stored size is the encrypted one, a little more than the picture: the limit holds either way.
      if ((await deps.size(id)) > MAX_SHARE_FILE_BYTES) {
        skipped++
        continue
      }
      files[id] = toB64(await deps.key(dek, id))
    } catch {
      skipped++
    }
  }
  return { body: text, files, skipped }
}
