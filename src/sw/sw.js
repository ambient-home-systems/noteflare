/*
 * NoteFlare service worker.
 *
 * - The app shell (HTML, JS, CSS, fonts, icons) is precached so NoteFlare opens offline.
 * - Page loads go to the network first: when the Cloudflare Access session has
 *   expired, the login redirect must reach the browser. The cached shell is used
 *   only when the network fails or is too slow.
 * - /api is never touched here. Notes are cached by the app itself, encrypted, in IndexedDB.
 * - A new version installs in the background and waits. The app asks the user to reload,
 *   then sends SKIP_WAITING, so a page never runs against assets from another version.
 * - Saving a large file where there's no save picker: the page sends the decrypted chunks here
 *   and this worker answers /__download/<id> with them as a stream (see src/lib/swDownload.ts).
 * - Reminder pushes carry nothing (see worker/push.ts): this worker shows "NoteFlare reminder", or,
 *   when the app is in front, tells it to check its reminders itself (it knows which note).
 *
 * The version and precache list are filled in at build time (see vite.config.ts).
 */
const VERSION = '__VERSION__'
const PRECACHE = __PRECACHE__
const CACHE = `noteflare-${VERSION}`
const SHELL = '/'
const NAV_TIMEOUT_MS = 3500

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      await Promise.all(
        PRECACHE.map(async (url) => {
          // `manual`: if Access answers with a login redirect, fail instead of caching the login page.
          const res = await fetch(url, { cache: 'reload', credentials: 'same-origin', redirect: 'manual' })
          if (!res.ok) throw new Error(`Precache failed for ${url}: ${res.status || res.type}`)
          await cache.put(url, res)
        }),
      )
      // The very first install takes over at once; updates wait for the user (see 'message').
      if (!self.registration.active) await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k.startsWith('noteflare-') && k !== CACHE).map((k) => caches.delete(k)))
      // Start the page request while the worker boots, so navigations aren't slowed down.
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => {})
      await self.clients.claim()
    })(),
  )
})

/** Downloads the page has announced and not yet started: id → the stream and what to call it. */
const downloads = new Map()

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
  if (event.data?.type === 'download' && event.ports[0]) announceDownload(event.data, event.ports[0])
})

function announceDownload({ id, name, size }, port) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return
  const stream = new ReadableStream(
    {
      start(controller) {
        port.onmessage = ({ data }) => {
          if (data === 'end') {
            controller.close()
            port.close()
          } else if (data === 'abort') {
            controller.error(new Error('The download was stopped'))
            port.close()
          } else if (data instanceof ArrayBuffer) controller.enqueue(new Uint8Array(data))
        }
      },
      // Ask the page for one chunk at a time, so neither side holds more than that.
      pull() {
        port.postMessage('pull')
      },
      cancel() {
        port.postMessage('cancel')
        port.close()
      },
    },
    { highWaterMark: 1 },
  )
  downloads.set(id, { stream, name: typeof name === 'string' ? name : 'download', size: Number.isSafeInteger(size) ? size : null })
  // Not started within a minute: forget it.
  setTimeout(() => downloads.delete(id), 60_000)
  port.postMessage('ready')
}

/** The stream for a download, once; a decrypted file is always a download, never shown in the app's origin. */
function startDownload(id) {
  const d = downloads.get(id)
  downloads.delete(id)
  if (!d) return new Response('Not found', { status: 404 })
  const ascii = d.name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  return new Response(d.stream, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(d.name)}`,
      ...(d.size !== null && { 'Content-Length': String(d.size) }),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  })
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/__download/')) {
    event.respondWith(startDownload(url.pathname.slice('/__download/'.length)))
    return
  }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/s/') || url.pathname.startsWith('/f/') || url.pathname.startsWith('/cdn-cgi/')) return

  if (req.mode === 'navigate') {
    event.respondWith(navigate(req, event.preloadResponse))
    return
  }
  event.respondWith(staticAsset(req, url))
})

async function navigate(req, preload) {
  const cache = await caches.open(CACHE)
  const network = Promise.resolve(preload)
    .then((res) => res || fetch(req))
    .then(async (res) => {
      // Only a real page refreshes the shell; redirects (Access login) pass straight through.
      if (res.ok && res.type === 'basic') void cache.put(SHELL, res.clone())
      // Server errors: the saved app still works with the copy of your notes on this device.
      if (res.status >= 500) return (await cache.match(SHELL)) ?? res
      return res
    })
  const timeout = new Promise((resolve) => setTimeout(resolve, NAV_TIMEOUT_MS, null))
  try {
    const res = await Promise.race([network, timeout])
    if (res) return res
    // Slow network: show the cached app now; the network response still refreshes the cache.
    return (await cache.match(SHELL)) ?? (await network)
  } catch {
    return (await cache.match(SHELL)) ?? Response.error()
  }
}

async function staticAsset(req, url) {
  const hit = await caches.match(req, { ignoreSearch: true })
  if (hit) return hit
  const res = await fetch(req)
  // Hashed build files never change, so they're safe to cache on first use. Never a page served in
  // a missing file's place (an older version's file after a deploy): it would fail every time after.
  if (res.ok && res.type === 'basic' && url.pathname.startsWith('/assets/') && !(res.headers.get('Content-Type') || '').startsWith('text/html')) {
    const cache = await caches.open(CACHE)
    void cache.put(req, res.clone())
  }
  return res
}

// ---------- Reminder notifications ----------
// A push has no payload: the server doesn't know which note is due. The app does, once it's open.

const REMINDERS_PATH = '/reminders'

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const front = windows.find((c) => c.visibilityState === 'visible' && c.focused)
      // The open app shows its own alert, naming the note.
      if (front) {
        front.postMessage({ type: 'reminder-push' })
        return
      }
      await self.registration.showNotification('NoteFlare reminder', {
        body: 'Open NoteFlare to see it',
        tag: 'noteflare-reminder',
        renotify: true,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const app = windows.find((c) => new URL(c.url).origin === self.location.origin)
      if (app) {
        // Focus it and let it show the Reminders view: navigating would reload it and lock the notes.
        await app.focus().catch(() => {})
        app.postMessage({ type: 'open-reminders' })
        return
      }
      await self.clients.openWindow(REMINDERS_PATH)
    })(),
  )
})
