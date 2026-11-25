import { useEffect, useId, useState, type FormEvent } from 'react'
import { Check, Ellipsis, KeyRound, LogOut, Pencil, Trash2, UserPlus, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tooltip } from '@/components/ui/tooltip'
import { t as translate, useI18n } from '@/i18n'
import { api, ApiError } from '@/lib/api'
import { fingerprint, NOTE_COLORS, type NoteColor, type SpaceMeta } from '@/lib/crypto'
import { useIdentity } from '@/lib/identity'
import { useVault } from '@/lib/vault'
import { spaceName } from '@/lib/spaces'
import type { SpacesManager, SpaceView } from '@/lib/sync/spaces'
import { cn } from '@/lib/utils'
import { confirm } from '@/lib/confirm'
import { colorVar } from './noteColors'
import type { SpaceRole } from '../../shared/types'

const MAX_NAME = 80
type MemberRole = Exclude<SpaceRole, 'owner'>

const isColor = (c: unknown): c is NoteColor => (NOTE_COLORS as readonly unknown[]).includes(c)

/** A shared notebook's mark: people on a round tile of its color (categories are square). */
export function SpaceIcon({ color, className }: { color?: string; className?: string }) {
  const c = isColor(color) ? color : 'default'
  return (
    <span
      aria-hidden
      className={cn('grid size-6 shrink-0 place-items-center rounded-full [&_svg]:size-3.5', className)}
      style={{
        background: c === 'default' ? 'color-mix(in oklab, var(--foreground) 7%, transparent)' : colorVar(c),
        boxShadow: 'inset 0 0 0 1px color-mix(in oklab, var(--foreground) 8%, transparent)',
      }}
    >
      <Users />
    </span>
  )
}

/**
 * Leave a shared notebook, or delete it for everyone if it's yours, after asking. Resolves true once
 * it's done. `onDeparting` hears first, so the board doesn't announce the notebook as gone.
 */
export async function exitSpace(space: SpaceView, manager: SpacesManager, onDeparting: (id: string) => void): Promise<boolean> {
  const name = spaceName(space)
  const owner = space.info.role === 'owner'
  const ok = await confirm(
    owner
      ? { title: translate('sp.deleteTitle'), message: translate('sp.deleteConfirm', { name }), confirmLabel: translate('sp.deleteForEveryone'), destructive: true }
      : { title: translate('sp.leaveTitle'), message: translate('sp.leaveConfirm', { name }), confirmLabel: translate('sp.leave'), destructive: true },
  )
  if (!ok) return false
  onDeparting(space.id)
  try {
    await (owner ? manager.deleteSpace(space.id) : manager.leave(space.id))
    toast(owner ? translate('sp.deleted', { name }) : translate('sp.left', { name }))
    return true
  } catch {
    toast.error(navigator.onLine ? translate('sp.failed') : translate('sp.offline'))
    return false
  }
}

/**
 * A shared notebook's ⋯ menu, on its banner and its row in the sidebar: rename it (and its color),
 * see its people, and leave it, or delete it if it's yours. Each is left out where it doesn't apply.
 */
export function SpaceMenu({
  space,
  onRename,
  onPeople,
  onExit,
  variant = 'ghost',
}: {
  space: SpaceView
  /** Undefined when you can't rename it (a viewer, or a notebook that didn't open here). */
  onRename?: () => void
  onPeople?: () => void
  onExit: () => void
  variant?: 'ghost' | 'outline'
}) {
  const { t } = useI18n()
  const owner = space.info.role === 'owner'
  const label = t('sp.more', { name: spaceName(space) })
  return (
    <DropdownMenu>
      <Tooltip label={label}>
        <DropdownMenuTrigger asChild>
          <Button variant={variant} size="icon-sm" aria-label={label}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-52">
        {onRename && (
          <DropdownMenuItem onSelect={onRename}>
            <Pencil /> {t('sp.rename')}
          </DropdownMenuItem>
        )}
        {onPeople && (
          <DropdownMenuItem onSelect={onPeople}>
            <Users /> {t('sp.peopleButton')}
          </DropdownMenuItem>
        )}
        {(onRename || onPeople) && <DropdownMenuSeparator />}
        <DropdownMenuItem variant={owner ? 'destructive' : undefined} onSelect={onExit}>
          {owner ? <Trash2 /> : <LogOut />} {owner ? t('sp.delete') : t('sp.leave')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What the name dialog is for: a new shared notebook, or renaming one. Null when closed. */
export type SpaceDialogMode = { kind: 'new' } | { kind: 'edit'; id: string; meta: SpaceMeta } | null

/** Name and color of a shared notebook. The name is encrypted: the server never sees it. */
export function SpaceDialog({ mode, onClose, onSave }: { mode: SpaceDialogMode; onClose: () => void; onSave: (meta: SpaceMeta) => Promise<void> }) {
  const { t } = useI18n()
  const ids = useId()
  const initial = () => ({ name: mode?.kind === 'edit' ? mode.meta.name : '', color: mode?.kind === 'edit' && isColor(mode.meta.color) ? mode.meta.color : ('default' as NoteColor) })
  const [values, setValues] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(mode)
  if (mode !== shown) {
    setShown(mode)
    if (mode) setValues(initial())
  }
  const name = values.name.trim()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name || busy) return
    setBusy(true)
    try {
      await onSave({ ...(mode?.kind === 'edit' ? mode.meta : {}), name, color: values.color })
      onClose()
    } catch {
      toast.error(navigator.onLine ? t('sp.failed') : t('sp.offline'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={mode !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <SpaceIcon color={values.color} className="size-7 [&_svg]:size-4" />
            {mode?.kind === 'edit' ? t('sp.rename') : t('sp.new')}
          </DialogTitle>
          <DialogDescription>{mode?.kind === 'edit' ? t('sp.renameLead') : t('sp.newLead')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="grid gap-5">
          <div className="grid gap-1.5">
            <label htmlFor={`${ids}-name`} className="text-sm font-medium">
              {t('sp.name')}
            </label>
            <Input
              id={`${ids}-name`}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              value={values.name}
              maxLength={MAX_NAME}
              placeholder={t('sp.namePlaceholder')}
              enterKeyHint="done"
              onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))}
            />
          </div>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">{t('cat.color')}</legend>
            <div className="flex flex-wrap gap-1.5">
              {NOTE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={t(`color.${c}`)}
                  aria-label={t(`color.${c}`)}
                  aria-pressed={values.color === c}
                  onClick={() => setValues((v) => ({ ...v, color: c }))}
                  className="grid size-8 place-items-center rounded-full border-2 border-transparent outline-none transition-transform duration-150 hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-foreground/60"
                  style={{ background: colorVar(c), boxShadow: 'inset 0 0 0 1px color-mix(in oklab, var(--foreground) 14%, transparent)' }}
                >
                  {values.color === c && <Check className="size-4" />}
                </button>
              ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button aria-busy={busy || undefined} type="submit" disabled={!name || busy}>
              {mode?.kind === 'edit' ? t('cat.save') : t('sp.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A fingerprint in its four-per-row groups, as Your key shows it. */
function Fingerprint({ value, className }: { value: string; className?: string }) {
  const { t } = useI18n()
  return (
    <p className={cn('grid grid-cols-4 gap-x-3 gap-y-0.5 font-mono font-medium tracking-wider select-all', className)} aria-label={t('key.fingerprint')}>
      {value.split(' ').map((g, i) => (
        <span key={i}>{g}</span>
      ))}
    </p>
  )
}

const errorOf = (err: unknown) => (err instanceof ApiError ? ((err.body as { error?: string } | null)?.error ?? '') : '')

/**
 * Who's in a shared notebook, and what each can do. The owner adds people (after comparing
 * their key's fingerprint), changes roles and removes people; everyone can check a member's key.
 */
export function SpaceMembersDialog({
  space,
  manager,
  me,
  onClose,
  onRename,
  onDeparting,
  onOpenPeople,
}: {
  space: SpaceView | null
  manager: SpacesManager | null
  me: string
  onClose: () => void
  onRename: (space: SpaceView) => void
  /** You're about to leave or delete it: the board shouldn't announce it as gone. */
  onDeparting: (id: string) => void
  /** Administrators: open Settings → People, to let someone use NoteFlare before adding them here. */
  onOpenPeople?: () => void
}) {
  const { t } = useI18n()
  const { admin } = useVault()
  // Why the address can't be added, under the address box (not a toast behind the dialog).
  const [addError, setAddError] = useState<{ text: string; people?: boolean } | null>(null)
  const ids = useId()
  const identity = useIdentity()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<MemberRole>('editor')
  // The person being added, once their key is found: what they should see under Your key.
  const [found, setFound] = useState<{ email: string; publicKey: string; fingerprint: string } | null>(null)
  const [keys, setKeys] = useState<Record<string, string | 'missing'>>({})
  const [busy, setBusy] = useState(false)
  const open = space !== null

  useEffect(() => {
    if (open) return
    setEmail('')
    setFound(null)
    setKeys({})
    setAddError(null)
  }, [open])

  const info = space?.info
  const owner = info?.role === 'owner'
  const canRename = !!space?.meta && info?.role !== 'viewer'

  /** Why a change failed, in words. `who` is the address being added, for the messages that name it. */
  const failure = (err: unknown, who?: string): { text: string; people?: boolean } => {
    const code = errorOf(err)
    if (who && code === 'not_allowed') return admin ? { text: t('sp.notAllowedAdmin', { email: who }), people: true } : { text: t('sp.notAllowed', { email: who }) }
    if (who && (code === 'no_key' || (err instanceof ApiError && err.status === 404))) return { text: t('sp.notSetUp', { email: who, host: location.host }) }
    if (code === 'already_member') return { text: t('sp.alreadyMember') }
    if (code === 'too_many_members') return { text: t('sp.tooMany') }
    return { text: navigator.onLine ? t('sp.failed') : t('sp.offline') }
  }

  /**
   * Do one change; on failure, say why: under the address box when adding someone (`adding` is their
   * address), else in a toast.
   */
  // Controls stay enabled while a change saves (a disabled one would drop keyboard focus); a second click waits.
  const run = async (work: () => Promise<unknown>, done?: string, adding?: string) => {
    if (busy) return false
    setBusy(true)
    try {
      await work()
      if (done) toast(done)
      return true
    } catch (err) {
      const why = failure(err, adding)
      if (adding) setAddError(why)
      else toast.error(why.text)
      return false
    } finally {
      setBusy(false)
    }
  }

  const lookUp = (e: FormEvent) => {
    e.preventDefault()
    const who = email.trim().toLowerCase()
    if (!who || busy || !space) return
    if (who === me) return setAddError({ text: t('sp.notYourself') })
    if (space.info.members.some((m) => m.email === who)) return setAddError({ text: t('sp.alreadyMember') })
    setAddError(null)
    void run(async () => {
      const key = await api.getUserKey(who)
      setFound({ email: key.email, publicKey: key.publicKey, fingerprint: await fingerprint(key.publicKey) })
    }, undefined, who)
  }

  const add = () => {
    if (!found || !space || !manager) return
    void run(() => manager.addMember(space.id, found.email, role, found.publicKey), t('sp.addedToast', { who: found.email }), found.email).then((ok) => {
      if (!ok) return
      setFound(null)
      setEmail('')
    })
  }

  const showKey = async (who: string) => {
    if (keys[who]) return setKeys(({ [who]: _, ...rest }) => rest)
    try {
      const k = who === me && identity.status === 'ready' ? identity.fingerprint : await fingerprint((await api.getUserKey(who)).publicKey)
      setKeys((m) => ({ ...m, [who]: k }))
    } catch {
      setKeys((m) => ({ ...m, [who]: 'missing' }))
    }
  }

  const remove = async (who: string) => {
    if (!space || !manager) return
    if (!(await confirm({ title: t('sp.removeTitle'), message: t('sp.removeConfirm', { who }), confirmLabel: t('sp.removeFromNotebook'), destructive: true }))) return
    void run(() => manager.removeMember(space.id, who), t('sp.removed', { who }))
  }
  /** Leave it, or delete it if it's yours (the same as from its ⋯ menu). */
  const exit = async () => {
    if (!space || !manager || busy) return
    setBusy(true)
    const done = await exitSpace(space, manager, onDeparting)
    setBusy(false)
    if (done) onClose()
  }

  const roleName = (r: SpaceRole) => t(r === 'owner' ? 'sp.roleOwner' : r === 'editor' ? 'sp.roleEditor' : 'sp.roleViewer')

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="sm:max-w-lg"
        // The owner starts in the address box (adding people is why they're here); others on the
        // dialog itself, not on a button whose tooltip would then take the first Escape.
        onOpenAutoFocus={(e) => {
          if (owner && space?.meta) return
          e.preventDefault()
          ;(e.currentTarget as HTMLElement).focus()
        }}
      >
        {space && info && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2.5 pr-8">
                <SpaceIcon color={space.meta?.color} className="size-7 [&_svg]:size-4" />
                <span className="truncate">{spaceName(space)}</span>
                {canRename && (
                  <Tooltip label={t('sp.rename')}>
                    <Button variant="ghost" size="icon-sm" aria-label={t('sp.rename')} onClick={() => onRename(space)}>
                      <Pencil />
                    </Button>
                  </Tooltip>
                )}
              </DialogTitle>
              <DialogDescription>{t('sp.membersLead')}</DialogDescription>
            </DialogHeader>

            {!space.meta && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm">{t('sp.cantOpen')}</p>}

            <section className="grid gap-1" aria-labelledby={`${ids}-people`}>
              <h3 id={`${ids}-people`} className="text-sm font-medium">
                {t('sp.people', { n: info.members.length })}
              </h3>
              <ul className="-mx-2 grid">
                {info.members.map((m) => {
                  const key = keys[m.email]
                  return (
                    <li key={m.email} className="grid gap-1 rounded-lg px-2 py-1.5 hover:bg-accent/50">
                      <div className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-semibold">
                          {m.email[0]?.toUpperCase()}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm" title={m.email}>
                          {m.email}
                          {m.email === me && <span className="text-muted-foreground"> · {t('sp.you')}</span>}
                        </span>
                        <Tooltip label={t('sp.checkKey')}>
                          <Button variant="ghost" size="icon-sm" aria-label={t('sp.checkKeyOf', { who: m.email })} aria-expanded={!!key} onClick={() => void showKey(m.email)}>
                            <KeyRound />
                          </Button>
                        </Tooltip>
                        {owner && m.role !== 'owner' ? (
                          <>
                            <select
                              aria-label={t('sp.roleOf', { who: m.email })}
                              value={m.role}
                              onChange={(e) => void run(() => manager!.setRole(space.id, m.email, e.target.value as MemberRole))}
                              className="h-8 rounded-md border border-input bg-transparent px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <option value="editor">{t('sp.roleEditor')}</option>
                              <option value="viewer">{t('sp.roleViewer')}</option>
                            </select>
                            <Tooltip label={t('sp.remove')}>
                              <Button variant="ghost" size="icon-sm" aria-label={t('sp.removeWho', { who: m.email })} onClick={() => void remove(m.email)}>
                                <X />
                              </Button>
                            </Tooltip>
                          </>
                        ) : (
                          <span className="px-2 text-sm text-muted-foreground">{roleName(m.role)}</span>
                        )}
                      </div>
                      {key && (
                        <div className="ml-9 rounded-md bg-foreground/[0.05] px-3 py-2 text-xs animate-in fade-in-0 duration-150">
                          {key === 'missing' ? t('sp.keyMissing') : <Fingerprint value={key} className="text-sm" />}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
              <p className="text-xs text-muted-foreground">{t('sp.rolesHelp')}</p>
            </section>

            {owner && space.meta && (
              <section className="grid gap-2 border-t pt-4" aria-labelledby={`${ids}-add`}>
                <h3 id={`${ids}-add`} className="text-sm font-medium">
                  {t('sp.add')}
                </h3>
                {found ? (
                  <div className="grid gap-3 animate-in fade-in-0 duration-150">
                    <p className="text-sm text-muted-foreground">{t('sp.compare', { who: found.email })}</p>
                    <div className="rounded-xl bg-foreground/[0.05] px-4 py-3">
                      <p className="text-xs text-muted-foreground">{found.email}</p>
                      <Fingerprint value={found.fingerprint} className="mt-1 text-lg" />
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="ghost" onClick={() => setFound(null)} disabled={busy}>
                        {t('common.cancel')}
                      </Button>
                      <Button aria-busy={busy || undefined} onClick={add} disabled={busy}>
                        <UserPlus /> {role === 'editor' ? t('sp.addEditor') : t('sp.addViewer')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={lookUp} className="flex flex-wrap gap-2">
                    <label htmlFor={`${ids}-email`} className="sr-only">
                      {t('sp.email')}
                    </label>
                    <Input
                      id={`${ids}-email`}
                      autoFocus
                      type="email"
                      autoComplete="off"
                      inputMode="email"
                      enterKeyHint="next"
                      placeholder={t('sp.emailPlaceholder')}
                      value={email}
                      onChange={(e) => (setEmail(e.target.value), setAddError(null))}
                      aria-invalid={addError ? true : undefined}
                      aria-describedby={addError ? `${ids}-error` : undefined}
                      className="min-w-48 flex-1"
                    />
                    <select
                      aria-label={t('sp.role')}
                      value={role}
                      onChange={(e) => setRole(e.target.value as MemberRole)}
                      className="h-9 rounded-md border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="editor">{t('sp.roleEditor')}</option>
                      <option value="viewer">{t('sp.roleViewer')}</option>
                    </select>
                    <Button type="submit" variant="outline" disabled={!email.trim() || busy}>
                      {t('sp.next')}
                    </Button>
                  </form>
                )}
                {addError && (
                  <div id={`${ids}-error`} role="alert" className="grid justify-items-start gap-1 text-sm text-destructive">
                    <p className="text-pretty">{addError.text}</p>
                    {addError.people && onOpenPeople && (
                      <button type="button" className="text-link underline" onClick={onOpenPeople}>
                        {t('sp.openPeople')}
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}

            <DialogFooter className="border-t pt-4 sm:justify-between">
              {owner ? (
                <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => void exit()} disabled={busy}>
                  <Trash2 /> {t('sp.delete')}
                </Button>
              ) : (
                <Button variant="ghost" onClick={() => void exit()} disabled={busy}>
                  <LogOut /> {t('sp.leave')}
                </Button>
              )}
              <Button variant="outline" onClick={onClose}>
                {t('common.close')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
