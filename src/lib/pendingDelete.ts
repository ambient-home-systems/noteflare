/**
 * "Delete forever" with Undo: the note leaves the trash at once, but nothing is deleted until the
 * Undo toast has gone (8 s). Undo within that time puts it back untouched; its attachments were
 * never touched, and no request reached the server. When the page is hidden or closed first, the
 * deletes are sent then, so a closed tab doesn't keep a note the person deleted.
 *
 * Pure apart from timers and the page events it's given, so it's tested with fake timers
 * (tests/pendingDelete.test.ts).
 */

export const UNDO_DELETE_MS = 8_000

type Run = () => void | Promise<unknown>

interface Target {
  addEventListener(type: string, fn: () => void): void
  removeEventListener(type: string, fn: () => void): void
}

export class PendingDeletes {
  private pending = new Map<string, { run: Run; timer: ReturnType<typeof setTimeout> }>()
  private listeners = new Set<() => void>()
  private ids: ReadonlySet<string> = new Set()

  constructor(
    private readonly ms = UNDO_DELETE_MS,
    private readonly win: Target | null = typeof window !== 'undefined' ? window : null,
    private readonly doc: (Target & { visibilityState?: string }) | null = typeof document !== 'undefined' ? document : null,
  ) {}

  private readonly onPageHide = () => this.flush()
  private readonly onHide = () => {
    if (this.doc?.visibilityState === 'hidden') this.flush()
  }

  private changed() {
    this.ids = new Set(this.pending.keys())
    if (this.pending.size) {
      this.win?.addEventListener('pagehide', this.onPageHide)
      this.doc?.addEventListener('visibilitychange', this.onHide)
    } else {
      this.win?.removeEventListener('pagehide', this.onPageHide)
      this.doc?.removeEventListener('visibilitychange', this.onHide)
    }
    for (const l of this.listeners) l()
  }

  /** Ids waiting to be deleted: hide them from every list. The same Set until something changes. */
  get hidden(): ReadonlySet<string> {
    return this.ids
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** Delete `id` with `run` once the Undo time is over (or the page goes away first). */
  schedule(id: string, run: Run) {
    const prev = this.pending.get(id)
    if (prev) clearTimeout(prev.timer)
    const timer = setTimeout(() => this.commit(id), this.ms)
    this.pending.set(id, { run, timer })
    this.changed()
  }

  /** Undo: nothing is deleted. True if there was something to undo. */
  cancel(id: string): boolean {
    const p = this.pending.get(id)
    if (!p) return false
    clearTimeout(p.timer)
    this.pending.delete(id)
    this.changed()
    return true
  }

  private commit(id: string) {
    const p = this.pending.get(id)
    if (!p) return
    clearTimeout(p.timer)
    this.pending.delete(id)
    this.changed()
    void Promise.resolve()
      .then(p.run)
      .catch(() => {})
  }

  /** Send every waiting delete now (page hidden or closing, signing out). */
  flush() {
    for (const id of [...this.pending.keys()]) this.commit(id)
  }
}
