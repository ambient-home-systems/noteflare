import { useEffect, useMemo, useState } from 'react'
import { Copy, KeyRound, Link2, RefreshCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { api } from '@/lib/api'
import { confirmRevokeLink } from './ConfirmDialog'
import type { Note, NotePatch } from '@/lib/notes'
import { createShareLink, ownerSecret, shareOrigin, shareUrl, updateShareLink } from '@/lib/share'
import { pictureKeys, sharePictures } from '@/lib/sharePictures'
import { upgradeAttachment, useAttachments } from '@/lib/attachments'
import { shortDate } from '@/lib/time'
import { useI18n } from '@/i18n'
import { useVault } from '@/lib/vault'
import type { ShareInfo } from '../../shared/types'
import { LinkTools } from './LinkTools'

type Expiry = '1' | '7' | '30' | 'never'

/** A link the owner can copy again: its address, and its password for a password link. */
interface Opened {
  url: string
  password?: string
}

/**
 * Create, copy, update and revoke read-only links to one note (docs/PLAN.md sections 4 and 19): an
 * expiry, an optional password, and the note's pictures when wanted. Each link shows when it was made
 * or last updated, and offers its QR code.
 */
export function ShareDialog({ note, open, onOpenChange, onChange }: { note: Note; open: boolean; onOpenChange: (o: boolean) => void; onChange?: (patch: NotePatch) => void }) {
  const { t } = useI18n()
  const { dek } = useVault()
  const storage = useAttachments()?.enabled ?? false
  const [expiry, setExpiry] = useState<Expiry>('7')
  const [password, setPassword] = useState('')
  const [withPictures, setWithPictures] = useState(true)
  const [made, setMade] = useState<Opened | null>(null)
  const [links, setLinks] = useState<ShareInfo[]>([])
  /** Each link's address (and password), from the owner's copies: to copy it again or show its QR code. */
  const [opened, setOpened] = useState<Record<string, Opened>>({})
  const [busy, setBusy] = useState(false)
  const [updating, setUpdating] = useState<string | null>(null)
  const pictures = useMemo(() => (storage ? sharePictures(note.body).length : 0), [storage, note.body])

  useEffect(() => {
    if (!open) return
    setMade(null)
    setPassword('')
    setWithPictures(true)
    api
      .listShares()
      .then((all) => setLinks(all.filter((s) => s.noteId === note.id)))
      .catch(() => setLinks([]))
  }, [open, note.id])

  // The owner's copies of each link's key or password, opened with the data key (never sent anywhere).
  useEffect(() => {
    if (!dek || !links.length) return
    let live = true
    void Promise.all(
      links.map(async (s) => {
        const secret = await ownerSecret(dek, s).catch(() => null)
        if (!secret) return null
        const url = shareUrl(s.id, 'key' in secret ? secret.key : undefined, shareOrigin())
        return [s.id, { url, ...('password' in secret && { password: secret.password }) }] as const
      }),
    ).then((all) => live && setOpened(Object.fromEntries(all.filter((x) => x !== null))))
    return () => {
      live = false
    }
  }, [dek, links])

  const copy = async (u: string) => {
    try {
      await navigator.clipboard.writeText(u)
      toast(t('share.copied'))
    } catch {
      /* the link stays selectable in the field */
    }
  }

  /** The pictures' keys, saving older ones again first (the note then points at the new files). */
  const keysFor = async (includeOld: boolean) => {
    if (!dek) return { body: note.body, files: {}, skipped: 0 }
    const keys = await pictureKeys(dek, note.body, includeOld && onChange ? { upgrade: (id, alt) => upgradeAttachment(dek, id, alt) } : {})
    if (keys.body !== note.body) onChange?.({ body: keys.body })
    if (keys.skipped) toast(t('share.picturesSkipped', { n: keys.skipped }))
    return keys
  }

  const create = async () => {
    setBusy(true)
    try {
      const pics = withPictures && pictures ? await keysFor(true) : null
      const res = await createShareLink({ ...note, body: pics?.body ?? note.body }, expiry === 'never' ? null : (Number(expiry) as 1 | 7 | 30), dek ?? undefined, {
        password: password || undefined,
        files: pics?.files,
      })
      setMade({ url: res.url, ...(password && { password }) })
      setLinks((l) => [res.info, ...l])
      setPassword('')
      await copy(res.url)
    } catch {
      toast.error(note.version ? t('share.failed') : t('share.notSaved'))
    } finally {
      setBusy(false)
    }
  }

  /** "Update link": the note as it is now, at the same address. Its pictures again if it had some. */
  const update = async (s: ShareInfo) => {
    if (!dek) return
    setUpdating(s.id)
    try {
      const pics = s.files ? await keysFor(true) : null
      const info = await updateShareLink(dek, s, { title: note.title, body: pics?.body ?? note.body }, { files: pics?.files })
      if (!info) return void toast.error(t('share.cantUpdate'))
      setLinks((l) => l.map((x) => (x.id === info.id ? info : x)))
      toast(t('share.updated'))
    } catch {
      toast.error(t('share.updateFailed'))
    } finally {
      setUpdating(null)
    }
  }

  const revoke = async (id: string) => {
    if (!(await confirmRevokeLink())) return
    try {
      await api.revokeShare(id)
      setLinks((l) => l.filter((s) => s.id !== id))
      if (made?.url.includes(`/s/${id}`)) setMade(null)
      toast(t('share.revoked'))
    } catch {
      toast.error(t('share.revokeFailed'))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Clicks inside must not reach the note card underneath. */}
      <DialogContent className="max-h-[calc(var(--vvh,100dvh)-2rem)] overflow-y-auto" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{t('share.title')}</DialogTitle>
          <DialogDescription>{t('share.body')}</DialogDescription>
        </DialogHeader>
        <Segmented
          label={t('share.expires')}
          value={expiry}
          onChange={setExpiry}
          options={[
            { value: '1', label: t('share.day1') },
            { value: '7', label: t('share.day7') },
            { value: '30', label: t('share.day30') },
            { value: 'never', label: t('share.never') },
          ]}
        />
        <label className="grid gap-1.5">
          <span className="text-sm font-medium">{t('fs.password')}</span>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {password && <span className="text-xs text-muted-foreground">{t('share.passwordHint')}</span>}
        </label>
        {pictures > 0 && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 size-4 accent-primary" checked={withPictures} onChange={(e) => setWithPictures(e.target.checked)} />
            <span>
              {t('share.pictures', { n: pictures })}
              <span className="block text-xs text-muted-foreground">{t('share.picturesHint')}</span>
            </span>
          </label>
        )}
        {made && (
          <div className="grid gap-1.5">
            <div className="flex gap-2">
              <Input readOnly aria-label={t('share.link')} value={made.url} onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" size="icon" aria-label={t('share.copy')} title={t('share.copy')} onClick={() => void copy(made.url)}>
                <Copy />
              </Button>
              <LinkTools url={made.url} password={made.password} name={note.title} />
            </div>
            {made.password && <p className="text-xs text-muted-foreground">{t('fs.sendPassword')}</p>}
          </div>
        )}
        {links.length > 0 && (
          <div className="grid gap-2">
            <p className="text-sm font-medium">{t('share.active')}</p>
            <ul className="grid gap-2">
              {links.map((s) => {
                const o = opened[s.id]
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2">
                    {s.kdf ? <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-label={t('links.password')} /> : <Link2 className="size-4 shrink-0 text-muted-foreground" />}
                    <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                      {s.updatedAt ? t('share.updatedOn', { date: shortDate(s.updatedAt) }) : t('share.createdOn', { date: shortDate(s.createdAt) })} ·{' '}
                      {s.expiresAt ? t('share.expiresOn', { date: shortDate(s.expiresAt) }) : t('share.noExpiry')}
                      {s.files ? ` · ${t('share.withPictures', { n: s.files })}` : ''}
                    </p>
                    <div className="flex shrink-0 items-center gap-1">
                      {o && (
                        <>
                          <Button variant="ghost" size="icon" aria-label={t('share.copy')} title={t('share.copy')} onClick={() => void copy(o.url)}>
                            <Copy />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t('share.update')}
                            title={t('share.update')}
                            aria-busy={updating === s.id || undefined}
                            disabled={updating !== null}
                            onClick={() => void update(s)}
                          >
                            <RefreshCw className={updating === s.id ? 'animate-spin' : undefined} />
                          </Button>
                          <LinkTools url={o.url} password={o.password} name={note.title} />
                        </>
                      )}
                      <Button variant="ghost" size="icon" aria-label={t('share.revoke')} title={t('share.revoke')} onClick={() => void revoke(s.id)}>
                        <Trash2 />
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        <DialogFooter className="mt-2">
          <Button aria-busy={busy || undefined} onClick={() => void create()} disabled={busy}>
            <Link2 />
            {busy ? t('share.creating') : t('share.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
