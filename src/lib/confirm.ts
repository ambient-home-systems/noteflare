/**
 * Ask before something that's hard to take back, in the app's own dialog instead of the browser's.
 * `await confirm({...})` is true when the person confirms; Cancel, Escape or a click outside is false.
 * The dialog itself is <ConfirmHost> (src/components/ConfirmDialog.tsx), mounted once at the root.
 */

export interface ConfirmOptions {
  title: string
  message: string
  /** The confirm button: what happens, in a word or two ("Empty trash"). */
  confirmLabel: string
  /** Defaults to Cancel. */
  cancelLabel?: string
  /** The action destroys data: a red button, and focus starts on Cancel. */
  destructive?: boolean
}

export interface ConfirmRequest extends ConfirmOptions {
  id: number
}

export interface ConfirmStore {
  /** Show the question; resolves with the answer. A new question answers one still open with no. */
  ask: (options: ConfirmOptions) => Promise<boolean>
  /** Answer the question with this id; a stale id (already answered or replaced) is ignored. */
  answer: (id: number, ok: boolean) => void
  /** The open question, or null. The same object until it changes. */
  current: () => ConfirmRequest | null
  subscribe: (listener: () => void) => () => void
}

export function createConfirmStore(): ConfirmStore {
  let open: { request: ConfirmRequest; resolve: (ok: boolean) => void } | null = null
  let seq = 0
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((l) => l())

  return {
    ask: (options) =>
      new Promise<boolean>((resolve) => {
        const previous = open
        open = { request: { ...options, id: ++seq }, resolve }
        previous?.resolve(false)
        emit()
      }),
    answer: (id, ok) => {
      if (!open || open.request.id !== id) return
      const { resolve } = open
      open = null
      resolve(ok)
      emit()
    },
    current: () => open?.request ?? null,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

export const confirmStore = createConfirmStore()

/** Ask the person to confirm; true when they do. */
export const confirm = (options: ConfirmOptions) => confirmStore.ask(options)
