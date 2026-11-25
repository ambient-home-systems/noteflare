import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { setupPwa } from './lib/pwa'
import { setupViewport } from './lib/viewport'
import { setupLaunch } from './lib/launch'
import { applyAnimationsClass } from './lib/motion'
import { ready } from './i18n'

// Apply the theme before first render to avoid a flash.
try {
  const t = localStorage.getItem('theme')
  if (t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches))
    document.documentElement.classList.add('dark')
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
