import { useEffect, useState } from 'react'
import { applyTheme, type Theme } from '@/lib/theme'

function read(): Theme {
  try {
    return (localStorage.getItem('theme') as Theme) || 'system'
  } catch {
    return 'system'
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(read)

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    // The dark class, and the phone's status bar / browser chrome matched to the app background.
    const apply = () => applyTheme(theme, mq.matches)
    apply()
    try {
      localStorage.setItem('theme', theme)
    } catch {
      /* ignore */
    }
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  return { theme, setTheme }
}
