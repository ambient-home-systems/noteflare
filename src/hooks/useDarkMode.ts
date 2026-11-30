import { useSyncExternalStore } from 'react'

/** Whether the page is dark right now: the `dark` class useTheme puts on <html>, followed as it changes. */
export function useDarkMode(): boolean {
  return useSyncExternalStore(subscribe, isDark, () => false)
}

const isDark = () => document.documentElement.classList.contains('dark')

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}
