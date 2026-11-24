/**
 * Saving a bookmark in the browser: asking the Worker what a page is, and keeping the site's icon
 * as an encrypted file. The icon the Worker fetched is drawn into a small PNG first (any image
 * type a browser shows, ICO and SVG included), so what is stored is a plain image the app can
 * always display, and nothing from the site ever runs: it's only ever drawn from a blob URL.
 */
import type { UnfurlResult } from '../../shared/types'
import type { SpaceTarget } from './keyring'
import { api } from './api'
import { loadAttachment, still } from './attachments'
import { blobCache } from './blobCache'
import { hostOf, isBookmark } from './bookmarks'
import { encryptBlob, type BookmarkFields } from './crypto'
import type { Note } from './noteModel'
import { readableCopy } from './pageCopy'

const ICON_SIZE = 64

/** What the Worker says about a page, or null when it can't tell (offline, blocked, the demo). */
export async function unfurlLink(url: string, opts?: { image?: boolean }): Promise<UnfurlResult | null> {
  try {
    return await api.unfurl(url, opts)
  } catch {
    return null
  }
}

/** The icon of a bookmark already saved for this site, to share instead of storing another copy. */
export function knownIcon(url: string, items: Iterable<Note>): string | undefined {
  const host = hostOf(url)
  for (const n of items) if (isBookmark(n) && !n.trashedAt && n.bookmark?.favicon && hostOf(n.bookmark.url) === host) return n.bookmark.favicon
  return undefined
}

/** The icon as a 64-pixel PNG, or null when the browser can't draw it. Exported for tests. */
export async function iconToPng(icon: NonNullable<UnfurlResult['icon']>): Promise<Uint8Array<ArrayBuffer> | null> {
  const bytes = Uint8Array.from(atob(icon.data), (c) => c.charCodeAt(0))
  const src = URL.createObjectURL(new Blob([bytes], { type: icon.type }))
  try {
    const img = new Image()
    img.src = src
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ICON_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, ICON_SIZE, ICON_SIZE)
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    return png ? new Uint8Array(await png.arrayBuffer()) : null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(src)
  }
}

/** Encrypt and store a site's icon; returns its id, or undefined when it couldn't be kept. Never throws. */
export async function storeIcon(dek: CryptoKey, icon: UnfurlResult['icon'], space?: SpaceTarget): Promise<string | undefined> {
  if (!icon) return undefined
  try {
    const png = await iconToPng(icon)
    if (!png) return undefined
    const id = crypto.randomUUID()
    // In a shared notebook the icon is the notebook's, under its key, so everyone in it sees it.
    const blob = await encryptBlob(space?.key ?? dek, id, png, 'image/png')
    await api.putBlob(id, blob, space ? { space: space.id } : undefined)
    await blobCache.put(id, blob, 'thumb') // small, and shown in every list: always kept on the device
    return id
  } catch {
    return undefined
  }
}

/** Longest side of a bookmark's preview image as kept. */
const PREVIEW_SIDE = 800

/** Keep a page's preview image: a smaller WebP (or JPEG) copy, encrypted. Its id, or undefined. Never throws. */
export async function storePreview(dek: CryptoKey, image: UnfurlResult['image'], space?: SpaceTarget): Promise<string | undefined> {
  if (!image) return undefined
  try {
    const bytes = Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: image.type }))
    const small = await still(bitmap, bitmap.width, bitmap.height, PREVIEW_SIDE)
    bitmap.close()
    if (!small) return undefined
    const id = crypto.randomUUID()
    const blob = await encryptBlob(space?.key ?? dek, id, small.bytes, small.type)
    await api.putBlob(id, blob, space ? { space: space.id } : undefined)
    await blobCache.put(id, blob, 'thumb')
    return id
  } catch {
    return undefined
  }
}

export type CopyResult = { id: string; savedAt: number } | 'not_a_page'

/**
 * Save a copy of a page: the Worker fetches it, and what is kept is a cleaned-up version (text,
 * headings, lists, tables and links; no scripts, styles or pictures), encrypted like an attachment.
 * Throws when the page can't be fetched or stored.
 */
export async function savePageCopy(dek: CryptoKey, url: string, space?: SpaceTarget): Promise<CopyResult> {
  const page = await api.unfurl(url, { page: true })
  if (!page.page) return 'not_a_page'
  const savedAt = Date.now()
  const html = readableCopy(page.page, page.url, page.title)
  const id = crypto.randomUUID()
  const blob = await encryptBlob(space?.key ?? dek, id, new TextEncoder().encode(html), 'text/html')
  await api.putBlob(id, blob, space ? { space: space.id } : undefined)
  return { id, savedAt }
}

/** A saved copy as HTML, to show in a sandboxed frame. */
export async function loadPageCopy(dek: CryptoKey, id: string): Promise<string> {
  const a = await loadAttachment(dek, id)
  return new TextDecoder().decode(a.bytes)
}

const BOOKMARK_FILES = ['favicon', 'image', 'copy'] as const

/** Whether a bookmark has an icon, preview or saved copy stored with it. */
export const hasBookmarkFiles = (b: BookmarkFields | undefined) => !!b && BOOKMARK_FILES.some((k) => typeof b[k] === 'string' && !!b[k])

/**
 * A bookmark's icon, preview and saved copy, copied for another notebook: decrypted and stored
 * again under its key (`space`), or yours when it's undefined. One that can't be read is left
 * off rather than holding up the move; one that can't be stored throws, so nothing half-moved
 * is saved.
 */
export async function copyBookmarkFiles(
  dek: CryptoKey,
  b: BookmarkFields,
  space: SpaceTarget | undefined,
  deps: { load: typeof loadAttachment; putBlob: typeof api.putBlob } = { load: loadAttachment, putBlob: api.putBlob },
): Promise<BookmarkFields> {
  const out: BookmarkFields = { ...b }
  for (const key of BOOKMARK_FILES) {
    const id = b[key]
    if (typeof id !== 'string' || !id) continue
    let file: Awaited<ReturnType<typeof loadAttachment>>
    try {
      file = await deps.load(dek, id)
    } catch {
      delete out[key]
      continue
    }
    const copy = crypto.randomUUID()
    await deps.putBlob(copy, await encryptBlob(space?.key ?? dek, copy, file.bytes, file.type), space ? { space: space.id } : undefined)
    out[key] = copy
  }
  return out
}
