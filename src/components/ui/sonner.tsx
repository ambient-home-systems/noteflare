import { useEffect, useState } from 'react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { PHONE_QUERY } from '@/lib/phone'
import { OVERLAY_SELECTOR, toastClearance, toastSpot } from '@/lib/toastPlace'

/** Whether an overlay or the keyboard is up, and how much room the bottom controls take, kept up to date. */
function usePageState(enabled: boolean) {
  const [state, setState] = useState({ board: false, overlay: false, keyboard: false, clearance: null as number | null })
  useEffect(() => {
    if (!enabled) return
    let frame = 0
    const measure = () => {
      frame = 0
      const controls = [...document.querySelectorAll<HTMLElement>('[data-toast-clear]')].map((el) => ({
        bottom: parseFloat(getComputedStyle(el).bottom) || 0,
        // Not displayed counts as not there. (Faded out while typing doesn't matter: toasts are at the top then.)
        height: el.getBoundingClientRect().height,
      }))
      const next = {
        board: !!document.querySelector('[data-toast-board]'),
        overlay: !!document.querySelector(OVERLAY_SELECTOR),
        keyboard: document.documentElement.dataset.keyboard === 'open',
        clearance: toastClearance(controls),
      }
      setState((s) => (s.board === next.board && s.overlay === next.overlay && s.keyboard === next.keyboard && s.clearance === next.clearance ? s : next))
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    const watch = new MutationObserver(schedule)
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'data-toast-clear'] })
    const root = new MutationObserver(schedule)
    root.observe(document.documentElement, { attributes: true, attributeFilter: ['data-keyboard'] })
    window.addEventListener('resize', schedule)
    measure()
    return () => {
      cancelAnimationFrame(frame)
      watch.disconnect()
      root.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [enabled])
  return state
}

export function Toaster(props: ToasterProps) {
  const phone = useMediaQuery(PHONE_QUERY)
  const page = usePageState(phone)
  // Phones: at the bottom over the board, in thumb reach; at the top while an editor, dialog, menu or the
  // keyboard is up, so a toast never covers a form, the editor's bar or the New note button (M-07, ONB-01).
  const spot = toastSpot({ phone, ...page })
  const home = 'calc(1rem + env(safe-area-inset-bottom))'
  const bottom = page.clearance === null ? home : `max(${home}, ${page.clearance}px)`
  // Sonner reads `mobileOffset` under 600px and `offset` above, so a phone on its side needs both.
  const phoneOffset = { top: 'calc(0.5rem + env(safe-area-inset-top))', bottom }
  return (
    <Sonner
      position={spot === 'desk' ? 'bottom-left' : spot === 'top' ? 'top-center' : 'bottom-center'}
      offset={spot === 'desk' ? undefined : phoneOffset}
      mobileOffset={phoneOffset}
      toastOptions={{
        classNames: {
          toast: '!bg-foreground !text-background !border-0 !rounded-menu !shadow-raised !font-sans',
          // Undo and the like: 24px to look at, 44px to tap (M-07).
          actionButton: '!bg-transparent !text-inverse-accent !font-semibold !relative touch-hit',
        },
      }}
      {...props}
    />
  )
}
