import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { setupPwa } from './lib/pwa'
import { setupViewport } from './lib/viewport'
import { setupLaunch } from './lib/launch'
import { applyAnimationsClass } from './lib/motion'
import { ready } from './i18n'
import { applyTheme } from './lib/theme'

// public/theme.js put the dark class on <html> before the first paint (M-15); this repeats it in case
// that file didn't load.
try {
  applyTheme(localStorage.getItem('theme'), matchMedia('(prefers-color-scheme: dark)').matches)
} catch {
  /* ignore */
}

applyAnimationsClass()
setupPwa()
setupViewport()
setupLaunch()

// The language in use is fetched first (unless it's English), then the app draws once, in it.
void ready().finally(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
)
