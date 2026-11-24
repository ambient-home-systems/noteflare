/**
 * Encrypted attachments. A file is encrypted on this device, stored by the server as opaque
 * bytes, and referenced from a note as ordinary Markdown:
 *
 *   ![photo](/api/files/<id>)                  an image (or a short video), shown in the note
 *   [report.pdf (1.2 MB)](/api/files/<id>)     any other file, shown as a chip that downloads it
 *
 * Two formats live side by side. `/api/files/<id>` is format v2 (files.ts): chunked, under a
 * key of its own, up to MAX_UPLOAD_MB, used for every new upload. `/api/blobs/<id>` is format
 * v1: one piece under the data key, up to 10 MB; older attachments, and small things the app
 * makes itself (thumbnails, posters, bookmark icons), use it.
 *
 * A link may end with a fragment the server never sees; readers ignore keys they don't know:
 * - `w=<width>&h=<height>` (pixels) reserves the box before the image loads;
 * - `t=<id>` names a small version (v1 blob) made at upload: a thumbnail, or the still frame
 *   of an animated image or a video;
 * - `anim=1` marks an animated image and `video=1` a video, so a grid can show the still frame
 *   with a badge and play on hover without fetching the whole file first.
 *
 * Shown images and videos are decrypted in memory into local object URLs. Small ones are kept on
 * the device as ciphertext (`blobCache.ts`), so they show offline. A file is fetched and
 * decrypted only when its chip is clicked, and saved as it downloads. The feature is on only
 * when the deployment has an R2 bucket bound (see wrangler.jsonc).
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Paperclip, Play, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { ATTACHMENT_TYPES, DEFAULT_MAX_UPLOAD_BYTES, VIDEO_TYPES } from '../../shared/types'
import { api, ApiError } from './api'
import { blobCache, type BlobCache, type BlobKind } from './blobCache'
import { decryptBlob, encryptBlob, FileFormatError, type AttachmentFile as StoredFile } from './crypto'
import { downloadFile } from './exportNotes'
import { cleanFileName, loadFile, saveFile, uploadFile, type FileLoadDeps, type UploadGate, type UploadProgress } from './files'
import { withAnyKey, type SpaceTarget } from './keyring'
import { imageAlt } from './importMarkdown'
import { prefersReducedMotion } from './motion'
import { cn } from './utils'
import { useI18n } from '../i18n'
import { ImagePlaceholder, type ImageFailure } from '../components/ImagePlaceholder'
import { useFileShare } from '../components/FileShareDialog'

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const URL_RE = new RegExp(`/api/(blobs|files)/(${ID})(?:#([\\w=&.-]*))?`, 'gi')
const ID_RE = new RegExp(`^${ID}$`, 'i')
const EXACT_RE = new RegExp(`^/api/(blobs|files)/(${ID})(?:#([\\w=&.-]*))?$`, 'i')
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
}

/** Images and videos larger than this become a file to download instead of showing in the note. */
export const MAX_INLINE_BYTES = 50 * 1024 * 1024

/** Which attachment a link names, and in which format. */
export interface AttachmentRef {
  id: string
  /** Format v2: `/api/files/<id>`. */
  v2: boolean
}
export type Motion = 'anim' | 'video'

export function attachmentUrl(id: string, size?: { w: number; h: number }, thumbId?: string, opts: { v2?: boolean; motion?: Motion } = {}) {
  const fragment = [
    size && `w=${size.w}&h=${size.h}`,
    thumbId && `t=${thumbId}`,
    opts.motion === 'anim' && 'anim=1',
    opts.motion === 'video' && 'video=1',
  ]
    .filter(Boolean)
    .join('&')
  return `/api/${opts.v2 ? 'files' : 'blobs'}/${id}${fragment ? `#${fragment}` : ''}`
}
const parse = (src: unknown) => (typeof src === 'string' ? EXACT_RE.exec(src) : null)
const thumbIdIn = (fragment: string | undefined) => {
  const t = fragment ? new URLSearchParams(fragment).get('t') : null
  return t && ID_RE.test(t) ? t.toLowerCase() : null
}
/** The attachment `src` is exactly a link to, if any. */
export function attachmentRef(src: unknown): AttachmentRef | null {
  const m = parse(src)
  return m ? { id: m[2].toLowerCase(), v2: m[1].toLowerCase() === 'files' } : null
}
/** The id of the small version an attachment link names, if any. */
export const attachmentThumbId = (src: unknown) => thumbIdIn(parse(src)?.[3])
/** The pixel size recorded in an attachment link's fragment, if it has a valid one. */
export function attachmentSize(src: unknown): { w: number; h: number } | null {
  const fragment = parse(src)?.[3]
  if (!fragment) return null
  const params = new URLSearchParams(fragment)
  const dim = (key: string) => {
    const v = params.get(key)
    return v !== null && /^\d+$/.test(v) && +v >= 1 && +v <= 100000 ? +v : null
  }
  const w = dim('w')
  const h = dim('h')
  return w && h ? { w, h } : null
}
/** Whether a link is an animated image or a video. */
export function attachmentMotion(src: unknown): Motion | null {
  const fragment = parse(src)?.[3]
  if (!fragment) return null
  const params = new URLSearchParams(fragment)
  return params.has('video') ? 'video' : params.has('anim') ? 'anim' : null
}
/** The attachment id if `src` is exactly an attachment URL. */
export const attachmentIdOf = (src: unknown) => attachmentRef(src)?.id ?? null
/** Every attachment a note's Markdown refers to. */
export const attachmentIds = (body: string) => [...new Set(Array.from(body.matchAll(URL_RE), (m) => m[2].toLowerCase()))]
/** Every attachment a note's Markdown refers to, with its format. */
export function attachmentRefs(body: string): AttachmentRef[] {
  const seen = new Map<string, AttachmentRef>()
  for (const m of body.matchAll(URL_RE)) {
    const id = m[2].toLowerCase()
    if (!seen.has(id)) seen.set(id, { id, v2: m[1].toLowerCase() === 'files' })
  }
  return [...seen.values()]
}

/** Every stored object a note's Markdown keeps alive: its attachments and their small versions. */
export const attachmentBlobIds = (body: string) => [
  ...new Set(
    Array.from(body.matchAll(URL_RE)).flatMap((m) => {
      const thumb = thumbIdIn(m[3])
      return thumb ? [m[2].toLowerCase(), thumb] : [m[2].toLowerCase()]
    }),
  ),
]
/** Every stored object an item keeps alive: its attachments and their small versions, and a bookmark's icon, preview and saved copy. */
export const itemBlobIds = (n: { body: string; bookmark?: { favicon?: string; image?: string; copy?: string } }) => [
  ...attachmentBlobIds(n.body),
  ...[n.bookmark?.favicon, n.bookmark?.image, n.bookmark?.copy].filter((id): id is string => typeof id === 'string' && !!id),
]
/** The objects that notes being deleted forever used and no remaining note does. Arguments are note bodies. */
export function unusedAttachments(deleted: string[], remaining: string[]) {
  const used = new Set(remaining.flatMap(attachmentBlobIds))
  return [...new Set(deleted.flatMap(attachmentBlobIds))].filter((id) => !used.has(id))
}
/**
 * What a grid should load for an image link: its small version when it has one, else the
 * full image. `full` is always the attachment itself, the fallback for a small version that is gone.
 */
export function gridSource(src: unknown): { id: string; kind: BlobKind; full: string; fullV2: boolean } | null {
  const ref = attachmentRef(src)
  if (!ref) return null
  const thumb = attachmentThumbId(src)
  return thumb && thumb !== ref.id
    ? { id: thumb, kind: 'thumb', full: ref.id, fullV2: ref.v2 }
    : { id: ref.id, kind: 'full', full: ref.id, fullV2: ref.v2 }
}

type Attachment = { bytes: Uint8Array<ArrayBuffer>; type: string; file?: StoredFile }
const isImage = (type: string) => (ATTACHMENT_TYPES as readonly string[]).includes(type)
const isVideo = (type: string) => (VIDEO_TYPES as readonly string[]).includes(type)
/** The extension of a stored file's name, if it is a plain one. */
const extensionOf = (name: string | undefined) => (name ? /\.([a-z0-9]{1,10})$/i.exec(name)?.[1].toLowerCase() : undefined)
/** File name of an attachment inside an export. Built from the id, so a stored name can't choose the path. */
export const attachmentExportName = (id: string, a: Attachment) => `${id}.${extensionOf(a.file?.name) ?? EXTENSIONS[a.type] ?? 'bin'}`
/** The name an attachment is saved under: its own, without anything a file system could read as a path. */
export const attachmentDownloadName = (a: Attachment, fallback = '') => {
  const name = cleanFileName(a.file?.name, fallback)
  return extensionOf(name) || (a.file && !EXTENSIONS[a.type]) ? name : `${name}.${EXTENSIONS[a.type] ?? 'bin'}`
}
export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  const short = (v: number, digits: number) => (digits ? v.toFixed(digits).replace(/\.?0+$/, '') : String(Math.round(v)))
  if (n < 1024 * 1024 * 1024) return `${short(n / (1024 * 1024), 1)} MB`
  return `${short(n / (1024 * 1024 * 1024), 2)} GB`
}
/** Point attachment links at other locations, e.g. files inside an export. */
export const rewriteAttachments = (body: string, to: (id: string) => string | undefined) =>
  body.replace(URL_RE, (url, _format: string, id: string) => to(id.toLowerCase()) ?? url)

/** Point the links to a one-piece attachment at its chunked copy, keeping what the link's fragment says (size, small version, motion). */
export const upgradeLinks = (body: string, oldId: string, newId: string) =>
  body.replace(URL_RE, (url, format: string, id: string, fragment?: string) =>
    format.toLowerCase() === 'blobs' && id.toLowerCase() === oldId.toLowerCase() ? `/api/files/${newId}${fragment ? `#${fragment}` : ''}` : url,
  )

export class AttachmentError extends Error {
  constructor(public reason: 'size') {
    super(`Attachment rejected: ${reason}`)
  }
}

/** Decrypted media of this session, as object URLs. Cleared when the notebook locks. */
const urls = new Map<string, Promise<string>>()

/** A v2 file as an attachment: images and videos keep their type; anything else is a file with its name. */
function fromHeader(bytes: Uint8Array<ArrayBuffer>, header: { name?: string; type: string }): Attachment {
  const shown = isImage(header.type) || isVideo(header.type)
  return {
    bytes,
    type: shown ? header.type : 'application/octet-stream',
    ...((header.name !== undefined || !shown) && { file: { name: header.name ?? '', type: header.type } }),
  }
}

/** Download and decrypt an attachment of either format into memory. A copy already on this device is used first. */
export async function loadAttachment(dek: CryptoKey, ref: string | AttachmentRef): Promise<Attachment> {
  const { id, v2 } = typeof ref === 'string' ? { id: ref, v2: false } : ref
  if (v2) {
    const { bytes, header } = await loadFile(dek, id)
    return fromHeader(bytes, header)
  }
  const cached = await blobCache.get(id)
  if (cached) {
    try {
      return await withAnyKey(dek, (k) => decryptBlob(k, id, cached))
    } catch {
      await blobCache.delete([id])
    }
  }
  const blob = await api.getBlob(id)
  return withAnyKey(dek, (k) => decryptBlob(k, id, blob))
}

export type { ImageFailure }
export class ImageLoadError extends Error {
  constructor(public reason: ImageFailure) {
    super(`Image not loaded: ${reason}`)
  }
}

/** Why loading failed, in the terms the placeholder shows. */
function loadFailure(err: unknown, online: boolean): ImageLoadError {
  if (err instanceof ImageLoadError) return err
  if (err instanceof ApiError) {
    if (err.status === 404) return new ImageLoadError('deleted')
    if (err.status === 501 && (err.body as { error?: string } | null)?.error === 'attachments_disabled') return new ImageLoadError('disabled')
    return new ImageLoadError('network')
  }
  if (err instanceof TypeError) return new ImageLoadError(online ? 'network' : 'offline')
  return new ImageLoadError('undecryptable')
}

export interface ImageDeps {
  getBlob: (id: string) => Promise<Uint8Array>
  online: () => boolean
  cache?: Pick<BlobCache, 'get' | 'put' | 'delete'>
}

/**
 * Decrypt a v1 image from this device's cache, or download it and keep its ciphertext there.
 * A failure always throws an `ImageLoadError` that says why; `offline` means offline and
 * not on this device. Exported for tests.
 */
export async function loadImage(
  dek: CryptoKey,
  id: string,
  deps: ImageDeps = { getBlob: api.getBlob, online: () => navigator.onLine !== false },
  kind: BlobKind = 'full',
) {
  const cache = deps.cache ?? blobCache
  const open = async (blob: Uint8Array) => {
    let image: Attachment
    try {
      image = await withAnyKey(dek, (k) => decryptBlob(k, id, blob))
    } catch {
      throw new ImageLoadError('undecryptable')
    }
    // Only image types are ever shown; anything else in a blob is treated as unreadable.
    if (!isImage(image.type)) throw new ImageLoadError('undecryptable')
    return image
  }
  const cached = await cache.get(id)
  if (cached) {
    try {
      return await open(cached)
    } catch {
      await cache.delete([id]) // a damaged copy: get it again
    }
  }
  let blob: Uint8Array
  try {
    blob = await deps.getBlob(id)
  } catch (err) {
    throw loadFailure(err, deps.online())
  }
  const image = await open(blob)
  await cache.put(id, blob, kind) // only what decrypted, and only as ciphertext
  return image
}

/** Decrypt a v2 image or video for showing. Failures are `ImageLoadError`s, as for `loadImage`. Exported for tests. */
export async function loadMedia(dek: CryptoKey, id: string, deps?: FileLoadDeps & { online?: () => boolean }): Promise<Attachment> {
  let media: Attachment
  try {
    const { bytes, header } = await loadFile(dek, id, deps)
    media = fromHeader(bytes, header)
  } catch (err) {
    throw loadFailure(err, deps?.online?.() ?? navigator.onLine !== false)
  }
  if (!isImage(media.type) && !isVideo(media.type)) throw new ImageLoadError('undecryptable')
  return media
}

/** The image a grid shows for an image link: its small version, or the full image when there is none or it can't be loaded. */
export async function loadGridImage(dek: CryptoKey, src: string, deps?: ImageDeps) {
  const source = gridSource(src)
  if (!source) throw new ImageLoadError('deleted')
  if (source.kind === 'thumb') {
    try {
      return await loadImage(dek, source.id, deps, 'thumb')
    } catch {
      /* fall back to the full image */
    }
  }
  if (source.fullV2) return loadMedia(dek, source.full)
  return loadImage(dek, source.full, deps, 'full')
}

function mediaUrl(dek: CryptoKey, ref: AttachmentRef): Promise<string> {
  let url = urls.get(ref.id)
  if (!url) {
    url = (ref.v2 ? loadMedia(dek, ref.id) : loadImage(dek, ref.id)).then((m) => URL.createObjectURL(new Blob([m.bytes], { type: m.type })))
    urls.set(ref.id, url)
    url.catch(() => urls.delete(ref.id)) // let a later render try again
  }
  return url
}

/** Object URL of an attachment link's image or video, decrypted. */
export const mediaObjectUrl = (dek: CryptoKey, src: string) => {
  const ref = attachmentRef(src)
  return ref ? mediaUrl(dek, ref) : Promise.reject(new ImageLoadError('deleted'))
}

/**
 * Object URL of what a grid shows for an image link: its small version, or the full image when
 * there is none or it can't be loaded. A video has no still without its small version.
 */
export function gridObjectUrl(dek: CryptoKey, src: string): Promise<string> {
  const source = gridSource(src)
  if (!source) return Promise.reject(new ImageLoadError('deleted'))
  const full = () =>
    attachmentMotion(src) === 'video' ? Promise.reject(new ImageLoadError('deleted')) : mediaUrl(dek, { id: source.full, v2: source.fullV2 })
  if (source.kind === 'full') return full()
  let url = urls.get(source.id)
  if (!url) {
    url = loadImage(dek, source.id, undefined, 'thumb')
      .then((image) => URL.createObjectURL(new Blob([image.bytes], { type: image.type })))
      .catch(full)
    urls.set(source.id, url)
    url.catch(() => urls.delete(source.id))
  }
  return url
}

export function clearAttachments() {
  for (const url of urls.values()) void url.then((u) => URL.revokeObjectURL(u)).catch(() => {})
  urls.clear()
}

// ---------------------------------------------------------------- upload

/** Longest side of a thumbnail, in pixels. */
export const THUMBNAIL_SIDE = 400
/** Longest side of the still frame of a video, in pixels: it stands in for the video until it plays. */
export const POSTER_SIDE = 960
/** How much of the start of a file is read to tell whether an image moves. */
const SNIFF_BYTES = 8 * 1024 * 1024

/** True when GIF bytes hold more than one frame. */
function isAnimatedGif(bytes: Uint8Array) {
  let frames = 0
  // Each frame starts with a graphic control extension: 21 F9 04, four bytes, 00.
  for (let i = 0; i + 8 < bytes.length; i++) {
    if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04 && bytes[i + 7] === 0x00 && ++frames > 1) return true
  }
  return false
}

/** True for an APNG: an `acTL` chunk comes before the first image data. */
function isApng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 8; at + 8 <= bytes.length; ) {
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    if (type === 'acTL') return true
    if (type === 'IDAT' || type === 'IEND') return false
    at += 12 + view.getUint32(at)
  }
  return false
}

/** True for an animated WebP: the extended header (`VP8X`) has its animation flag set. */
function isAnimatedWebp(bytes: Uint8Array) {
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  return bytes.length > 20 && tag(0) === 'RIFF' && tag(8) === 'WEBP' && tag(12) === 'VP8X' && (bytes[20] & 0x02) !== 0
}

/**
 * True for an AVIF image sequence: its `ftyp` box names the `avis` brand, as the major brand or a
 * compatible one. A still AVIF says `avif` only.
 */
function isAnimatedAvif(bytes: Uint8Array) {
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (bytes.length < 16 || tag(4) !== 'ftyp') return false
  const size = Math.min(bytes.length, ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0)
  if (tag(8) === 'avis') return true
  // After the major brand (8) and its version (12): the compatible brands, four bytes each.
  for (let at = 16; at + 4 <= size; at += 4) if (tag(at) === 'avis') return true
  return false
}

/** Whether the start of an image file shows it has more than one frame. Exported for tests. */
export function isAnimatedImage(type: string, head: Uint8Array) {
  if (type === 'image/gif') return isAnimatedGif(head)
  if (type === 'image/png') return isApng(head)
  if (type === 'image/webp') return isAnimatedWebp(head)
  if (type === 'image/avif') return isAnimatedAvif(head)
  return false
}

export interface MediaInfo {
  /** Pixel size, when the browser can tell. */
  size?: { w: number; h: number }
  /** A small version: a thumbnail, or the still frame of something that moves. */
  thumb?: { bytes: Uint8Array; type: string }
  /** An image with more than one frame. */
  animated?: boolean
}

/** Draw a picture into a WebP (or JPEG, where the browser can't write WebP) no larger than `side` on its longest side. */
export async function still(source: CanvasImageSource, w: number, h: number, side: number): Promise<{ bytes: Uint8Array; type: string } | undefined> {
  const longest = Math.max(w, h)
  const scale = Math.min(1, side / longest)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.8))
  let out = await encode('image/webp')
  if (out?.type !== 'image/webp') {
    // This browser can't write WebP: JPEG, on white where the picture is transparent.
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    out = await encode('image/jpeg')
  }
  return out && isImage(out.type) ? { bytes: new Uint8Array(await out.arrayBuffer()), type: out.type } : undefined
}

/** Measure an image and make its thumbnail, or the still frame of an animated one. Never throws. */
async function inspectImage(file: File): Promise<MediaInfo> {
  const animated = isAnimatedImage(file.type, new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer().catch(() => new ArrayBuffer(0))))
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return { animated }
  }
  const size = { w: bitmap.width, h: bitmap.height }
  try {
    // A still image that is already small needs no thumbnail; a moving one always gets a still frame.
    if (!animated && Math.max(size.w, size.h) <= THUMBNAIL_SIDE) return { size }
    const thumb = await still(bitmap, size.w, size.h, THUMBNAIL_SIDE)
    if (!thumb || (!animated && thumb.bytes.length >= file.size)) return { size, animated }
    return { size, thumb, animated }
  } catch {
    return { size, animated }
  } finally {
    bitmap.close()
  }
}

/** Measure a video and take a still frame from its start. Without a size, the browser can't play it. Never throws. */
async function inspectVideo(file: File): Promise<MediaInfo> {
  const src = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const once = (event: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), 10_000)
      video.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true })
      video.addEventListener('error', () => (clearTimeout(timer), reject(new Error('unplayable'))), { once: true })
    })
  try {
    video.src = src
    await once('loadeddata')
    const size = { w: video.videoWidth, h: video.videoHeight }
    if (!size.w || !size.h) return {}
    // A little way in: the very first frame is often black.
    video.currentTime = Math.min(0.5, (video.duration || 0) / 3)
    await once('seeked').catch(() => {})
    const thumb = await still(video, size.w, size.h, POSTER_SIDE).catch(() => undefined)
    return { size, thumb }
  } catch {
    return {}
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(src)
  }
}

export interface UploadDeps {
  putBlob: typeof api.putBlob
  deleteBlob: (id: string) => Promise<void>
  inspect: (file: File, kind: 'image' | 'video') => Promise<MediaInfo>
  upload: typeof uploadFile
  cache: Pick<BlobCache, 'put' | 'delete'>
}

/**
 * Encrypt and upload a file; returns the Markdown that shows it. Images and videos up to
 * MAX_INLINE_BYTES go inline; everything else becomes a link that downloads the file.
 * An image gets a thumbnail, and an animated image or a video a still frame, encrypted and
 * uploaded as a small blob of its own and named in the link (`t=`); one that can't be made
 * or stored never fails the upload. Aborting `signal` cancels the upload and throws an
 * AbortError; anything that may have reached the server is deleted.
 */
export async function uploadAttachment(
  dek: CryptoKey,
  file: File,
  opts?: {
    onProgress?: (fraction: number) => void
    signal?: AbortSignal
    maxBytes?: number
    space?: SpaceTarget
    /** Pause between parts; finish an upload cut off earlier; hear where it has got to. See uploadFile. */
    gate?: UploadGate
    resume?: UploadProgress
    onSaved?: (progress: UploadProgress) => void
  },
  deps: Partial<UploadDeps> = {},
): Promise<string> {
  const {
    putBlob = api.putBlob,
    deleteBlob = api.deleteBlob,
    inspect = (f: File, kind: 'image' | 'video') => (kind === 'image' ? inspectImage(f) : inspectVideo(f)),
    upload = uploadFile,
    cache = blobCache,
  } = deps
  if (file.size > (opts?.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES)) throw new AttachmentError('size')
  const label = (text: string) => text.replace(/[[\]\n\r]/g, ' ').trim()
  const media = isImage(file.type) ? 'image' : isVideo(file.type) ? 'video' : null
  // Measured first: it decides how the file is shown, and it never fails the upload.
  const info: MediaInfo = media && file.size <= MAX_INLINE_BYTES ? await inspect(file, media).catch((): MediaInfo => ({})) : {}
  // A video this browser can't read (no size) is still kept, as a file to download.
  const inline = !!media && file.size <= MAX_INLINE_BYTES && (media === 'image' || !!info.size)
  const aborted = () => new DOMException('Aborted', 'AbortError')
  const remove = (blobId: string) => void deleteBlob(blobId).catch(() => {})

  const space = opts?.space
  const { id } = await upload(dek, file, {
    name: file.name,
    type: file.type || 'application/octet-stream',
    onProgress: opts?.onProgress,
    signal: opts?.signal,
    space,
    gate: opts?.gate,
    resume: opts?.resume,
    onSaved: opts?.onSaved,
  })
  if (!inline) return `[${label(file.name) || 'file'} (${formatBytes(file.size)})](${attachmentUrl(id, undefined, undefined, { v2: true })})`

  let thumbId: string | undefined
  if (info.thumb) {
    const candidate = crypto.randomUUID()
    try {
      // In a shared notebook the small version is the notebook's too, under its key.
      const small = await encryptBlob(space?.key ?? dek, candidate, info.thumb.bytes, info.thumb.type)
      await putBlob(candidate, small, opts?.signal || space ? { signal: opts?.signal, space: space?.id } : undefined)
      await cache.put(candidate, small, 'thumb')
      thumbId = candidate
    } catch {
      remove(candidate) // it may have reached the server; the link goes without it
    }
    if (opts?.signal?.aborted) {
      remove(id)
      remove(candidate)
      void cache.delete([candidate, id])
      throw aborted()
    }
  }
  urls.set(id, Promise.resolve(URL.createObjectURL(file))) // no need to download what we just sent
  const motion: Motion | undefined = media === 'video' ? 'video' : info.animated ? 'anim' : undefined
  return `![${imageAlt(file.name)}](${attachmentUrl(id, info.size, thumbId, { v2: true, motion })})`
}

/**
 * A one-piece (format v1) attachment again in the chunked format, which can be shared by link:
 * decrypted here and uploaded as a new file with its name and type. Returns the new file's id;
 * the original is left as it is.
 */
export async function upgradeAttachment(dek: CryptoKey, id: string, name: string, deps: { load?: typeof loadAttachment; upload?: typeof uploadFile } = {}): Promise<string> {
  const { load = loadAttachment, upload = uploadFile } = deps
  const a = await load(dek, id)
  const type = a.file?.type || a.type
  const file = new File([a.bytes], a.file?.name || name || id, { type })
  const { id: upgraded } = await upload(dek, file, { name: file.name, type })
  return upgraded
}

/**
 * Copy a note's attachments into another notebook's storage: a shared notebook's (`space`), or
 * yours when it's undefined. Each is decrypted and uploaded again under the other key, with new
 * small versions. Returns the body with its links pointing at the copies; the originals stay
 * with the note they came from. Throws if one can't be copied (nothing half-moved is saved).
 */
export async function copyAttachments(dek: CryptoKey, body: string, space: SpaceTarget | undefined, maxBytes?: number): Promise<string> {
  const links = new Map<string, string>()
  for (const ref of attachmentRefs(body)) {
    const a = await loadAttachment(dek, ref)
    const file = new File([a.bytes], a.file?.name || ref.id, { type: a.file?.type || a.type })
    const markdown = await uploadAttachment(dek, file, { space, maxBytes })
    const url = /\]\(([^()\s]+)\)$/.exec(markdown)?.[1]
    if (!url) throw new Error('No link for the copy')
    links.set(ref.id, url)
  }
  return rewriteAttachments(body, (id) => links.get(id))
}

/** Best-effort removal of attachments that no note refers to any more, from the server and this device. Either format. */
export function deleteAttachments(ids: string[], deps: { deleteBlob: (id: string) => Promise<void>; cache: Pick<BlobCache, 'delete'> } = { deleteBlob: api.deleteBlob, cache: blobCache }) {
  void deps.cache.delete(ids)
  for (const id of ids) {
    void deps.deleteBlob(id).catch(() => {})
    void urls.get(id)?.then((u) => URL.revokeObjectURL(u)).catch(() => {})
    urls.delete(id)
  }
}

// ---------------------------------------------------------------- React

export interface AttachmentsState {
  /** In a shared notebook: uploads are the notebook's, under its key. */
  space?: SpaceTarget
  dek: CryptoKey
  /** False when the deployment has no attachment storage: existing links still render if they can. */
  enabled: boolean
  /** Largest file the deployment takes, before encryption. */
  maxBytes: number
}

export const AttachmentsContext = createContext<AttachmentsState | null>(null)
export const useAttachments = () => useContext(AttachmentsContext)

/** Load something for display and say why it failed; tries again when the connection comes back. */
function useLoaded(load: (() => Promise<string>) | null, deps: unknown[]) {
  const [state, setState] = useState<{ url?: string; failure?: ImageFailure }>({})
  const [attempt, setAttempt] = useState(0)
  const retry = () => setAttempt((n) => n + 1)
  useEffect(() => {
    if (!load) return
    let live = true
    setState({})
    load().then(
      (url) => live && setState({ url }),
      (err) => live && setState({ failure: err instanceof ImageLoadError ? err.reason : 'network' }),
    )
    return () => {
      live = false
    }
  }, [...deps, attempt, !!load]) // eslint-disable-line react-hooks/exhaustive-deps
  // Offline: load again as soon as the connection is back.
  const offline = state.failure === 'offline'
  useEffect(() => {
    if (!offline) return
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [offline])
  return { ...state, retry }
}

/** An image attachment, shown whole. `overlay` (a share button) sits on top of it once it's shown. */
export function AttachmentImage({ id, v2 = false, alt, width, height, overlay }: { id: string; v2?: boolean; alt?: string; width?: number; height?: number; overlay?: ReactNode }) {
  const dek = useAttachments()?.dek
  const { url, failure, retry } = useLoaded(dek ? () => mediaUrl(dek, { id, v2 }) : null, [dek, id, v2])
  if (!dek) return <ImagePlaceholder state="undecryptable" alt={alt} width={width} height={height} />
  if (url) {
    const img = <img src={url} alt={alt ?? ''} draggable={false} width={width} height={height} />
    return overlay ? (
      <span className="group/media relative inline-block max-w-full align-bottom">
        {img}
        {overlay}
      </span>
    ) : (
      img
    )
  }
  return <ImagePlaceholder state={failure ?? 'loading'} alt={alt} width={width} height={height} onRetry={retry} />
}

/** Share an image in a note by link, from a button on its corner (shown on hover, always on touch screens). */
function ShareMediaButton({ id, name, v1 }: { id: string; name?: string; v1: boolean }) {
  const { t } = useI18n()
  const share = useFileShare()
  if (!share) return null
  return (
    <button
      type="button"
      aria-label={t('fs.shareImage')}
      title={t('fs.shareImage')}
      onClick={(e) => {
        e.stopPropagation()
        share({ id, name: name || t('fs.image'), v1 })
      }}
      className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-black/60 text-white opacity-0 backdrop-blur-sm transition-opacity outline-none group-hover/media:opacity-100 focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-white/70 [@media(hover:none)]:opacity-100"
    >
      <Share2 className="size-4" aria-hidden />
    </button>
  )
}

/**
 * An attachment inside rendered Markdown: an image, an animated image or a short video.
 * `preview` (a card on the board, a grid): something that moves shows its still frame with a
 * badge and plays while the pointer is over it. In a note it plays on its own, unless the
 * system asks for reduced motion; then it waits for a click.
 */
export function AttachmentMedia({ src, alt, preview = false, shareable = false }: { src: string; alt?: string; preview?: boolean; shareable?: boolean }) {
  const ref = attachmentRef(src)
  const size = attachmentSize(src)
  const motion = attachmentMotion(src)
  if (!ref) return null
  // In a note (not on a card), an image can be shared by link, like a file.
  const overlay = shareable && !preview ? <ShareMediaButton id={ref.id} name={alt} v1={!ref.v2} /> : undefined
  if (!motion) return <AttachmentImage id={ref.id} v2={ref.v2} alt={alt} width={size?.w} height={size?.h} overlay={overlay} />
  return <MovingMedia src={src} motion={motion} alt={alt} size={size} preview={preview} overlay={overlay} />
}

function MovingMedia({
  src,
  motion,
  alt,
  size,
  preview,
  overlay,
}: {
  src: string
  motion: Motion
  alt?: string
  size: { w: number; h: number } | null
  preview: boolean
  overlay?: ReactNode
}) {
  const { t } = useI18n()
  const dek = useAttachments()?.dek
  const [playing, setPlaying] = useState(() => !preview && !prefersReducedMotion())
  const still = useLoaded(dek && attachmentThumbId(src) ? () => gridObjectUrl(dek, src) : null, [dek, src])
  const full = useLoaded(dek && playing ? () => mediaObjectUrl(dek, src) : null, [dek, src, playing])
  const box = { aspectRatio: `${size?.w ?? 16} / ${size?.h ?? 9}`, width: `min(100%, ${size ? `${size.w}px` : '32rem'})` }
  const hover = preview ? { onPointerEnter: () => setPlaying(true), onPointerLeave: () => setPlaying(false) } : {}
  const picture = playing && full.url ? full.url : still.url
  const failure = full.failure ?? (!still.url && !attachmentThumbId(src) && !playing ? undefined : still.failure)

  if (!dek) return <ImagePlaceholder state="undecryptable" alt={alt} width={size?.w} height={size?.h} />
  return (
    <span data-media className="group/media relative block overflow-hidden rounded-md bg-foreground/[0.07]" style={box} {...hover}>
      {motion === 'video' && playing && full.url ? (
        <video
          src={full.url}
          poster={still.url}
          muted
          loop
          playsInline
          autoPlay
          controls={!preview}
          aria-label={alt}
          className="absolute inset-0 size-full object-contain"
          onClick={(e) => e.stopPropagation()}
        />
      ) : picture ? (
        <img src={picture} alt={alt ?? ''} draggable={false} className="absolute inset-0 size-full object-contain" />
      ) : (
        <ImagePlaceholder fill state={failure ?? 'loading'} alt={alt} onRetry={() => (full.retry(), still.retry())} />
      )}
      {!(playing && full.url) && (
        <button
          type="button"
          // On a card a click opens the note; the badge only says what this is.
          tabIndex={preview ? -1 : 0}
          aria-label={motion === 'video' ? t('att.playVideo') : t('att.playAnimation')}
          onClick={(e) => {
            if (preview) return
            e.stopPropagation()
            setPlaying(true)
          }}
          className={cn(
            'absolute bottom-2 left-2 flex h-6 items-center gap-1 rounded-full bg-black/60 px-2 text-[11px] font-semibold tracking-wide text-white backdrop-blur-sm',
            preview && 'pointer-events-none',
          )}
        >
          {motion === 'video' ? <Play className="size-3 fill-current" aria-hidden /> : 'GIF'}
        </button>
      )}
      {motion === 'anim' && playing && full.url && !preview && (
        <button
          type="button"
          aria-label={t('att.pause')}
          onClick={(e) => (e.stopPropagation(), setPlaying(false))}
          className="absolute inset-0 cursor-pointer"
        />
      )}
      {overlay}
    </span>
  )
}

/** The plain text of a link's rendered children (its name and size). */
const textOf = (node: ReactNode): string =>
  typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(textOf).join('') : ''

/**
 * Download, decrypt and save a file attachment. `label` names it when the file carries no name.
 * A v2 file is decrypted as it arrives. Throws when it can't be loaded; false when the user
 * cancelled the save dialog.
 */
export async function downloadAttachment(dek: CryptoKey, ref: string | AttachmentRef, label: string, onProgress?: (f: number) => void): Promise<boolean> {
  const fallback = label.replace(/\s*\([^()]*\)\s*$/, '')
  const r = typeof ref === 'string' ? { id: ref, v2: false } : ref
  if (r.v2) return saveFile(dek, r.id, fallback, { onProgress })
  const file = await loadAttachment(dek, r)
  // Always saved as a download with a neutral type: a decrypted file never opens inside the app's origin.
  downloadFile(attachmentDownloadName(file, fallback), file.bytes, 'application/octet-stream')
  return true
}

/**
 * A file attachment inside rendered Markdown: a chip showing the link's text (name and size).
 * Clicking it downloads, decrypts and saves the file under the name stored inside it.
 */
export function AttachmentFile({ id, v2 = false, shareable = false, children }: { id: string; v2?: boolean; shareable?: boolean; children?: ReactNode }) {
  const { t } = useI18n()
  const dek = useAttachments()?.dek
  const share = useFileShare()
  const [progress, setProgress] = useState<number | null>(null)

  const download = async (label: string) => {
    if (!dek || progress !== null) return
    setProgress(0)
    try {
      await downloadAttachment(dek, { id, v2 }, label, (f) => setProgress(f))
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) toast.error(t('att.downloadFailed'))
    } finally {
      setProgress(null)
    }
  }

  const chip = (
    <button
      type="button"
      className="relative inline-flex max-w-full items-center gap-1.5 overflow-hidden rounded-md bg-foreground/[0.07] px-2 py-1 align-middle text-sm hover:bg-foreground/[0.12] disabled:opacity-60"
      title={t('att.download')}
      disabled={!dek}
      aria-busy={progress !== null}
      onClick={(e) => {
        e.stopPropagation()
        void download(e.currentTarget.textContent ?? '')
      }}
    >
      <Paperclip className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{children}</span>
      {progress !== null && (
        <span className="absolute inset-x-0 bottom-0 h-0.5 bg-foreground/10" role="progressbar" aria-label={t('att.downloading')} aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span className="block h-full bg-primary transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      )}
    </button>
  )
  // In a note (not on a card), a file can be shared by link (an older one-piece one is converted first).
  if (!(shareable && share)) return chip
  return (
    <span className="inline-flex max-w-full items-center gap-0.5 align-middle">
      {chip}
      <button
        type="button"
        className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
        aria-label={t('fs.share')}
        title={t('fs.share')}
        onClick={(e) => {
          e.stopPropagation()
          share({ id, name: textOf(children).replace(/\s*\([^()]*\)\s*$/, ''), v1: !v2 })
        }}
      >
        <Share2 className="size-3.5" aria-hidden />
      </button>
    </span>
  )
}

export { FileFormatError }
