import { useLayoutEffect, type RefObject } from 'react'
import { fitToContent, supportsFieldSizing } from '@/lib/autoGrow'

const NEEDED = !supportsFieldSizing()

/** Fit a textarea without moving what scrolls around it (its height is `auto` for a moment). */
function fit(el: HTMLTextAreaElement) {
  const kept: [Element, number][] = []
  for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollTop) kept.push([p, p.scrollTop])
  fitToContent(el)
  for (const [p, top] of kept) p.scrollTop = top
}

/**
 * Grow a `field-sizing: content` textarea with its text where the browser doesn't (M-06):
 * Safari before 26.2, Firefox before 152. Elsewhere this does nothing. It fits the textarea after
 * every render of the component using it, so that component must render when the text changes
 * (a controlled textarea does). `enabled` false leaves it to its CSS (and clears a height set earlier).
 */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, enabled = true) {
  // After every render: the text may have changed, or the textarea been put back (editing again).
  useLayoutEffect(() => {
    const el = ref.current
    if (!NEEDED || !el) return
    if (enabled) fit(el)
    else el.style.height = ''
  })
  // Text wraps differently at another width: fit again when the window changes size.
  useLayoutEffect(() => {
    if (!NEEDED || !enabled) return
    const onResize = () => ref.current && fit(ref.current)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [ref, enabled])
}
