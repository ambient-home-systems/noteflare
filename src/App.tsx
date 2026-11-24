import type { ReactNode } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { ConfirmHost } from '@/components/ConfirmDialog'
import { VaultProvider, useVault } from '@/lib/vault'
import { I18nProvider, useI18n } from '@/i18n'
import { AccessSetupScreen, UnlockScreen } from '@/components/UnlockScreen'
import { lazy, Suspense } from 'react'

import { loadNotebook } from '@/lib/lazy'
import { DEPLOY_GUIDE_URL } from '@/lib/links'

const DemoBanner = import.meta.env.VITE_DEMO === '1' ? lazy(() => import('@/lib/demo').then((m) => ({ default: m.DemoBanner }))) : null

const Notebook = lazy(() => loadNotebook().then((m) => ({ default: m.Notebook })))

function Gate() {
  const { t } = useI18n()
  const { status, dek } = useVault()

  if (status === 'loading') return <Centered>{t('common.loading')}</Centered>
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
        const main = document.getElementById('main')
        if (!main) return
        e.preventDefault()
        main.focus()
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
        <Gate />
      </VaultProvider>
      <Toaster />
      <ConfirmHost />
    </I18nProvider>
  )
}
