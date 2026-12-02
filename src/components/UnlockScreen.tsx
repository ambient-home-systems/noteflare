import { maskEmail } from '@/lib/maskEmail'
import { confirm } from '@/lib/confirm'
import { createLocalStore, localStore } from '@/lib/sync/localStore'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { CloudOff, ExternalLink, Fingerprint, KeyRound, LifeBuoy, LockKeyhole, LogIn, ShieldCheck, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field as LabelledField } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { PROTECTED_DB, SignInError, useVault } from '@/lib/vault'
import { UnsafeKdfError, WrongSecretError } from '@/lib/crypto'
import { cipherNoise } from '@/lib/motion'
import { PasskeyCancelledError, webAuthnAvailable } from '@/lib/passkeys'
import { api, ApiError, type SetupInfo } from '@/lib/api'
import { preloadAfterLockScreen } from '@/lib/lazy'
import { DEPLOY_GUIDE_URL } from '@/lib/links'
import { MIN_PASSPHRASE, newPassphraseProblem } from '@/lib/passphrase'
import { t as translate, useI18n } from '@/i18n'
import type { MessageKey } from '@/i18n/en'
import { PassphraseInput } from './PassphraseInput'
import { RecoveryCodeSave } from './RecoveryCode'

/**
 * The backdrop is a faint wall of ciphertext — exactly what the server sees. It stays in the
 * margins: a wide clear oval around the form, and only a whisper of contrast where it shows.
 */
function CipherWall() {
  const text = useMemo(() => cipherNoise(9000), [])
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 overflow-hidden font-mono text-[13px] leading-[1.6] break-all text-foreground/[0.045] select-none [mask-image:radial-gradient(ellipse_75%_70%_at_center,transparent_45%,black_100%)] dark:text-foreground/[0.04]"
    >
      {text}
    </div>
  )
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="relative grid min-h-dvh place-items-center px-4 py-10">
      <CipherWall />
      <div className="relative w-full max-w-md animate-in fade-in-0 slide-in-from-bottom-2 duration-500">
        <div className="mb-8 flex items-center gap-2.5">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-8" />
          <span className="text-lg font-semibold tracking-tight">NoteFlare</span>
        </div>
        {children}
      </div>
    </main>
  )
}

/** A labelled field; `reveal` makes it a passphrase field with a Show button. */
function Field({ label, hint, note, reveal, repeatOf, type, ...props }: { label: string; hint?: string; note?: ReactNode; reveal?: boolean; repeatOf?: string } & React.ComponentProps<typeof Input>) {
  return (
    <LabelledField label={label} hint={hint} after={note}>
      {(control) =>
        reveal ? (
          <PassphraseInput {...control} repeatOf={repeatOf} className="h-12 bg-surface text-base [@media(pointer:coarse)]:h-12" {...props} />
        ) : (
          <Input {...control} type={type} className="h-12 bg-surface text-base [@media(pointer:coarse)]:h-12" {...props} />
        )
      }
    </LabelledField>
  )
}

function Heading({ children }: { children: ReactNode }) {
  return <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight">{children}</h1>
}

function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  )
}

/** What went wrong, in words; `mode` says which secret was typed: the passphrase or the recovery code. */
function messageOf(e: unknown, mode: 'pass' | 'recover' = 'pass') {
  if (e instanceof WrongSecretError) return translate(mode === 'recover' ? 'unlock.wrongRecoveryCode' : 'unlock.wrongPassphrase')
  if (e instanceof UnsafeKdfError) return translate('unlock.unsafeKdf')
  if (e instanceof SignInError) {
    if (e.code === 'too_many_attempts') return translate('signin.tooMany', { n: Math.max(1, Math.ceil((e.retryAfter ?? 60) / 60)) })
    if (e.code === 'invalid_code') return translate('signin.wrongCode')
    if (e.code === 'invalid_credentials') return translate(mode === 'recover' ? 'signin.wrongRecovery' : 'signin.wrongPassphrase')
  }
  // fetch fails with a TypeError when the network is down; ApiError is the server answering with an error.
  if (e instanceof TypeError || e instanceof ApiError) return translate('unlock.networkError')
  return translate('unlock.unexpectedError')
}

export function UnlockScreen() {
  const { status } = useVault()
  useEffect(preloadAfterLockScreen, [])
  if (status === 'setup') return <SetupFlow />
  if (status === 'locked') return <LockedFlow />
  if (status === 'signed-out') return <SignInFlow />
  if (status === 'setup-code') return <SetupCodeFlow />
  if (status === 'joining') return <JoinFlow />
  return null
}

/** The two passphrase fields of a new account, with the running count until it's long enough. */
function NewPassphraseFields({ pass, setPass, repeat, setRepeat }: { pass: string; setPass: (v: string) => void; repeat: string; setRepeat: (v: string) => void }) {
  const { t } = useI18n()
  return (
    <>
      <Field
        label={t('unlock.passphrase')}
        reveal
        autoComplete="new-password"
        autoFocus
        value={pass}
        onChange={(e) => setPass(e.target.value)}
        hint={t('unlock.passphraseHint', { n: MIN_PASSPHRASE })}
        note={
          pass.length < MIN_PASSPHRASE ? (
            <p aria-live="polite" className="text-sm tabular-nums text-muted-foreground">
              {t('unlock.counter', { n: pass.length, min: MIN_PASSPHRASE })}
            </p>
          ) : null
        }
      />
      <Field label={t('unlock.confirmPassphrase')} reveal repeatOf={pass} autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
    </>
  )
}

/** The command that reads the setup code from D1 (the database's name, as in wrangler.jsonc). */
const SETUP_CODE_COMMAND = `bunx wrangler d1 execute noteflare --remote --command "SELECT value FROM settings WHERE key = 'setup_code'"`

/**
 * Built-in sign-in, an administrator with the setup code: the first one, on a deployment nobody uses
 * yet, or one who has lost every way in. The code is read from the deployment's own D1, which takes
 * control of the Cloudflare account: that is the proof. With no vault yet, a passphrase follows.
 */
function SetupCodeFlow() {
  const { t } = useI18n()
  const { email: lastEmail, firstRun, noAdmins, showSetupCode, bootstrap, bootstrapNew, finishSetup } = useVault()
  const [address, setAddress] = useState(lastEmail ?? '')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'code' | 'passphrase'>('code')
  const [pass, setPass] = useState('')
  const [repeat, setRepeat] = useState('')
  const [recovery, setRecovery] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  if (noAdmins)
    return (
      <Frame>
        <Heading>{t('first.title')}</Heading>
        <p className="mt-3 text-muted-foreground">{t('first.noAdmins')}</p>
      </Frame>
    )

  if (recovery)
    return (
      <Frame>
        <Heading>{t('unlock.recoveryTitle')}</Heading>
        <p className="mt-3 mb-6 text-muted-foreground">{t('unlock.recoveryBody')}</p>
        <RecoveryCodeSave code={recovery} email={address.trim().toLowerCase()} doneLabel={t('unlock.open')} onDone={finishSetup} />
      </Frame>
    )

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (!address.trim()) throw new InputError(t('signin.enterEmail'))
      if (!code.trim()) throw new InputError(t('first.enterCode'))
      if (step === 'code') {
        if ((await bootstrap(address, code)) === 'new') setStep('passphrase')
      } else {
        const problem = newPassphraseProblem(pass, repeat)
        if (problem === 'tooShort') throw new InputError(t('unlock.tooShort', { n: MIN_PASSPHRASE }))
        if (problem === 'mismatch') throw new InputError(t('unlock.mismatch'))
        setRecovery(await bootstrapNew(address, code, pass))
      }
    } catch (err) {
      setError(err instanceof InputError ? err.message : err instanceof SignInError && err.code === 'invalid_credentials' ? t('first.wrong') : messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Frame>
      <Heading>{firstRun ? t('first.title') : t('first.lockedOutTitle')}</Heading>
      <p className="mt-3 text-muted-foreground">{step === 'passphrase' ? t('first.passphraseBody') : firstRun ? t('first.body') : t('first.lockedOutBody')}</p>
      <form onSubmit={submit} className="mt-8 grid gap-5">
        {step === 'code' ? (
          <>
            <Field label={t('first.email')} hint={t('first.emailHint')} type="email" inputMode="email" autoComplete="username" autoFocus spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value)} />
            <div className="grid gap-2 text-sm text-muted-foreground">
              <p>{t('first.howToRead')}</p>
              <div className="flex items-start gap-2">
                <code className="min-w-0 flex-1 rounded-md bg-muted px-3 py-2 font-mono text-xs break-all text-foreground">{SETUP_CODE_COMMAND}</code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void navigator.clipboard.writeText(SETUP_CODE_COMMAND).then(() => setCopied(true))}
                >
                  {copied ? t('first.copied') : t('first.copy')}
                </Button>
              </div>
              <p>{t('first.orConsole')}</p>
            </div>
            <Field label={t('first.code')} autoComplete="off" spellCheck={false} className="h-12 bg-surface font-mono text-base" value={code} onChange={(e) => setCode(e.target.value)} />
          </>
        ) : (
          <NewPassphraseFields pass={pass} setPass={setPass} repeat={repeat} setRepeat={setRepeat} />
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <Button aria-busy={busy || undefined} size="lg" type="submit" disabled={busy}>
          <KeyRound />
          {busy ? (step === 'passphrase' ? t('unlock.creatingKey') : t('signin.working')) : step === 'passphrase' ? t('unlock.createKey') : t('first.continue')}
        </Button>
      </form>
      {!firstRun && (
        <div className="mt-6 flex justify-end text-sm">
          <button type="button" className="-my-2 py-2 text-link underline-offset-4 hover:underline" onClick={() => showSetupCode(false)}>
            {t('first.back')}
          </button>
        </div>
      )}
    </Frame>
  )
}

/**
 * Opened from a link an administrator sent (/join#…). Someone new chooses their passphrase here
 * (their vault is made in this browser); someone with a vault is signed in once, then unlocks.
 */
function JoinFlow() {
  const { t } = useI18n()
  const { joinInfo, joinNew, joinExisting, finishSetup } = useVault()
  const [pass, setPass] = useState('')
  const [repeat, setRepeat] = useState('')
  const [recovery, setRecovery] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!joinInfo)
    return (
      <Frame>
        <Heading>{t('join.invalidTitle')}</Heading>
        <p className="mt-3 text-muted-foreground">{t('join.invalid')}</p>
        <Button asChild variant="outline" size="lg" className="mt-8 w-full">
          <a href="/">{t('join.toSignIn')}</a>
        </Button>
      </Frame>
    )

  if (recovery)
    return (
      <Frame>
        <Heading>{t('unlock.recoveryTitle')}</Heading>
        <p className="mt-3 mb-6 text-muted-foreground">{t('unlock.recoveryBody')}</p>
        <RecoveryCodeSave code={recovery} email={joinInfo.email} doneLabel={t('unlock.open')} onDone={finishSetup} />
      </Frame>
    )

  const failed = (err: unknown) => setError(err instanceof SignInError && err.code === 'invalid_link' ? t('join.invalid') : err instanceof InputError ? err.message : messageOf(err))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (joinInfo.hasVault) return await joinExisting()
      const problem = newPassphraseProblem(pass, repeat)
      if (problem === 'tooShort') throw new InputError(t('unlock.tooShort', { n: MIN_PASSPHRASE }))
      if (problem === 'mismatch') throw new InputError(t('unlock.mismatch'))
      setRecovery(await joinNew(pass))
    } catch (err) {
      failed(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Frame>
      <Heading>{joinInfo.hasVault ? t('join.signInTitle') : t('join.title')}</Heading>
      <p className="mt-3 text-muted-foreground">{joinInfo.hasVault ? t('join.signInBody', { email: joinInfo.email }) : t('join.body', { email: joinInfo.email })}</p>
      <form onSubmit={submit} className="mt-8 grid gap-5">
        {!joinInfo.hasVault && <NewPassphraseFields pass={pass} setPass={setPass} repeat={repeat} setRepeat={setRepeat} />}
        {error && <ErrorText>{error}</ErrorText>}
        <Button aria-busy={busy || undefined} size="lg" type="submit" disabled={busy}>
          {joinInfo.hasVault ? <LogIn /> : <KeyRound />}
          {busy ? (joinInfo.hasVault ? t('signin.working') : t('unlock.creatingKey')) : joinInfo.hasVault ? t('join.signIn') : t('unlock.createKey')}
        </Button>
      </form>
    </Frame>
  )
}

// ------------------------------------------------------------------ built-in sign-in

/**
 * Not signed in on this browser (built-in sign-in): the address and the passphrase, once. The
 * passphrase signs in and unlocks with one key derivation. A browser the account hasn't used also
 * needs a code from the authenticator app; without one, the recovery code is the way in.
 */
function SignInFlow() {
  const { t } = useI18n()
  const { email: lastEmail, signIn, signInWithRecovery, signInWithPasskey, showSetupCode } = useVault()
  const canPasskey = useMemo(webAuthnAvailable, [])
  const [mode, setMode] = useState<'pass' | 'recover'>('pass')
  const [address, setAddress] = useState(lastEmail ?? '')
  const [pass, setPass] = useState('')
  const [code, setCode] = useState('')
  const [rcode, setRcode] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  /** The second proofs the server asked for (null: not asked); `[]` means this browser has none to offer. */
  const [methods, setMethods] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (!address.trim()) throw new InputError(t('signin.enterEmail'))
      if (mode === 'pass') {
        if (!pass) throw new InputError(t('unlock.enterPassphrase'))
        if (methods?.includes('totp') && !/^\d{6}$/.test(code.replace(/\s/g, ''))) throw new InputError(t('signin.enterCode'))
        const asked = await signIn(address, pass, methods?.includes('totp') ? code.replace(/\s/g, '') : undefined)
        if (asked) {
          setMethods(asked.methods)
          setBusy(false)
        }
      } else {
        if (!rcode.trim()) throw new InputError(t('unlock.enterRecoveryCode'))
        const problem = newPassphraseProblem(next, repeat)
        if (problem === 'tooShort') throw new InputError(t('unlock.newTooShort', { n: MIN_PASSPHRASE }))
        if (problem === 'mismatch') throw new InputError(t('unlock.mismatch'))
        await signInWithRecovery(address, rcode, next)
      }
    } catch (err) {
      if (err instanceof SignInError && err.code === 'invalid_code') setCode('')
      setError(err instanceof InputError ? err.message : messageOf(err, mode))
      setBusy(false)
    }
  }

  const toRecovery = () => {
    setMode('recover')
    setMethods(null)
    setError(null)
  }
  const noSecondProof = mode === 'pass' && methods !== null && methods.length === 0
  const askingCode = mode === 'pass' && !!methods?.includes('totp')

  // One touch: no address needed. Without a PRF output it signs in and the unlock screen takes over.
  const withPasskey = async () => {
    setBusy(true)
    setError(null)
    try {
      await signInWithPasskey()
    } catch (err) {
      // (Not on the list: the server's 403 shows "This NoteFlare is private" by itself.)
      if (!(err instanceof PasskeyCancelledError)) setError(err instanceof TypeError ? t('unlock.networkError') : t('signin.passkeyFailed'))
      setBusy(false)
    }
  }

  return (
    <Frame>
      <Heading>{mode === 'pass' ? t('signin.title') : t('unlock.recoverTitle')}</Heading>
      <p className="mt-3 text-muted-foreground">{mode === 'pass' ? (askingCode ? t('signin.codeBody') : t('signin.body')) : t('signin.recoverBody')}</p>
      <form onSubmit={submit} className="mt-8 grid gap-5">
        {mode === 'pass' && canPasskey && !askingCode && (
          <>
            <Button size="lg" type="button" disabled={busy} onClick={() => void withPasskey()}>
              <Fingerprint />
              {t('signin.passkey')}
            </Button>
            <p aria-hidden className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
              {t('unlock.or')}
            </p>
          </>
        )}
        <Field
          label={t('signin.email')}
          type="email"
          inputMode="email"
          autoComplete="username"
          autoFocus={!address}
          spellCheck={false}
          value={address}
          onChange={(e) => {
            setAddress(e.target.value)
            setMethods(null)
          }}
        />
        {mode === 'pass' ? (
          <>
            <Field
              label={t('unlock.passphrase')}
              reveal
              autoComplete="current-password"
              autoFocus={!!address && !askingCode}
              value={pass}
              onChange={(e) => {
                setPass(e.target.value)
                setMethods(null)
              }}
            />
            {askingCode && (
              <Field
                label={t('signin.code')}
                hint={t('signin.codeHint')}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]*"
                maxLength={7}
                autoFocus
                className="h-12 bg-surface font-mono text-base tracking-widest"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            )}
            {noSecondProof && (
              <p role="status" className="flex gap-2.5 rounded-lg bg-muted px-3 py-2.5 text-sm text-muted-foreground">
                <Smartphone className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t('signin.newBrowser')}
              </p>
            )}
          </>
        ) : (
          <>
            <Field
              label={t('unlock.recoveryCode')}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
              className="h-12 bg-surface font-mono text-base uppercase"
              value={rcode}
              onChange={(e) => setRcode(e.target.value)}
            />
            <Field label={t('unlock.newPassphrase')} reveal autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
            <Field
              label={t('unlock.repeatNewPassphrase')}
              reveal
              repeatOf={next}
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
            />
          </>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        {noSecondProof ? (
          <Button size="lg" type="button" onClick={toRecovery}>
            <LifeBuoy />
            {t('signin.useRecovery')}
          </Button>
        ) : (
          <Button aria-busy={busy || undefined} size="lg" type="submit" variant={mode === 'pass' && canPasskey && !askingCode ? 'outline' : 'default'} disabled={busy}>
            {mode === 'pass' ? <LogIn /> : <LockKeyhole />}
            {busy ? t('signin.working') : mode === 'pass' ? t('signin.submit') : t('unlock.resetAndUnlock')}
          </Button>
        )}
      </form>
      <div className="mt-6 flex items-center justify-between gap-4 text-sm">
        {/* An administrator who has lost every way in: the setup code from D1. */}
        <button
          type="button"
          className="-my-2 shrink-0 py-2 text-muted-foreground underline underline-offset-4 hover:text-foreground [@media(pointer:coarse)]:-my-3 [@media(pointer:coarse)]:py-3"
          onClick={() => showSetupCode(true)}
        >
          {t('first.adminLink')}
        </button>
        <button
          type="button"
          className="-my-2 shrink-0 py-2 text-link underline-offset-4 hover:underline [@media(pointer:coarse)]:-my-3 [@media(pointer:coarse)]:py-3"
          onClick={() => {
            if (mode === 'pass') return toRecovery()
            setMode('pass')
            setError(null)
          }}
        >
          {mode === 'pass' ? t('signin.useRecovery') : t('unlock.usePassphrase')}
        </button>
      </div>
    </Frame>
  )
}

// ------------------------------------------------------------------ access setup

/** A new deployment without a Cloudflare login yet: create it from here with an API token. */
export function AccessSetupScreen() {
  const { t } = useI18n()
  const [info, setInfo] = useState<SetupInfo | null>(null)
  const [token, setToken] = useState('')
  const [emails, setEmails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    api
      .setupInfo()
      .then((i) => {
        setInfo(i)
        setEmails(i.emails ?? '')
      })
      .catch(() => setError(t('access.failed')))
  }, [t])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.setup(token, emails)
      setToken('')
      setDone(true)
    } catch (err) {
      const body = err instanceof ApiError ? (err.body as { error?: string; detail?: string } | null) : null
      const known = ['bad_request', 'invalid_token', 'not_owner', 'zero_trust', 'cloudflare', 'no_database', 'already_set_up']
      const message = body?.error && known.includes(body.error) ? t(`access.err.${body.error}` as MessageKey) : t('access.failed')
      setError(body?.detail ? `${message} (${body.detail})` : message)
    } finally {
      setBusy(false)
    }
  }

  if (done)
    return (
      <Frame>
        <ShieldCheck className="mb-4 size-10 text-flare" aria-hidden />
        <Heading>{t('access.doneTitle')}</Heading>
        <p className="mt-3 text-muted-foreground">{t('access.doneBody')}</p>
        <Button size="lg" className="mt-8 w-full" onClick={() => location.reload()}>
          {t('access.signIn')}
        </Button>
      </Frame>
    )

  return (
    <Frame>
      <Heading>{t('access.title')}</Heading>
      <p className="mt-3 text-muted-foreground">{t('access.body')}</p>
      <form onSubmit={submit} className="mt-8 grid gap-5">
        <div className="grid gap-2">
          <p className="text-sm font-medium">{t('access.step1')}</p>
          <Button asChild variant="outline" size="lg" disabled={!info?.tokenUrl}>
            <a href={info?.tokenUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> {t('access.createToken')}
            </a>
          </Button>
          <p className="text-sm text-muted-foreground">{t('access.step1Hint')}</p>
        </div>
        <Field
          label={t('access.step2')}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={t('access.token')}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          required
        />
        <Field
          label={t('access.emails')}
          type="text"
          inputMode="email"
          autoComplete="email"
          hint={t('access.emailsHint')}
          value={emails}
          onChange={(e) => setEmails(e.target.value)}
          required
        />
        {error && <ErrorText>{error}</ErrorText>}
        <Button aria-busy={busy || undefined} size="lg" type="submit" disabled={busy || !info?.needed}>
          <ShieldCheck />
          {busy ? t('access.working') : t('access.submit')}
        </Button>
      </form>
      <p className="mt-6 text-sm text-muted-foreground">
        <a className="text-link underline" href={DEPLOY_GUIDE_URL} target="_blank" rel="noopener">
          {t('access.manual')}
        </a>
      </p>
    </Frame>
  )
}

// ------------------------------------------------------------------ setup

function SetupFlow() {
  const { t } = useI18n()
  const { email, setup, finishSetup } = useVault()
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [code, setCode] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = newPassphraseProblem(pass, confirm)
    if (problem === 'tooShort') return setError(t('unlock.tooShort', { n: MIN_PASSPHRASE }))
    if (problem === 'mismatch') return setError(t('unlock.mismatch'))
    setBusy(true)
    setError(null)
    try {
      setCode(await setup(pass))
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  if (code) {
    return (
      <Frame>
        <Heading>{t('unlock.recoveryTitle')}</Heading>
        <p className="mt-3 mb-6 text-muted-foreground">{t('unlock.recoveryBody')}</p>
        <RecoveryCodeSave code={code} email={email} doneLabel={t('unlock.open')} onDone={finishSetup} />
      </Frame>
    )
  }

  return (
    <Frame>
      <Heading>{t('unlock.setupTitle')}</Heading>
      <p className="mt-3 text-muted-foreground">{t('unlock.setupBody')}</p>
      <form onSubmit={submit} className="mt-8 grid gap-5">
        <Field
          label={t('unlock.passphrase')}
          reveal
          autoComplete="new-password"
          autoFocus
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          hint={t('unlock.passphraseHint', { n: MIN_PASSPHRASE })}
          // How far there is to go, as it's typed, until it's long enough.
          note={
            pass.length < MIN_PASSPHRASE ? (
              <p aria-live="polite" className="text-sm tabular-nums text-muted-foreground">
                {t('unlock.counter', { n: pass.length, min: MIN_PASSPHRASE })}
              </p>
            ) : null
          }
        />
        <Field
          label={t('unlock.confirmPassphrase')}
          reveal
          repeatOf={pass}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        {error && <ErrorText>{error}</ErrorText>}
        <Button aria-busy={busy || undefined} size="lg" type="submit" disabled={busy}>
          <KeyRound />
          {busy ? t('unlock.creatingKey') : t('unlock.createKey')}
        </Button>
      </form>
      <p className="mt-6 text-sm text-muted-foreground">{t('unlock.signedInAs', { email: email ?? '' })}</p>
    </Frame>
  )
}

// ------------------------------------------------------------------ locked

class InputError extends Error {}

function LockedFlow() {
  const { t } = useI18n()
  const { email, unlock, recover, offline, passkeys, passkeySupport, unlockWithPasskey, signOut } = useVault()
  const [mode, setMode] = useState<'pass' | 'recover'>('pass')
  const [pass, setPass] = useState('')
  const [code, setCode] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** "Not you? Sign out": changes still on this device (not yet sent) are counted first, and lost on sign-out. */
  const notYou = async () => {
    const unsent = (await localStore.allOutbox().catch(() => [])).length + (await createLocalStore(PROTECTED_DB).allOutbox().catch(() => [])).length
    const ok = await confirm({
      title: t('unlock.notYouTitle'),
      message: unsent ? t('nb.signOutUnsynced', { n: unsent }) : t('unlock.notYouBody'),
      confirmLabel: unsent ? (unsent === 1 ? t('nb.signOutLoseOne') : t('nb.signOutLose', { n: unsent })) : t('nb.signOut'),
      destructive: unsent > 0,
    })
    if (ok) await signOut()
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (mode === 'pass') {
        if (!pass) throw new InputError(t('unlock.enterPassphrase'))
        await unlock(pass)
      } else {
        if (!code.trim()) throw new InputError(t('unlock.enterRecoveryCode'))
        // Typed twice, as when it was first set: a typo here would lock you out again.
        const problem = newPassphraseProblem(next, repeat)
        if (problem === 'tooShort') throw new InputError(t('unlock.newTooShort', { n: MIN_PASSPHRASE }))
        if (problem === 'mismatch') throw new InputError(t('unlock.mismatch'))
        await recover(code, next)
      }
    } catch (err) {
      setError(err instanceof InputError ? err.message : messageOf(err, mode))
      setBusy(false)
    }
  }

  const passkeyFirst = mode === 'pass' && passkeySupport && passkeys.length > 0
  const withPasskey = async () => {
    setBusy(true)
    setError(null)
    try {
      await unlockWithPasskey()
    } catch (err) {
      if (!(err instanceof PasskeyCancelledError)) setError(t('unlock.passkeyFailed'))
      setBusy(false)
    }
  }

  return (
    <Frame>
      <Heading>{mode === 'pass' ? t('unlock.lockedTitle') : t('unlock.recoverTitle')}</Heading>
      <p className="mt-3 text-muted-foreground">{mode === 'pass' ? t('unlock.lockedBody') : t('unlock.recoverBody')}</p>
      {offline && (
        <p className="mt-4 flex gap-2.5 rounded-lg bg-muted px-3 py-2.5 text-sm text-muted-foreground">
          <CloudOff className="mt-0.5 size-4 shrink-0" />
          {mode === 'pass' ? t('unlock.offlineHint') : t('unlock.recoverOffline')}
        </p>
      )}
      <form onSubmit={submit} className="mt-8 grid gap-5">
        {/* A passkey on this device is the quicker way in: it comes first, the passphrase after it. */}
        {passkeyFirst && (
          <>
            <Button size="lg" type="button" disabled={busy} onClick={() => void withPasskey()}>
              <Fingerprint />
              {t('unlock.usePasskey')}
            </Button>
            <p aria-hidden className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
              {t('unlock.or')}
            </p>
          </>
        )}
        {mode === 'pass' ? (
          <Field
            label={t('unlock.passphrase')}
            reveal
            autoComplete="current-password"
            autoFocus
            value={pass}
            onChange={(e) => setPass(e.target.value)}
          />
        ) : (
          <>
            <Field
              label={t('unlock.recoveryCode')}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
              className="h-12 bg-surface font-mono text-base uppercase"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <Field
              label={t('unlock.newPassphrase')}
              reveal
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
            <Field
              label={t('unlock.repeatNewPassphrase')}
              reveal
              repeatOf={next}
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
            />
          </>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <Button aria-busy={busy || undefined} size="lg" type="submit" variant={passkeyFirst ? 'outline' : 'default'} disabled={busy}>
          <LockKeyhole />
          {busy ? t('unlock.decrypting') : mode === 'pass' ? t('unlock.unlock') : t('unlock.resetAndUnlock')}
        </Button>
      </form>
      <div className="mt-6 flex items-center justify-between gap-4 text-sm">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-muted-foreground">{email ? maskEmail(email) : null}</span>
          {/* Someone else's NoteFlare on a shared computer: sign out, after a warning if changes would be lost. */}
          <button
            type="button"
            className="-my-2 shrink-0 py-2 text-muted-foreground underline underline-offset-4 hover:text-foreground [@media(pointer:coarse)]:-my-3 [@media(pointer:coarse)]:py-3"
            onClick={() => void notYou()}
          >
            {t('unlock.notYou')}
          </button>
        </span>
        <button
          type="button"
          className="-my-2 shrink-0 py-2 text-link underline-offset-4 hover:underline [@media(pointer:coarse)]:-my-3 [@media(pointer:coarse)]:py-3"
          onClick={() => {
            setMode(mode === 'pass' ? 'recover' : 'pass')
            setError(null)
          }}
        >
          {mode === 'pass' ? t('unlock.forgot') : t('unlock.usePassphrase')}
        </button>
      </div>
    </Frame>
  )
}
