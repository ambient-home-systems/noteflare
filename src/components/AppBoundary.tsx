import { Component, type ReactNode } from 'react'

/**
 * The last line under the app: whatever fails while drawing (most often, after a deploy, a file of the
 * version this page was loaded with that's no longer on the server), the page never goes blank.
 * A file that failed to load reloads the page once, to the new version; after that, or for any other
 * failure, it says what happened and offers Reload. Notes are safe: they're on the server and in this
 * device's encrypted copy.
 */
const RELOADED = 'noteflare:reloaded-after-error'

export const isLoadError = (err: unknown) =>
  err instanceof Error &&
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk|Unable to preload CSS|not a valid JavaScript MIME type|MIME type/i.test(err.message)

export class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error(error)
    if (!isLoadError(error)) return
    // Once a minute at most, so a file that's really missing doesn't reload forever.
    let last = 0
    try {
      last = Number(sessionStorage.getItem(RELOADED)) || 0
      if (Date.now() - last > 60_000) {
        sessionStorage.setItem(RELOADED, String(Date.now()))
        location.reload()
      }
    } catch {
      /* no storage: show the message */
    }
  }

  render() {
    if (!this.state.failed) return this.props.children
    // Plain English, no app strings: the strings themselves may be what failed to load.
    return (
      <main className="grid min-h-dvh place-items-center px-6 text-center">
        <div className="grid max-w-md justify-items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight">NoteFlare needs a reload</h1>
          <p className="text-muted-foreground">
            Part of the app couldn't load, often because a new version was just installed. Your notes are safe.
          </p>
          <button type="button" className="mt-2 rounded-control bg-primary px-4 py-2 font-medium text-primary-foreground" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </main>
    )
  }
}
