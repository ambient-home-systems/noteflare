import { createContext, useContext, useEffect, useState } from 'react'
import { Copy, Download, Eye, KeyRound, Link2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { Textarea } from '@/components/ui/textarea'
import { api, ApiError } from '@/lib/api'
import { confirmRevokeLink } from './ConfirmDialog'
import { createFileShareLink, fileShareUrl, openOwnerKey, openOwnerPassword } from '@/lib/fileShare'
import { LinkTools } from './LinkTools'
import { shareOrigin } from '@/lib/share'
import { shortDate } from '@/lib/time'
import { useVault } from '@/lib/vault'
import { useI18n } from '@/i18n'
import { MAX_SHARE_DOWNLOADS, type FileShareInfo } from '../../shared/types'

/** The file a share dialog is for: its id (format v2) and the name to show. */
export interface ShareableFile {
  id: string
  name: string
  /** A one-piece attachment from before the chunked format: it's converted before it can be shared. */
  v1?: boolean
}

/** Opens the share dialog for a file; null where files can't be shared (no storage, the demo). */
export const FileShareContext = createContext<((file: ShareableFile) => void) | null>(null)
export const useFileShare = () => useContext(FileShareContext)

type Expiry = 'hour' | '1' | '7' | '30' | 'never' | 'date'
type Limit = 'none' | '1' | '5' | '10' | 'custom'
const HOUR = 3600_000
const DAY = 24 * HOUR
/** The furthest a link can expire; the Worker refuses later dates. */
const MAX_DAYS = 365

/** A date as the date field writes it (local time), `days` from today. */
function dayInput(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** The end of a picked day, in local time; null when it isn't a date from today to a year ahead. Exported for tests. */
export function endOfDay(value: string, now = Date.now()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return null
  const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999).getTime()
  return end > now && end <= now + (MAX_DAYS + 1) * DAY ? Math.min(end, now + MAX_DAYS * DAY) : null
}
/** A typed download count, when it's a whole number the Worker takes. Exported for tests. */
export function downloadCount(value: string): number | null {
  const n = Number(value)
  return /^\d+$/.test(value.trim()) && n >= 1 && n <= MAX_SHARE_DOWNLOADS ? n : null
}

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    /* the link stays selectable in the field */
  }
}

/** Make, copy and revoke public links to one file: an expiry, a download limit, a password, a message. */
export function FileShareDialog({ file, onOpenChange }: { file: ShareableFile | null; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n()
  const { dek } = useVault()
  const [expiry, setExpiry] = useState<Expiry>('7')
  const [limit, setLimit] = useState<Limit>('none')
  const [date, setDate] = useState(() => dayInput(14))
  const [count, setCount] = useState('3')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [made, setMade] = useState<{ url: string; password?: string } | null>(null)
  const [links, setLinks] = useState<FileShareInfo[]>([])
  /** Each link's address and, for a password link, its password: from the owner's copies (docs/PLAN.md section 19b). */
  const [opened, setOpened] = useState<Record<string, { url: string; password?: string }>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!dek || !links.length) return
    let live = true
    const origin = shareOrigin()
    void Promise.all(
      links.map(async (s) => {
        try {
          if (s.password) {
            const password = s.ownerPassword ? await openOwnerPassword(dek, s.id, s.ownerPassword) : undefined
            return [s.id, { url: fileShareUrl(origin, s.id), password }] as const
          }
          if (!s.ownerKey) return null
          return [s.id, { url: fileShareUrl(origin, s.id, await openOwnerKey(dek, s.id, s.ownerKey)) }] as const
        } catch {
          return null
        }
      }),
    ).then((all) => live && setOpened(Object.fromEntries(all.filter((x) => x !== null))))
    return () => {
      live = false
    }
  }, [dek, links])

  useEffect(() => {
    if (!file) return
    // Every link starts from the safe defaults: a week, no download limit, no password.
    setMade(null)
    setExpiry('7')
    setLimit('none')
    setDate(dayInput(14))
    setCount('3')
    setPassword('')
    setMessage('')
    api
      .listFileShares()
      .then((all) => setLinks(all.filter((s) => s.fileId === file.id)))
      .catch(() => setLinks([]))
  }, [file])

  const badDate = expiry === 'date' && endOfDay(date) === null
  const badCount = limit === 'custom' && downloadCount(count) === null

  const create = async () => {
    if (!file || !dek || badDate || badCount) return
    setBusy(true)
    try {
      const now = Date.now()
      const expiresAt = expiry === 'never' ? null : expiry === 'date' ? endOfDay(date, now) : now + (expiry === 'hour' ? HOUR : Number(expiry) * DAY)
      const res = await createFileShareLink(dek, file.id, shareOrigin(), {
        expiresAt,
        maxDownloads: limit === 'none' ? null : limit === 'custom' ? downloadCount(count) : Number(limit),
        password: password || undefined,
        message: message || undefined,
      })
      setMade({ url: res.url, ...(password && { password }) })
      setLinks((l) => [res.info, ...l])
      await copy(res.url, t('share.copied'))
    } catch (err) {
      toast.error(err instanceof ApiError && err.status === 404 ? t('fs.oldFormat') : t('share.failed'))
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (id: string) => {
    if (!(await confirmRevokeLink())) return
    try {
      await api.revokeFileShare(id)
      setLinks((l) => l.filter((s) => s.id !== id))
      if (made?.url.includes(`/f/${id}`)) setMade(null)
      toast(t('share.revoked'))
    } catch {
      toast.error(t('share.revokeFailed'))
    }
  }

  return (
    <Dialog open={!!file} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(var(--vvh,100dvh)-2rem)] overflow-y-auto" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="truncate pr-8">{t('fs.title', { name: file?.name || t('links.file') })}</DialogTitle>
          <DialogDescription>{t('fs.body')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">{t('share.expires')}</span>
          <Segmented
            label={t('share.expires')}
            className="max-sm:text-xs"
            value={expiry}
            onChange={setExpiry}
            options={[
              { value: 'hour', label: t('fs.hour1') },
              { value: '1', label: t('share.day1') },
              { value: '7', label: t('share.day7') },
              { value: '30', label: t('share.day30') },
              { value: 'never', label: t('share.never') },
              { value: 'date', label: t('fs.pickDate') },
            ]}
          />
          {expiry === 'date' && (
            <Input
              type="date"
              aria-label={t('fs.expiryDate')}
              min={dayInput(0)}
              max={dayInput(MAX_DAYS)}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              aria-invalid={!badDate ? undefined : true}
              className="w-auto justify-self-start"
            />
          )}
          {badDate && <span className="text-xs text-destructive">{t('fs.dateRange')}</span>}
        </div>
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">{t('fs.limit')}</span>
          <Segmented
            label={t('fs.limit')}
            className="max-sm:text-xs"
            value={limit}
            onChange={setLimit}
            options={[
              { value: 'none', label: t('fs.unlimited') },
              { value: '1', label: '1' },
              { value: '5', label: '5' },
              { value: '10', label: '10' },
              { value: 'custom', label: t('fs.otherCount') },
            ]}
          />
          {limit === 'custom' && (
            <Input
              type="number"
              inputMode="numeric"
              aria-label={t('fs.downloadCount')}
              min={1}
              max={MAX_SHARE_DOWNLOADS}
              step={1}
              value={count}
              onChange={(e) => setCount(e.target.value)}
              aria-invalid={!badCount ? undefined : true}
              className="w-32 justify-self-start"
            />
          )}
          {badCount && <span className="text-xs text-destructive">{t('fs.countRange', { max: MAX_SHARE_DOWNLOADS.toLocaleString() })}</span>}
        </div>
        <label className="grid gap-1.5">
          <span className="text-sm font-medium">{t('fs.password')}</span>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {password && <span className="text-xs text-muted-foreground">{t('fs.passwordHint')}</span>}
        </label>
        <label className="grid gap-1.5">
          <span className="text-sm font-medium">{t('fs.message')}</span>
          <Textarea rows={2} maxLength={500} placeholder={t('fs.messagePlaceholder')} value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>

        {made && (
          <div className="grid gap-1.5">
            <div className="flex gap-2">
              <Input readOnly aria-label={t('share.link')} value={made.url} onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" size="icon" aria-label={t('share.copy')} title={t('share.copy')} onClick={() => void copy(made.url, t('share.copied'))}>
                <Copy />
              </Button>
              <LinkTools url={made.url} password={made.password} name={file?.name} />
            </div>
            {made.password && <p className="text-xs text-muted-foreground">{t('fs.sendPassword')}</p>}
          </div>
        )}

        {links.length > 0 && (
          <div className="grid gap-2">
            <p className="text-sm font-medium">{t('share.active')}</p>
            <ul className="grid gap-2">
              {links.map((s) => (
                <li key={s.id} className="flex items-center gap-3 rounded-lg border px-3 py-2">
                  {s.password ? <KeyRound className="size-4 shrink-0 text-muted-foreground" /> : <Link2 className="size-4 shrink-0 text-muted-foreground" />}
                  <div className="min-w-0 flex-1 text-xs text-muted-foreground">
                    <p className="flex flex-wrap items-center gap-x-3">
                      <span className="inline-flex items-center gap-1">
                        <Download className="size-3" aria-hidden />
                        {s.maxDownloads ? t('links.limitOf', { n: s.downloads, max: s.maxDownloads }) : t('links.downloads', { n: s.downloads })}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Eye className="size-3" aria-hidden />
                        {t('links.views', { n: s.views })}
                      </span>
                    </p>
                    <p>{s.expiresAt ? t('share.expiresOn', { date: shortDate(s.expiresAt) }) : t('share.noExpiry')}</p>
                  </div>
                  {opened[s.id] && <LinkTools url={opened[s.id].url} password={opened[s.id].password} name={file?.name} />}
                  <Button variant="ghost" size="icon" aria-label={t('share.revoke')} title={t('share.revoke')} onClick={() => void revoke(s.id)}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <DialogFooter className="mt-1">
          <Button aria-busy={busy || undefined} onClick={() => void create()} disabled={busy || !dek || badDate || badCount}>
            <Link2 />
            {busy ? t('share.creating') : t('share.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
