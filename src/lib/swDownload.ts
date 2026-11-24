/**
 * Saving a large file where the browser has no save picker (Firefox, Safari): the page decrypts
 * it chunk by chunk and hands each chunk to the app's service worker, which answers a download
 * request with a stream of them. The browser writes that stream to disk as it arrives, so the
 * whole file is never held in memory. The page waits for the worker to ask for more before
 * sending the next chunk.
 *
 * Only the decrypted bytes the page sends go through the worker, inside this browser; nothing
 * goes over the network. The download URL (/__download/<random id>) answers once, and only from
 * the worker: the server has no such path.
 */

export interface FileSink {
  write(chunk: Uint8Array): Promise<void>
  close(): Promise<void>
  abort(): Promise<void>
}

const READY_TIMEOUT_MS = 3000

/** A sink that streams to a download through the service worker, or null when there's no worker in control. */
export async function serviceWorkerSink(name: string, size: number): Promise<FileSink | null> {
  const worker = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller : null
  if (!worker || typeof ReadableStream === 'undefined') return null
  const id = crypto.randomUUID()
  const { port1, port2 } = new MessageChannel()
  let pulls = 0
  let cancelled = false
  let wake: (() => void) | null = null
  const ready = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), READY_TIMEOUT_MS)
    port1.onmessage = (e) => {
      if (e.data === 'ready') {
        clearTimeout(timer)
        resolve(true)
      } else if (e.data === 'pull') pulls++
      else if (e.data === 'cancel') cancelled = true // the download was cancelled in the browser
      wake?.()
    }
  })
  worker.postMessage({ type: 'download', id, name, size }, [port2])
  // An older worker (before this feature) never answers: save the other way.
  if (!(await ready)) {
    port1.close()
    return null
  }
  // Start the download: the worker answers this request with the stream.
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.src = `/__download/${id}`
  document.body.appendChild(frame)
  const cleanUp = () => setTimeout(() => frame.remove(), 60_000)

  return {
    async write(chunk) {
      while (pulls === 0 && !cancelled) await new Promise<void>((r) => (wake = r))
      if (cancelled) throw new DOMException('The download was cancelled', 'AbortError')
      pulls--
      // A copy the page gives away (transferred), so the worker holds the only one.
      const copy = chunk.slice()
      port1.postMessage(copy.buffer, [copy.buffer])
    },
    async close() {
      port1.postMessage('end')
      cleanUp()
    },
    async abort() {
      port1.postMessage('abort')
      cleanUp()
    },
  }
}
