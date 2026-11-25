import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CalendarPlus, ChevronDown, Copy, Download, Eye, KeyRound, Paperclip, StickyNote, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tooltip } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { confirmRevokeLink } from './ConfirmDialog'
import { fileShareUrl, openOwnerKey } from '@/lib/fileShare'
import type { Note } from '@/lib/notes'
import { shareOrigin, shareUrl } from '@/lib/share'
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

  const copyLink = async (l: Link) => {
    try {
      const origin = shareOrigin()
      let url: string
      if (l.kind === 'file' && l.info.password) url = fileShareUrl(origin, l.info.id)
      else if (!l.info.ownerKey || !dek) return toast(t('links.cantCopy'))
      else {
        const key = await openOwnerKey(dek, l.info.id, l.info.ownerKey)
        url = l.kind === 'note' ? shareUrl(l.info.id, key, origin) : fileShareUrl(origin, l.info.id, key)
      }
      await navigator.clipboard.writeText(url)
      toast(l.kind === 'file' && l.info.password ? t('links.copiedNoPassword') : t('share.copied'))
    } catch {
      toast.error(t('links.cantCopy'))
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
      <DialogContent className="max-h-[calc(var(--vvh,100dvh)-2rem)] overflow-y-auto sm:max-w-xl">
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
                        {l.kind === 'file' && l.info.password && <KeyRound className="size-3.5 shrink-0 text-muted-foreground" aria-label={t('links.password')} />}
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
                        {last && <span>{t('links.last', { date: shortDate(last) })}</span>}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center">
                      {action(t('share.copy'), <Copy />, () => void copyLink(l))}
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
