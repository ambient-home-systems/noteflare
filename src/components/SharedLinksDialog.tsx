import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CalendarPlus, ChevronDown, Copy, Download, Eye, KeyRound, Paperclip, RefreshCw, StickyNote, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tooltip } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { confirmRevokeLink } from './ConfirmDialog'
import { fileShareUrl, openOwnerKey, openOwnerPassword } from '@/lib/fileShare'
import { LinkTools } from './LinkTools'
import { pictureKeys } from '@/lib/sharePictures'
import type { Note } from '@/lib/notes'
import { ownerSecret, shareOrigin, shareUrl, updateShareLink } from '@/lib/share'
import { shortDate } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useVault } from '@/lib/vault'
import { useI18n } from '@/i18n'
import type { FileShareInfo, ShareEvent, ShareInfo } from '../../shared/types'

type Link =
  | { kind: 'note'; info: ShareInfo; name: string }
  | { kind: 'file'; info: FileShareInfo; name: string }

const WEEK = 7 * 24 * 3600_000

/**
 * Every link to a note or a file that hasn't expired: how often it was opened and downloaded,
 * and Copy, Extend (seven more days), Revoke and the visit log for each.
 */
export function SharedLinksDialog({
  open,
  onOpenChange,
  notes,
  fileNames,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  notes: ReadonlyMap<string, Note>
  /** File names by file id, from the notes' links. */
  fileNames: ReadonlyMap<string, string>
}) {
  const { t } = useI18n()
  const { dek } = useVault()
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [noteLinks, setNoteLinks] = useState<ShareInfo[]>([])
  const [fileLinks, setFileLinks] = useState<FileShareInfo[]>([])
  const [openLog, setOpenLog] = useState<string | null>(null)
  const [events, setEvents] = useState<Record<string, ShareEvent[] | 'loading' | 'failed'>>({})
  /** Each link's address and password, opened from the owner's copies with the data key. */
  const [opened, setOpened] = useState<Record<string, { url: string; password?: string }>>({})
  const [updating, setUpdating] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    setState('loading')
    setOpenLog(null)
    setEvents({})
    Promise.all([api.listShares(), api.listFileShares()]).then(
      ([n, f]) => live && (setNoteLinks(n), setFileLinks(f), setState('ready')),
      () => live && setState('failed'),
    )
    return () => {
      live = false
    }
  }, [open])

  const links = useMemo<Link[]>(
    () =>
      [
        ...noteLinks.map((info): Link => ({ kind: 'note', info, name: notes.get(info.noteId)?.title || t('links.untitled') })),
        ...fileLinks.map((info): Link => ({ kind: 'file', info, name: fileNames.get(info.fileId) || t('links.file') })),
      ].sort((a, b) => b.info.createdAt - a.info.createdAt),
    [noteLinks, fileLinks, notes, fileNames, t],
  )

  useEffect(() => {
    if (!dek || !links.length) return
    let live = true
    const origin = shareOrigin()
    void Promise.all(
      links.map(async (l) => {
        try {
          if (l.kind === 'note') {
            const secret = await ownerSecret(dek, l.info)
            if (secret) return [l.info.id, { url: shareUrl(l.info.id, 'key' in secret ? secret.key : undefined, origin), ...('password' in secret && { password: secret.password }) }] as const
            // A password link made before its password was kept: the address alone.
            return l.info.kdf ? ([l.info.id, { url: shareUrl(l.info.id, undefined, origin) }] as const) : null
          }
          if (l.info.password) {
            const password = l.info.ownerPassword ? await openOwnerPassword(dek, l.info.id, l.info.ownerPassword) : undefined
            return [l.info.id, { url: fileShareUrl(origin, l.info.id), password }] as const
          }
          return l.info.ownerKey ? ([l.info.id, { url: fileShareUrl(origin, l.info.id, await openOwnerKey(dek, l.info.id, l.info.ownerKey)) }] as const) : null
        } catch {
          return null
        }
      }),
    ).then((all) => live && setOpened(Object.fromEntries(all.filter((x) => x !== null))))
    return () => {
      live = false
    }
  }, [dek, links])

  const copyLink = async (l: Link) => {
    const o = opened[l.info.id]
    if (!o) return toast(t('links.cantCopy'))
    try {
      await navigator.clipboard.writeText(o.url)
      toast((l.kind === 'note' ? !!l.info.kdf : l.info.password) ? t('links.copiedNoPassword') : t('share.copied'))
    } catch {
      toast.error(t('links.cantCopy'))
    }
  }

  /** "Update link" (docs/PLAN.md section 19f): the note as it is now, at the same address. */
  const updateNote = async (info: ShareInfo) => {
    const note = notes.get(info.noteId)
    if (!dek || !note) return
    setUpdating(info.id)
    try {
      // Its pictures again if it showed some; older one-piece ones stay out (the note's share dialog converts them).
      const pics = info.files ? await pictureKeys(dek, note.body) : null
      const next = await updateShareLink(dek, info, note, { files: pics?.files })
      if (!next) return void toast.error(t('share.cantUpdate'))
      setNoteLinks((all) => all.map((s) => (s.id === next.id ? next : s)))
      toast(t('share.updated'))
    } catch {
      toast.error(t('share.updateFailed'))
    } finally {
      setUpdating(null)
    }
  }

  const extend = async (l: Link) => {
    const expiresAt = Math.max(Date.now(), l.info.expiresAt ?? Date.now()) + WEEK
    try {
      if (l.kind === 'note') {
        const info = await api.updateShare(l.info.id, { expiresAt })
        setNoteLinks((all) => all.map((s) => (s.id === info.id ? info : s)))
      } else {
        const info = await api.updateFileShare(l.info.id, { expiresAt })
        setFileLinks((all) => all.map((s) => (s.id === info.id ? info : s)))
      }
      toast(t('links.extended', { date: shortDate(expiresAt) }))
    } catch {
      toast.error(t('links.failed'))
    }
  }

  const revoke = async (l: Link) => {
    if (!(await confirmRevokeLink())) return
    try {
      if (l.kind === 'note') {
        await api.revokeShare(l.info.id)
        setNoteLinks((all) => all.filter((s) => s.id !== l.info.id))
      } else {
        await api.revokeFileShare(l.info.id)
        setFileLinks((all) => all.filter((s) => s.id !== l.info.id))
      }
      toast(t('share.revoked'))
    } catch {
      toast.error(t('share.revokeFailed'))
    }
  }

  const toggleLog = (id: string) => {
    const next = openLog === id ? null : id
    setOpenLog(next)
    if (!next || events[next]) return
    setEvents((e) => ({ ...e, [next]: 'loading' }))
    api.shareEvents(next).then(
      (list) => setEvents((e) => ({ ...e, [next]: list })),
      () => setEvents((e) => ({ ...e, [next]: 'failed' })),
    )
  }

  const action = (label: string, icon: ReactNode, run: () => void) => (
    <Tooltip label={label}>
      <Button variant="ghost" size="icon-sm" aria-label={label} onClick={run}>
        {icon}
      </Button>
    </Tooltip>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(var(--vvh,100dvh)-2rem)] overflow-y-auto desk:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('links.title')}</DialogTitle>
          <DialogDescription>{t('links.body')}</DialogDescription>
        </DialogHeader>
        {state === 'failed' ? (
          <p className="text-sm text-muted-foreground">{t('links.loadFailed')}</p>
        ) : state === 'loading' ? (
          <div className="grid gap-2" aria-busy>
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton skeleton-flat h-14 rounded-lg" />
            ))}
          </div>
        ) : !links.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('links.empty')}</p>
        ) : (
          <ul className="grid gap-2">
            {links.map((l) => {
              const log = events[l.info.id]
              const last = l.kind === 'file' ? (l.info.lastDownloadAt ?? l.info.lastViewAt) : l.info.lastViewAt
              return (
                <li key={l.info.id} className="rounded-lg border">
                  <div className="flex items-start gap-3 px-3 py-2.5">
                    {l.kind === 'note' ? <StickyNote className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <Paperclip className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                        <span className="truncate">{l.name}</span>
                        {(l.kind === 'file' ? l.info.password : !!l.info.kdf) && <KeyRound className="size-3.5 shrink-0 text-muted-foreground" aria-label={t('links.password')} />}
                      </p>
                      <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                        {l.kind === 'file' && (
                          <span className="inline-flex items-center gap-1">
                            <Download className="size-3" aria-hidden />
                            {l.info.maxDownloads ? t('links.limitOf', { n: l.info.downloads, max: l.info.maxDownloads }) : t('links.downloads', { n: l.info.downloads })}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Eye className="size-3" aria-hidden />
                          {t('links.views', { n: l.info.views })}
                        </span>
                        <span>{l.info.expiresAt ? t('share.expiresOn', { date: shortDate(l.info.expiresAt) }) : t('share.noExpiry')}</span>
                        {l.kind === 'note' && l.info.updatedAt && <span>{t('share.updatedOn', { date: shortDate(l.info.updatedAt) })}</span>}
                        {last && <span>{t('links.last', { date: shortDate(last) })}</span>}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center">
                      {action(t('share.copy'), <Copy />, () => void copyLink(l))}
                      {opened[l.info.id] && <LinkTools compact url={opened[l.info.id].url} password={opened[l.info.id].password} name={l.name} />}
                      {l.kind === 'note' && opened[l.info.id] && notes.has(l.info.noteId) && (
                        <Tooltip label={t('share.update')}>
                          <Button variant="ghost" size="icon-sm" aria-label={t('share.update')} aria-busy={updating === l.info.id || undefined} disabled={updating !== null} onClick={() => void updateNote(l.info)}>
                            <RefreshCw className={updating === l.info.id ? 'animate-spin' : undefined} />
                          </Button>
                        </Tooltip>
                      )}
                      {action(t('links.extend'), <CalendarPlus />, () => void extend(l))}
                      {action(t('share.revoke'), <Trash2 />, () => void revoke(l))}
                      {action(
                        t('links.activity'),
                        <ChevronDown className={cn('transition-transform', openLog === l.info.id && 'rotate-180')} />,
                        () => toggleLog(l.info.id),
                      )}
                    </div>
                  </div>
                  {openLog === l.info.id && (
                    <div className="border-t px-3 py-2 text-xs">
                      {log === 'loading' || !log ? (
                        <p className="text-muted-foreground">…</p>
                      ) : log === 'failed' ? (
                        <p className="text-muted-foreground">{t('links.loadFailed')}</p>
                      ) : !log.length ? (
                        <p className="text-muted-foreground">{t('links.noActivity')}</p>
                      ) : (
                        <ul className="grid max-h-48 gap-1 overflow-y-auto">
                          {log.map((e, i) => (
                            <li key={i} className="flex gap-3 tabular-nums">
                              <span className="w-28 shrink-0 text-muted-foreground">{new Date(e.at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}</span>
                              <span className="w-24 shrink-0">{e.kind === 'download' ? t('links.downloaded') : t('links.opened')}</span>
                              <span className="text-muted-foreground">{[e.country, e.browser].filter(Boolean).join(' · ')}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
