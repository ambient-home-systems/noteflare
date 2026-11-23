import { createContext, useContext, useEffect, useState } from 'react'
import { Copy, Download, Eye, KeyRound, Link2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { Textarea } from '@/components/ui/textarea'
import { api, ApiError } from '@/lib/api'
import { createFileShareLink } from '@/lib/fileShare'
import { shareOrigin } from '@/lib/share'
import { shortDate } from '@/lib/time'
import { useVault } from '@/lib/vault'
import { useI18n } from '@/i18n'
import type { FileShareInfo } from '../../shared/types'

/** The file a share dialog is for: its id (format v2) and the name to show. */
export interface ShareableFile {
  id: string
  name: string
}

/** Opens the share dialog for a file; null where files can't be shared (no storage, the demo). */
export const FileShareContext = createContext<((file: ShareableFile) => void) | null>(null)
export const useFileShare = () => useContext(FileShareContext)

type Expiry = 'hour' | '1' | '7' | '30' | 'never'
type Limit = 'none' | '1' | '5' | '10'
const HOUR = 3600_000
const DAY = 24 * HOUR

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
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [made, setMade] = useState<{ url: string; password: boolean } | null>(null)
  const [links, setLinks] = useState<FileShareInfo[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!file) return
    // Every link starts from the safe defaults: a week, no download limit, no password.
    setMade(null)
    setExpiry('7')
    setLimit('none')
    setPassword('')
    setMessage('')
    api
      .listFileShares()
      .then((all) => setLinks(all.filter((s) => s.fileId === file.id)))
      .catch(() => setLinks([]))
  }, [file])

  const create = async () => {
    if (!file || !dek) return
    setBusy(true)
    try {
      const now = Date.now()
      const expiresAt = expiry === 'never' ? null : now + (expiry === 'hour' ? HOUR : Number(expiry) * DAY)
      const res = await createFileShareLink(dek, file.id, shareOrigin(), {
        expiresAt,
        maxDownloads: limit === 'none' ? null : Number(limit),
        password: password || undefined,
        message: message || undefined,
      })
      setMade({ url: res.url, password: !!password })
      setLinks((l) => [res.info, ...l])
      await copy(res.url, t('share.copied'))
    } catch (err) {
      toast.error(err instanceof ApiError && err.status === 404 ? t('fs.oldFormat') : t('share.failed'))
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (id: string) => {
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
            value={expiry}
            onChange={setExpiry}
            options={[
              { value: 'hour', label: t('fs.hour1') },
              { value: '1', label: t('share.day1') },
              { value: '7', label: t('share.day7') },
              { value: '30', label: t('share.day30') },
              { value: 'never', label: t('share.never') },
            ]}
          />
        </div>
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">{t('fs.limit')}</span>
          <Segmented
            label={t('fs.limit')}
            value={limit}
            onChange={setLimit}
            options={[
              { value: 'none', label: t('fs.unlimited') },
              { value: '1', label: '1' },
              { value: '5', label: '5' },
              { value: '10', label: '10' },
            ]}
          />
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
                  <Button variant="ghost" size="icon" aria-label={t('share.revoke')} title={t('share.revoke')} onClick={() => void revoke(s.id)}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <DialogFooter className="mt-1">
          <Button onClick={() => void create()} disabled={busy || !dek}>
            <Link2 />
            {busy ? t('share.creating') : t('share.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
