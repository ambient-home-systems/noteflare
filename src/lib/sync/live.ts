const DEBOUNCE_MS = 300
const PING_MS = 50_000
const BACKOFF_MIN_MS = 1_000
const BACKOFF_MAX_MS = 30_000

/**
 * Keeps a WebSocket to /api/live open and calls `onChange` (debounced) when another device
 * changed a note. `onSpace` hears about shared notebooks: a space's id when notes in it
 * changed, or null when the list itself changed (a member, a role, a key) or changes may have
 * been missed. `onProtected` hears that your protected notes changed. The polling timer stays
 * the fallback while the socket is down.
 * Returns a function that stops everything.
 */
export function startLiveSync(onChange: () => void, onSpace?: (space: string | null) => void, onProtected?: () => void): () => void {
  let ws: WebSocket | null = null
  let stopped = false
  let backoff = BACKOFF_MIN_MS
  let wasDown = false // changes may have been missed while the socket was closed
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  const spaceTimers = new Map<string, ReturnType<typeof setTimeout>>()
  let pingTimer: ReturnType<typeof setInterval> | undefined

  const clearPing = () => {
    clearInterval(pingTimer)
    pingTimer = undefined
  }

  const schedulePull = () => {
    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(onChange, DEBOUNCE_MS)
  }

  let protectedTimer: ReturnType<typeof setTimeout> | undefined
  const scheduleProtected = () => {
    if (!onProtected) return
    clearTimeout(protectedTimer)
    protectedTimer = setTimeout(onProtected, DEBOUNCE_MS)
  }

  /** `''` stands for "every space, and the list". */
  const scheduleSpace = (space: string) => {
    if (!onSpace) return
    clearTimeout(spaceTimers.get(space))
    spaceTimers.set(
      space,
      setTimeout(() => (spaceTimers.delete(space), onSpace(space || null)), DEBOUNCE_MS),
    )
  }

  const canConnect = () => navigator.onLine !== false && document.visibilityState !== 'hidden'

  const connect = () => {
    if (stopped || ws || !canConnect()) return
    const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`)
    ws = sock
    sock.onopen = () => {
      backoff = BACKOFF_MIN_MS
      if (wasDown) {
        schedulePull()
        scheduleSpace('')
        scheduleProtected()
      }
      wasDown = false
      clearPing()
      pingTimer = setInterval(() => {
        try {
          sock.send('ping')
        } catch {
          // closing
        }
      }, PING_MS)
    }
    sock.onmessage = (e) => {
      let msg: unknown
      try {
        msg = JSON.parse(String(e.data))
      } catch {
        return
      }
      const m = msg as { type?: unknown; space?: unknown; protected?: unknown } | null
      if (m?.type === 'spaces') return scheduleSpace('')
      if (m?.type !== 'changed') return
      if (typeof m.space === 'string') return scheduleSpace(m.space)
      if (m.protected === true) return scheduleProtected()
      schedulePull()
    }
    sock.onclose = () => {
      if (ws !== sock) return
      ws = null
      wasDown = true
      clearPing()
      if (stopped) return
      // Offline or hidden: the online / visibility handlers call connect again.
      if (!canConnect()) return
      reconnectTimer = setTimeout(connect, backoff)
      backoff = Math.min(backoff * 2, BACKOFF_MAX_MS)
    }
  }

  const onVisible = () => {
    if (document.visibilityState === 'visible') connect()
  }
  window.addEventListener('online', connect)
  document.addEventListener('visibilitychange', onVisible)
  connect()

  return () => {
    stopped = true
    clearTimeout(reconnectTimer)
    clearTimeout(debounceTimer)
    clearTimeout(protectedTimer)
    for (const t of spaceTimers.values()) clearTimeout(t)
    clearPing()
    window.removeEventListener('online', connect)
    document.removeEventListener('visibilitychange', onVisible)
    const sock = ws
    ws = null
    sock?.close()
  }
}
