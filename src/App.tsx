import type { ReactNode } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { ConfirmHost } from '@/components/ConfirmDialog'
import { VaultProvider, useVault } from '@/lib/vault'
import { I18nProvider, useI18n } from '@/i18n'
import { AccessSetupScreen, UnlockScreen } from '@/components/UnlockScreen'
import { lazy, Suspense } from 'react'

import { loadNotebook } from '@/lib/lazy'
import { DEPLOY_GUIDE_URL } from '@/lib/links'
import { AppBoundary } from '@/components/AppBoundary'

const DemoBanner = import.meta.env.VITE_DEMO === '1' ? lazy(() => import('@/lib/demo').then((m) => ({ default: m.DemoBanner }))) : null

const Notebook = lazy(() => loadNotebook().then((m) => ({ default: m.Notebook })))

function Gate() {
  const { t } = useI18n()
  const { status, dek, email, login, signOut } = useVault()

  if (status === 'loading') return <Centered>{t('common.loading')}</Centered>
  // Signed in to Cloudflare, but not on this NoteFlare's list: say so once, with no "sign in again" loop.
  if (status === 'not-allowed')
    return (
      <main className="grid min-h-dvh place-items-center px-6 text-center">
        <div className="grid max-w-md justify-items-center gap-3">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-12" />
          <h1 className="text-xl font-semibold tracking-tight">{t('gate.notAllowedTitle')}</h1>
          <p className="text-muted-foreground">{t('gate.notAllowed', { email: email ?? '' })}</p>
          {login === 'builtin' ? (
            <button type="button" className="mt-2 text-sm text-link underline" onClick={() => void signOut()}>
              {t('gate.otherAccount')}
            </button>
          ) : (
            <a className="mt-2 text-sm text-link underline" href="/cdn-cgi/access/logout">
              {t('gate.otherAccount')}
            </a>
          )}
        </div>
      </main>
    )
  if (status === 'unauthorized')
    return (
      <Centered>
        {t('gate.sessionExpired')}{' '}
        <a className="text-link underline" href="/">
          {t('gate.signInAgain')}
        </a>
      </Centered>
    )
  if (status === 'access-setup') return <AccessSetupScreen />
  if (status === 'access-missing')
    return (
      <Centered>
        {t('gate.accessMissing')}{' '}
        <a className="text-link underline" href={DEPLOY_GUIDE_URL} target="_blank" rel="noopener">
          {t('gate.accessGuide')}
        </a>
      </Centered>
    )
  if (status === 'error') return <Centered>{t('gate.serverError')}</Centered>
  if (status === 'offline-empty') return <Centered>{t('gate.offlineEmpty')}</Centered>
  if (status === 'unlocked' && dek)
    return (
      <Suspense fallback={<Centered>{t('nb.decryptingNotes')}</Centered>}>
        <Notebook dek={dek} />
      </Suspense>
    )
  return <UnlockScreen />
}

/** The first thing Tab reaches once the notebook is open: past the header, straight to the notes. */
function SkipLink() {
  const { t } = useI18n()
  const { status } = useVault()
  if (status !== 'unlocked') return null
  return (
    <a
      href="#main"
      onClick={(e) => {
        // The first card when there is one (A11Y-05), else the board, else the main area.
        const to =
          document.querySelector<HTMLElement>('#board [data-card-open]') ?? document.getElementById('board') ?? document.getElementById('main')
        if (!to) return
        e.preventDefault()
        to.focus()
      }}
      className="sr-only rounded-md bg-primary text-sm font-medium text-primary-foreground shadow-lg outline-none focus:not-sr-only focus:fixed focus:px-4 focus:py-2.5 focus:top-3 focus:left-3 focus:z-[60] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      {t('nav.skip')}
    </a>
  )
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-6 text-center text-muted-foreground">
      <p className="max-w-md">{children}</p>
    </main>
  )
}

export default function App() {
  return (
    <I18nProvider>
      <VaultProvider>
        <SkipLink />
        {DemoBanner && (
          <Suspense fallback={null}>
            <DemoBanner />
          </Suspense>
        )}
        {/* Never a blank page: a part that fails to load (often after a deploy) reloads once, else says so. */}
        <AppBoundary>
          <Gate />
        </AppBoundary>
      </VaultProvider>
      <Toaster />
      <ConfirmHost />
    </I18nProvider>
  )
}
