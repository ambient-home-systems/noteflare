import { useEffect, useRef, useState } from 'react'
import { canStartPull, PULL_THRESHOLD, pullDistance, pullIntent } from '@/lib/pullToSync'
import { OVERLAY_SELECTOR } from '@/lib/toastPlace'

/**
 * Pull down on the board, at its top, to sync (M-16). Touch screens only (`pointer: coarse`); `enabled`
 * is false while selecting or while the editor, a dialog or the drawer is open, and the page is checked
 * again for any open dialog or menu when a touch starts.
 *
 * Once a downward pull starts at the top, every touchmove is cancelled: that is what keeps Safari from
 * starting its own pull to reload (which would lock the notebook) or Chrome its pull to refresh.
 * src/index.css also turns off the page's overscroll on touch screens as a second guard.
 */
export function usePullToSync(enabled: boolean, onSync: () => Promise<unknown>) {
  const [distance, setDistance] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const syncRef = useRef(onSync)
  syncRef.current = onSync
  const busy = useRef(false)

  useEffect(() => {
    if (!enabled || typeof matchMedia !== 'function') return
    const coarse = matchMedia('(pointer: coarse)')
    let start: { x: number; y: number } | null = null
    let intent: 'pull' | 'other' | null = null
    let d = 0
    const reset = () => {
      start = null
      intent = null
      if (d) setDistance((d = 0))
    }
    const onStart = (e: TouchEvent) => {
      reset()
      if (!coarse.matches || busy.current) return
      const ok = canStartPull({
        enabled: true,
        scrollY: window.scrollY,
        touches: e.touches.length,
        overlay: !!document.querySelector(OVERLAY_SELECTOR),
        keyboard: document.documentElement.dataset.keyboard === 'open',
      })
      if (ok) start = { x: e.touches[0].clientX, y: e.touches[0].clientY }
    }
    const onMove = (e: TouchEvent) => {
      if (!start) return
      if (e.touches.length !== 1) return reset()
      const dx = e.touches[0].clientX - start.x
      const dy = e.touches[0].clientY - start.y
      intent ??= pullIntent(dx, dy)
      if (intent !== 'pull') {
        if (intent === 'other') start = null
        return
      }
      if (e.cancelable) e.preventDefault()
      const next = pullDistance(dy)
      if (next !== d) setDistance((d = next))
    }
    const onEnd = () => {
      if (!start) return
      const go = d >= PULL_THRESHOLD
      reset()
      if (!go) return
      busy.current = true
      setSyncing(true)
      const began = Date.now()
      // Shown for at least a moment, so a quick sync still reads as having happened.
      void Promise.resolve()
        .then(() => syncRef.current())
        .catch(() => {})
        .finally(() =>
          setTimeout(() => {
            busy.current = false
            setSyncing(false)
          }, Math.max(0, 700 - (Date.now() - began))),
        )
    }
    // touchmove must not be passive: cancelling it is what stops the browser's own pull to reload.
    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: false })
    document.addEventListener('touchend', onEnd)
    document.addEventListener('touchcancel', reset)
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', reset)
      reset()
    }
  }, [enabled])

  return { distance, syncing }
}
