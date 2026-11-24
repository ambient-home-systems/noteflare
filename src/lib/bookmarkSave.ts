/**
 * Saving a bookmark in the browser: asking the Worker what a page is, and keeping the site's icon
 * as an encrypted file. The icon the Worker fetched is drawn into a small PNG first (any image
 * type a browser shows, ICO and SVG included), so what is stored is a plain image the app can
 * always display, and nothing from the site ever runs: it's only ever drawn from a blob URL.
 */
import type { UnfurlResult } from '../../shared/types'
import type { SpaceTarget } from './keyring'
import { api } from './api'
import { blobCache } from './blobCache'
import { hostOf, isBookmark } from './bookmarks'
import { encryptBlob } from './crypto'
import type { Note } from './noteModel'

const ICON_SIZE = 64

/** What the Worker says about a page, or null when it can't tell (offline, blocked, the demo). */
export async function unfurlLink(url: string): Promise<UnfurlResult | null> {
  try {
    return await api.unfurl(url)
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
