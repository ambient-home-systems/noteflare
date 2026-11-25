import { LAUNCH_PARAMS, withoutLaunchParams } from './router'

/**
 * How NoteFlare was opened, beyond a plain visit:
 *
 * - `/?new`, `/?bookmark`            home-screen shortcuts "New note" and "New bookmark"
 * - `/?share_title=…&share_text=…`  something shared to NoteFlare (manifest share_target);
 *                                   a shared link becomes a bookmark, other text a note
 * - `/?bookmark=…&title=…&popup=1`  the bookmarklet (or an iOS Shortcut): save this link
 * - `.md` files                     opened with the installed app (manifest file_handlers)
 *
 * With `launch_handler: focus-existing`, an installed NoteFlare that's already open is
 * focused instead of reloaded (which would lock it again) and the launch arrives through
 * `window.launchQueue`. Elsewhere it arrives as URL parameters on a normal page load.
 * Actions wait here until the notebook is unlocked and ready to take them.
 */
export type LaunchAction =
  | { kind: 'new' }
  | { kind: 'share'; title: string; text: string }
  | { kind: 'files'; files: File[] }
  /** Save a link. `note` is text shared with it; `popup`: opened by the bookmarklet, close when done. */
  | { kind: 'bookmark'; url: string; title: string; note: string; popup: boolean }

interface LaunchParams {
  targetURL?: string
  files: readonly FileSystemHandle[]
}
interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void
}

const pending: LaunchAction[] = []
let consumer: ((a: LaunchAction) => void) | null = null
// A cold start can report the same launch twice (URL and launchQueue); handle it once.
let lastSearch = ''
let lastAt = 0

function deliver(a: LaunchAction) {
  if (consumer) consumer(a)
  else pending.push(a)
}

/** Reads a URL's launch parameters, if any. Exported for tests. */
export function parseLaunchURL(href: string): LaunchAction | null {
  const p = new URL(href, 'https://x.invalid').searchParams
  if (p.has('new')) return { kind: 'new' }
  // An empty `bookmark` (the home-screen shortcut) opens a blank one.
  const bookmark = (p.get('bookmark') ?? '').trim()
  if (p.has('bookmark')) return { kind: 'bookmark', url: bookmark, title: (p.get('title') ?? '').trim().slice(0, 300), note: '', popup: p.has('popup') }
  const title = (p.get('share_title') ?? '').trim()
  let text = (p.get('share_text') ?? '').trim()
  const url = (p.get('share_url') ?? '').trim()
  if (!title && !text && !url) return null
  // A shared link (or text that is only a link) is a bookmark; any other text shared with it is its note.
  const link = url || (/^https?:\/\/\S+$/i.test(text) ? text : '')
  if (link) {
    return { kind: 'bookmark', url: link, title: title.slice(0, 300), note: text === link ? '' : text.replace(link, '').trim(), popup: false }
  }
  // Many apps put the link inside the text already; don't add it twice.
  if (url && !text.includes(url)) text = text ? `${text}\n\n${url}` : url
  return { kind: 'share', title: title.slice(0, 300), text }
}

function fromURL(href: string) {
  const u = new URL(href, location.origin)
  if (!LAUNCH_PARAMS.some((k) => u.searchParams.has(k))) return
  if (u.search === lastSearch && Date.now() - lastAt < 5000) return
  lastSearch = u.search
  lastAt = Date.now()
  const action = parseLaunchURL(u.href)
  if (action) deliver(action)
}

export function setupLaunch() {
  fromURL(location.href)
  // Keep the address clean so a reload doesn't repeat the launch. The app's own parameters
  // (a folder, a label, a search: src/lib/router.ts) stay.
  if (location.search) history.replaceState(null, '', location.pathname + withoutLaunchParams(location.search) + location.hash)

  const queue = (window as { launchQueue?: LaunchQueue }).launchQueue
  queue?.setConsumer(async (params) => {
    const handles = params.files.filter((h): h is FileSystemFileHandle => h.kind === 'file')
    if (handles.length) {
      const files = await Promise.all(handles.map((h) => h.getFile()))
      deliver({ kind: 'files', files })
      return
    }
    if (params.targetURL) fromURL(params.targetURL)
  })
}

/** The notebook calls this once it's unlocked; queued launches are handed over right away. */
export function onLaunch(fn: (a: LaunchAction) => void) {
  consumer = fn
  for (const a of pending.splice(0)) fn(a)
  return () => {
    if (consumer === fn) consumer = null
  }
}
