import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { Check, Copy, Ellipsis, FolderInput, LogOut, Pencil, Send, ShieldCheck, Trash2, UserPlus, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Tooltip } from '@/components/ui/tooltip'
import { t as translate, useI18n } from '@/i18n'
import { api, ApiError } from '@/lib/api'
import { fingerprint, NOTE_COLORS, type NoteColor, type SpaceMeta } from '@/lib/crypto'
import { fingerprintBlocks, fingerprintWords } from '@/lib/fingerprintWords'
import { useIdentity } from '@/lib/identity'
import { setVerified, useVerifiedKeys } from '@/lib/verified'
import { useVault } from '@/lib/vault'
import { spaceName } from '@/lib/spaces'
import type { SpacesManager, SpaceView } from '@/lib/sync/spaces'
import { cn } from '@/lib/utils'
import { confirm } from '@/lib/confirm'
import { colorVar } from './noteColors'
import type { SpaceInvite, SpaceRole } from '../../shared/types'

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
      <DialogContent className="desk:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <SpaceIcon color={values.color} className="size-7 [&_svg]:size-4" />
            {mode?.kind === 'edit' ? t('sp.rename') : t('sp.new')}
          </DialogTitle>
          <DialogDescription>
            {mode?.kind === 'edit' ? (
              t('sp.renameLead')
            ) : (
              <>
                <span className="block font-medium text-foreground">{t('sp.newIntro')}</span>
                <span className="mt-1 block">{t('sp.newLead')}</span>
              </>
            )}
          </DialogDescription>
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

/** A fingerprint in blocks of four characters, four to a row, as Your key shows it. */
function Fingerprint({ value, className }: { value: string; className?: string }) {
  const { t } = useI18n()
  return (
    <p className={cn('grid grid-cols-4 gap-x-3 gap-y-0.5 font-mono font-medium tracking-wider select-all', className)} aria-label={t('key.fingerprint')}>
      {fingerprintBlocks(value).map((g, i) => (
        <span key={i}>{g}</span>
      ))}
    </p>
  )
}

/** A key to compare: whose it is, its fingerprint and its four words. */
function KeyToCompare({ title, value }: { title: string; value: string }) {
  const { t } = useI18n()
  const [words, setWords] = useState<string[] | null>(null)
  useEffect(() => {
    let live = true
    void fingerprintWords(value).then((w) => live && setWords(w))
    return () => {
      live = false
    }
  }, [value])
  return (
    <div className="grid gap-1 rounded-lg bg-foreground/[0.05] px-3 py-2">
      <p className="text-xs text-muted-foreground">{title}</p>
      <Fingerprint value={value} className="text-sm" />
      {words && (
        <p className="text-sm">
          <span className="text-muted-foreground">{t('sp.inWords')}: </span>
          <span className="font-medium">{words.join(' · ')}</span>
        </p>
      )}
    </div>
  )
}

const errorOf = (err: unknown) => (err instanceof ApiError ? ((err.body as { error?: string } | null)?.error ?? '') : '')

/** What an invitee is sent: where to go and the two steps, in plain words. */
export const inviteMessage = (name: string, email: string, url: string) => translate('sp.inviteMessage', { name, email, url })

/** Why adding someone failed, under the address box: the words, and what can be done there. */
type AddProblem = { text: string; people?: boolean; invite?: string }

/**
 * Who's in a shared notebook, and what each can do. The owner adds people (at once, once their key
 * is found), invites those who haven't set up NoteFlare yet, changes roles and removes people;
 * everyone can verify a member's key by comparing fingerprints, which is remembered on this device.
 */
export function SpaceMembersDialog({
  space,
  manager,
  me,
  onClose,
  onRename,
  onDeparting,
  onOpenPeople,
  onMoveNotes,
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
  /** Open the picker to move your own notes into this notebook. Left out: no such button. */
  onMoveNotes?: (space: SpaceView) => void
}) {
  const { t } = useI18n()
  const { admin } = useVault()
  // Why the address can't be added, under the address box (not a toast behind the dialog).
  const [addError, setAddError] = useState<AddProblem | null>(null)
  const ids = useId()
  const identity = useIdentity()
  const verified = useVerifiedKeys(me)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<MemberRole>('editor')
  // Each member's key fingerprint, as the server gives their key now ('missing' when it has none).
  const [keys, setKeys] = useState<Record<string, string | 'missing'>>({})
  // The member whose key is open for comparing.
  const [verifying, setVerifying] = useState<string | null>(null)
  const [invites, setInvites] = useState<SpaceInvite[]>([])
  const [busy, setBusy] = useState(false)
  const open = space !== null

  useEffect(() => {
    if (open) return
    setEmail('')
    setKeys({})
    setVerifying(null)
    setInvites([])
    setAddError(null)
  }, [open])

  const info = space?.info
  const owner = info?.role === 'owner'
  const canRename = !!space?.meta && info?.role !== 'viewer'
  const spaceId = space?.id ?? null
  const memberList = info?.members.map((m) => m.email).join(',') ?? ''

  // Everyone's key, to say whether you've verified it (a changed key reads as not verified).
  useEffect(() => {
    if (!open || !memberList) return
    let live = true
    for (const who of memberList.split(',')) {
      if (who === me) continue
      api.getUserKey(who).then(
        async (k) => {
          const fp = await fingerprint(k.publicKey)
          if (live) setKeys((m) => (m[who] === fp ? m : { ...m, [who]: fp }))
        },
        () => live && setKeys((m) => ({ ...m, [who]: 'missing' })),
      )
    }
    return () => {
      live = false
    }
  }, [open, memberList, me])

  const loadInvites = useCallback(async () => {
    if (!spaceId) return
    try {
      setInvites(await api.listSpaceInvites(spaceId))
    } catch {
      /* offline: the list shows again next time */
    }
  }, [spaceId])
  useEffect(() => {
    if (open && owner) void loadInvites()
  }, [open, owner, memberList, loadInvites])

  /** Why a change failed, in words. `who` is the address being added, for the messages that name it. */
  const failure = (err: unknown, who?: string): AddProblem => {
    const code = errorOf(err)
    if (who && code === 'not_allowed') return admin ? { text: t('sp.notAllowedAdmin', { email: who }), people: true } : { text: t('sp.notAllowed', { email: who }) }
    if (who && (code === 'no_key' || (err instanceof ApiError && err.status === 404))) return { text: t('sp.notSetUpInvite', { email: who }), invite: who }
    if (code === 'already_member') return { text: t('sp.alreadyMember') }
    if (code === 'too_many_members') return { text: t('sp.tooMany') }
    if (code === 'too_many_invites') return { text: t('sp.tooManyInvites') }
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

  /** Find their key and add them at once; verifying it is a separate, optional step. */
  const add = (e: FormEvent) => {
    e.preventDefault()
    const who = email.trim().toLowerCase()
    if (!who || busy || !space || !manager) return
    if (who === me) return setAddError({ text: t('sp.notYourself') })
    if (space.info.members.some((m) => m.email === who)) return setAddError({ text: t('sp.alreadyMember') })
    setAddError(null)
    void run(
      async () => {
        const key = await api.getUserKey(who)
        await manager.addMember(space.id, key.email, role, key.publicKey)
      },
      t('sp.addedToast', { who }),
      who,
    ).then((ok) => ok && setEmail(''))
  }

  /** They haven't set up NoteFlare: keep them as an invite, to add once they have. */
  const invite = (who: string) => {
    if (!space) return
    void run(() => api.inviteToSpace(space.id, who, role), t('sp.invited', { email: who }), who).then((ok) => {
      if (!ok) return
      setEmail('')
      setAddError(null)
      void loadInvites()
    })
  }

  const addInvited = (i: SpaceInvite) => {
    if (!space || !manager) return
    void run(() => manager.addMember(space.id, i.email, i.role), t('sp.addedToast', { who: i.email })).then(() => void loadInvites())
  }

  const removeInvite = (i: SpaceInvite) => {
    if (!space) return
    void run(() => api.removeSpaceInvite(space.id, i.email), t('sp.inviteRemoved', { email: i.email })).then(() => void loadInvites())
  }

  const copyInvite = async (i: SpaceInvite) => {
    if (!space) return
    try {
      await navigator.clipboard.writeText(inviteMessage(spaceName(space), i.email, location.origin))
      toast(t('sp.inviteCopied'))
    } catch {
      toast.error(t('sp.failed'))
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
  const mine = identity.status === 'ready' ? identity.fingerprint : null
  const selectClass = 'h-9 rounded-md border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring'

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto desk:max-w-lg"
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

            {onMoveNotes && space.meta && info.role !== 'viewer' && (
              <Button variant="outline" className="justify-self-start" onClick={() => onMoveNotes(space)}>
                <FolderInput /> {t('sp.moveNotesInto', { name: spaceName(space) })}
              </Button>
            )}

            <section className="grid gap-1" aria-labelledby={`${ids}-people`}>
              <h3 id={`${ids}-people`} className="text-sm font-medium">
                {t('sp.people', { n: info.members.length })}
              </h3>
              <ul className="-mx-2 grid">
                {info.members.map((m) => {
                  const key = keys[m.email]
                  const isMe = m.email === me
                  const checked = !isMe && !!key && key !== 'missing' && verified(m.email, key)
                  const panel = verifying === m.email
                  return (
                    <li key={m.email} className="grid gap-1 rounded-lg px-2 py-1.5 hover:bg-accent/50">
                      <div className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-semibold">
                          {m.email[0]?.toUpperCase()}
                        </span>
                        <span className="grid min-w-0 flex-1">
                          <span className="truncate text-sm" title={m.email}>
                            {m.email}
                            {isMe && <span className="text-muted-foreground"> · {t('sp.you')}</span>}
                          </span>
                          {!isMe && (
                            <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                              {checked ? (
                                <span className="inline-flex items-center gap-1">
                                  <ShieldCheck aria-hidden className="size-3.5" /> {t('sp.verified')}
                                </span>
                              ) : (
                                <span>{t('sp.notVerified')}</span>
                              )}
                              <button
                                type="button"
                                className="text-link underline-offset-2 hover:underline"
                                aria-expanded={panel}
                                aria-controls={`${ids}-verify-${m.email}`}
                                aria-label={t('sp.verifyNowOf', { who: m.email })}
                                onClick={() => setVerifying(panel ? null : m.email)}
                              >
                                {checked ? t('sp.showKey') : t('sp.verifyNow')}
                              </button>
                            </span>
                          )}
                        </span>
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
                      {panel && (
                        <div id={`${ids}-verify-${m.email}`} className="ml-9 grid gap-2 text-sm animate-in fade-in-0 duration-150">
                          {!key ? null : key === 'missing' ? (
                            <p className="text-xs">{t('sp.keyMissing')}</p>
                          ) : (
                            <>
                              <p className="text-pretty text-muted-foreground">{t('sp.verifyLead', { who: m.email })}</p>
                              <KeyToCompare title={t('sp.theirKey', { who: m.email })} value={key} />
                              {mine && <KeyToCompare title={t('sp.yourKeyAsSeen')} value={mine} />}
                              <div className="flex flex-wrap gap-2">
                                {checked ? (
                                  <Button variant="ghost" size="sm" onClick={() => setVerified(me, m.email, key, false)}>
                                    {t('sp.markUnverified')}
                                  </Button>
                                ) : (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      setVerified(me, m.email, key, true)
                                      setVerifying(null)
                                      toast(t('sp.verifiedToast', { who: m.email }))
                                    }}
                                  >
                                    <ShieldCheck /> {t('sp.markVerified')}
                                  </Button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
              <p className="text-xs text-muted-foreground">{t('sp.rolesHelp')}</p>
            </section>

            {owner && invites.length > 0 && (
              <section className="grid gap-1" aria-labelledby={`${ids}-invites`}>
                <h3 id={`${ids}-invites`} className="text-sm font-medium">
                  {t('sp.pending')}
                </h3>
                <ul className="-mx-2 grid">
                  {invites.map((i) => (
                    <li key={i.email} className="grid gap-1 rounded-lg px-2 py-1.5">
                      <span className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full border border-dashed text-xs font-semibold text-muted-foreground">
                          {i.email[0]?.toUpperCase()}
                        </span>
                        <span className="min-w-0 flex-1 text-sm text-pretty">
                          {i.ready ? t('sp.isReady', { email: i.email }) : t('sp.waitingFor', { email: i.email })}
                          <span className="text-muted-foreground"> · {roleName(i.role)}</span>
                        </span>
                      </span>
                      <span className="ml-9 flex flex-wrap gap-1">
                        {i.ready && space.meta ? (
                          <Button size="sm" onClick={() => addInvited(i)}>
                            <UserPlus /> {t('sp.addNow')}
                          </Button>
                        ) : (
                          <Button variant="outline" size="sm" onClick={() => void copyInvite(i)}>
                            <Copy /> {t('sp.copyInvite')}
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" aria-label={t('sp.removeInviteFor', { email: i.email })} onClick={() => removeInvite(i)}>
                          {t('sp.remove')}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {owner && space.meta && (
              <section className="grid gap-2 border-t pt-4" aria-labelledby={`${ids}-add`}>
                <h3 id={`${ids}-add`} className="text-sm font-medium">
                  {t('sp.add')}
                </h3>
                <form onSubmit={add} className="grid gap-2">
                  <div className="flex flex-wrap items-start gap-2">
                    <Field
                      label={t('sp.email')}
                      className="min-w-48 flex-1"
                      error={
                        addError && (
                          <>
                            <p className="text-pretty">{addError.text}</p>
                            {addError.invite && (
                              <Button type="button" size="sm" variant="outline" className="text-foreground" onClick={() => invite(addError.invite!)}>
                                <Send /> {t('sp.invite')}
                              </Button>
                            )}
                            {addError.people && onOpenPeople && (
                              <button type="button" className="text-link underline" onClick={onOpenPeople}>
                                {t('sp.openPeople')}
                              </button>
                            )}
                          </>
                        )
                      }
                    >
                      {(c) => (
                        <Input
                          {...c}
                          autoFocus
                          type="email"
                          autoComplete="off"
                          inputMode="email"
                          enterKeyHint="send"
                          placeholder={t('sp.emailPlaceholder')}
                          value={email}
                          onChange={(e) => (setEmail(e.target.value), setAddError(null))}
                        />
                      )}
                    </Field>
                    <Field label={t('sp.role')}>
                      {(c) => (
                        <select {...c} value={role} onChange={(e) => setRole(e.target.value as MemberRole)} className={selectClass}>
                          <option value="editor">{t('sp.roleEditor')}</option>
                          <option value="viewer">{t('sp.roleViewer')}</option>
                        </select>
                      )}
                    </Field>
                    <Button type="submit" aria-busy={busy || undefined} className="mt-[1.625rem]" disabled={!email.trim() || busy}>
                      <UserPlus /> {t('sp.addButton')}
                    </Button>
                  </div>
                </form>
              </section>
            )}

            <DialogFooter className="border-t pt-4 desk:justify-between">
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
