import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { Copy, ExternalLink, Link2, ShieldCheck, UserPlus, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { api, ApiError, linkUrl, type InviteInfo, type NewLink, type PeopleList } from '@/lib/api'
import { useVault } from '@/lib/vault'
import { confirm } from '@/lib/confirm'
import { shortDate } from '@/lib/time'

const ZERO_TRUST_URL = 'https://one.dash.cloudflare.com/'

/** The same check the server makes (worker/people.ts normalizeEntry), so mistakes show before sending. */
export function plausibleEntry(input: string): string | null {
  const s = input.trim().toLowerCase()
  if (!s || s.length > 254) return null
  return /^([^\s@,;<>"]+)?@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(s) ? s : null
}

/**
 * Settings → People: who may use this NoteFlare. Administrators (ALLOWED_EMAILS) are listed first and
 * can't be removed; the people they added can. With no administrators the list is read-only and says
 * how to start managing it.
 */
/**
 * A link just made (built-in sign-in): shown once, with Copy. Its token is after #, so it reaches the
 * server only as the hash it keeps.
 */
function LinkBox({ email, link }: { email: string; link: NewLink }) {
  const { t } = useI18n()
  const url = linkUrl(link.token)
  return (
    <div role="status" className="grid gap-2 rounded-lg bg-primary/10 px-3 py-2.5 text-sm text-pretty">
      <p>{t(link.kind === 'join' ? 'people.linkJoin' : 'people.linkSignIn', { email, date: shortDate(link.expiresAt) })}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md bg-background px-2 py-1.5 font-mono text-xs">{url}</code>
        <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(url).then(() => toast(t('people.linkCopied')))}>
          <Copy /> {t('people.copyLink')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('people.linkOnce')}</p>
    </div>
  )
}

/** Where someone's latest link stands. */
function linkState(t: ReturnType<typeof useI18n>['t'], inv: InviteInfo | undefined): string | null {
  if (!inv) return null
  if (inv.usedAt) return t(inv.kind === 'join' ? 'people.joined' : 'people.linkUsed', { date: shortDate(inv.usedAt) })
  if (inv.expiresAt <= Date.now()) return t('people.linkExpired')
  return t('people.linkPending', { date: shortDate(inv.expiresAt) })
}

export function PeopleSettings({ managed }: { managed: boolean }) {
  const { t } = useI18n()
  const { login, email: me } = useVault()
  const builtin = login === 'builtin'
  const [link, setLink] = useState<{ email: string; link: NewLink } | null>(null)
  const inputId = useId()
  const errorId = useId()
  const [list, setList] = useState<PeopleList | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoadError(false)
    try {
      setList(await api.listPeople())
    } catch {
      setLoadError(true)
    }
  }, [])
  useEffect(() => {
    if (managed) void load()
  }, [managed, load])

  if (!managed) return <p className="rounded-xl border bg-muted/40 p-4 text-sm text-pretty">{t(builtin ? 'people.readOnlyBuiltin' : 'people.readOnly')}</p>

  /** A new link for someone (replacing an unused one): to join, or to sign in once if they have a vault. */
  const newLink = async (who: string) => {
    try {
      setLink({ email: who, link: await api.newLink(who) })
      setAdded(null)
      await load()
    } catch {
      toast.error(t('people.failed'))
    }
  }

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const entry = plausibleEntry(email)
    if (!entry) return setError(t('people.invalid'))
    setBusy(true)
    setError(null)
    try {
      const person = await api.addPerson(entry)
      setEmail('')
      setAdded(person.invite ? null : entry)
      setLink(person.invite ? { email: entry, link: person.invite } : null)
      await load()
    } catch (err) {
      const code = err instanceof ApiError ? (err.body as { error?: string } | null)?.error : undefined
      setError(
        code === 'already_added'
          ? t('people.already', { email: entry })
          : code === 'is_admin'
            ? t('people.isAdmin', { email: entry })
            : code === 'invalid_email'
              ? t('people.invalid')
              : t('people.failed'),
      )
    } finally {
      setBusy(false)
    }
  }

  const remove = async (who: string) => {
    if (!(await confirm({ title: t('people.removeTitle', { email: who }), message: t('people.removeBody'), confirmLabel: t('people.remove'), destructive: true }))) return
    try {
      await api.removePerson(who)
      setAdded((a) => (a === who ? null : a))
      toast(t('people.removed', { email: who }))
      await load()
    } catch {
      toast.error(t('people.failed'))
    }
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm text-pretty text-muted-foreground">{t('people.lead')}</p>

      <form onSubmit={add} className="grid gap-1.5" noValidate>
        <label htmlFor={inputId} className="text-sm font-medium">
          {t('people.addLabel')}
        </label>
        <div className="flex gap-2">
          <Input
            id={inputId}
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(e) => (setEmail(e.target.value), setError(null))}
            placeholder="name@example.com"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : `${errorId}-hint`}
          />
          <Button type="submit" aria-busy={busy || undefined} disabled={!email.trim()}>
            <UserPlus /> {t('people.add')}
          </Button>
        </div>
        {error ? (
          <p id={errorId} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : (
          <p id={`${errorId}-hint`} className="text-xs text-muted-foreground">
            {t('people.addHint')}
          </p>
        )}
        {added && (
          <p role="status" className="rounded-lg bg-primary/10 px-3 py-2 text-sm text-pretty">
            {t(builtin ? 'people.addedDomain' : 'people.added', { email: added, host: location.host })}
          </p>
        )}
        {link && <LinkBox email={link.email} link={link.link} />}
      </form>

      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          {t('people.loadFailed')}{' '}
          <button type="button" className="text-link underline" onClick={() => void load()}>
            {t('common.retry')}
          </button>
        </p>
      )}
      {list && (
        <ul className="grid gap-1" aria-label={t('people.title')}>
          {list.admins.map((a) => (
            <li key={a} className="flex min-w-0 items-center gap-3 rounded-xl px-3 py-2.5">
              <ShieldCheck aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-medium">{a}</span>
                {builtin && linkState(t, list.invites?.find((i) => i.email === a)) && (
                  <span className="truncate text-xs text-muted-foreground">{linkState(t, list.invites?.find((i) => i.email === a))}</span>
                )}
              </span>
              <span className="shrink-0 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs">{t('people.admin')}</span>
              {/* Another administrator who lost every way in (not a "@domain", not yourself). */}
              {builtin && !a.startsWith('@') && a !== me && (
                <Button variant="outline" size="sm" aria-label={t('people.newLinkNamed', { email: a })} onClick={() => void newLink(a)}>
                  <Link2 /> {t('people.newLink')}
                </Button>
              )}
            </li>
          ))}
          {list.people.map((p) => (
            <li key={p.email} className="flex min-w-0 items-center gap-3 rounded-xl px-3 py-2.5">
              <UserRound aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-medium">{p.email}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {(builtin && linkState(t, list.invites?.find((i) => i.email === p.email))) || t('people.addedBy', { who: p.addedBy, date: shortDate(p.addedAt) })}
                </span>
              </span>
              {builtin && !p.email.startsWith('@') && (
                <Button variant="outline" size="sm" aria-label={t('people.newLinkNamed', { email: p.email })} onClick={() => void newLink(p.email)}>
                  <Link2 /> {t('people.newLink')}
                </Button>
              )}
              <Button variant="outline" size="sm" aria-label={t('people.removeNamed', { email: p.email })} onClick={() => void remove(p.email)}>
                {t('people.remove')}
              </Button>
            </li>
          ))}
          {!list.people.length && <li className="px-3 py-1 text-sm text-muted-foreground">{t('people.none')}</li>}
        </ul>
      )}
      {list && <p className="text-xs text-muted-foreground">{t('people.adminsHint')}</p>}

      {builtin ? (
        <p className="rounded-xl border bg-muted/40 p-4 text-sm text-pretty">{t('people.explainBuiltin')}</p>
      ) : (
        <div className="rounded-xl border bg-muted/40 p-4 text-sm text-pretty">
          <p>{t('people.explain')}</p>
          <a href={ZERO_TRUST_URL} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-link underline">
            {t('people.openZeroTrust')} <ExternalLink aria-hidden className="size-3.5" />
          </a>
        </div>
      )}
    </div>
  )
}
