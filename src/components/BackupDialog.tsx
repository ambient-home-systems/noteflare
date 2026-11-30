import { useId, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { BookmarkCheck, FileArchive, FileLock2, KeyRound, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PassphraseInput } from './PassphraseInput'
import { encryptNote, unlockWithPassphrase, UnsafeKdfError, WrongSecretError } from '@/lib/crypto'
import {
  buildBackup,
  canDecryptBackup,
  decryptBackup,
  downloadFile,
  exportStamp,
  InvalidBackupError,
  markdownEntries,
  parseBackup,
  type BackupFile,
} from '@/lib/exportNotes'
import type { ParsedNote } from '@/lib/importMarkdown'
import { localRow, toPayload } from '@/lib/noteModel'
import type { ImportResult, Note } from '@/lib/notes'
import { localStore } from '@/lib/sync/localStore'
import { makeZip, type ZipEntry } from '@/lib/zip'
import { attachmentExportName, attachmentRefs, loadAttachment } from '@/lib/attachments'
import { storedSize } from '@/lib/files'
import { api } from '@/lib/api'
import { buildCategories, categoryPath, isNote } from '@/lib/categories'
import { isTemplate } from '@/lib/kinds'
import { bookmarksHtml, exportableBookmarks } from '@/lib/bookmarkExport'
import { decryptProtectedRows } from '@/lib/protected'
import { decryptSpacesBackup, type RestoredSpace } from '@/lib/spaceBackup'
import type { EncryptedNote, SpacesBackup } from '../../shared/types'
import { useI18n } from '@/i18n'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  dek: CryptoKey
  /** Everything in the notebook: notes, and categories (the encrypted backup keeps them). */
  items: Note[]
  onImport: (notes: ParsedNote[]) => Promise<ImportResult>
  /** Protected notes for the backup, still encrypted; null where there's no Protected (the demo). */
  protectedRows: (() => Promise<EncryptedNote[]>) | null
  /** Restores a backup's protected notes into Protected; null while it's locked. */
  onImportProtected: ((notes: ParsedNote[]) => Promise<ImportResult>) | null
  /** Your shared notebooks for the backup, still encrypted; null where there are none to fetch (the demo). */
  spacesBackup: (() => Promise<SpacesBackup | null>) | null
  /** Restores one shared notebook from a backup: into it if you can still edit it, else into your notes. */
  onImportSpace: ((space: RestoredSpace) => Promise<ImportResult>) | null
  /** An encrypted backup was downloaded. */
  onBackedUp?: () => void
}

/** Files larger than this, and any past this total, stay out of a Markdown export. */
const EXPORT_MAX_FILE = 100 * 1024 * 1024
const EXPORT_MAX_TOTAL = 500 * 1024 * 1024

/** Export as Markdown, download an encrypted backup, or restore one. */
export function BackupDialog({ open, onOpenChange, dek, items, onImport, protectedRows, onImportProtected, spacesBackup, onImportSpace, onBackedUp }: Props) {
  const { t } = useI18n()
  const ids = useId()
  const [busy, setBusy] = useState(false)
  // A backup made with another key (another deployment, or before a reset) waits here for its passphrase.
  const [locked, setLocked] = useState<BackupFile | null>(null)
  const [pass, setPass] = useState('')
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [daily, setDaily] = useState<{ date: string; size: number }[]>([])
  const everything = items.filter((n) => !n.trashedAt)
  // Notes, and templates (written to Templates/ with `kind: template`, which an import reads back).
  const live = everything.filter((n) => isNote(n) || isTemplate(n))
  const categories = useMemo(() => buildCategories(items), [items])

  // Server-side daily backups; without image storage the list is empty and the section stays hidden.
  useEffect(() => {
    if (!open) return
    let current = true
    api
      .listBackups()
      .then((list) => current && setDaily(list))
      .catch(() => current && setDaily([]))
    return () => {
      current = false
    }
  }, [open])

  const reset = () => {
    setLocked(null)
    setPass('')
    setError(null)
  }

  const guard = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (err) {
      if (err instanceof InvalidBackupError) setError(t('bk.invalid'))
      else if (err instanceof WrongSecretError || err instanceof UnsafeKdfError) setError(t('bk.wrongPass'))
      else setError(t('bk.failed'))
    } finally {
      setBusy(false)
    }
  }

  /** Bookmarks as a browser bookmarks file, in category folders. */
  const exportBookmarks = () => {
    const n = exportableBookmarks(items)
    if (!n) return void toast(t('bk.noBookmarks'))
    downloadFile(`noteflare-bookmarks-${exportStamp()}.html`, bookmarksHtml(items, categories), 'text/html')
    toast.success(t('bk.bookmarksExported', { n }))
  }

  const exportMarkdown = () =>
    guard(async () => {
      if (!live.length) return void toast(t('bk.empty'))
      // Attached files are decrypted into the archive next to the notes that use them. The archive is
      // built in memory, so very large files stay out of it: they can be downloaded from their notes.
      const images: ZipEntry[] = []
      const names = new Map<string, string>()
      let missing = 0
      let leftOut = 0
      let total = 0
      const refs = new Map(live.flatMap((n) => attachmentRefs(n.body)).map((r) => [r.id, r]))
      for (const ref of refs.values()) {
        try {
          if (ref.v2) {
            const size = await storedSize(ref.id)
            if (size > EXPORT_MAX_FILE || total + size > EXPORT_MAX_TOTAL) {
              leftOut++
              continue
            }
          }
          const image = await loadAttachment(dek, ref)
          names.set(ref.id, attachmentExportName(ref.id, image))
          images.push({ name: `NoteFlare/attachments/${names.get(ref.id)}`, data: image.bytes })
          total += image.bytes.length
        } catch {
          missing++
        }
      }
      const zip = makeZip([...markdownEntries(live, 'NoteFlare', names, (n) => categoryPath(n.category, categories)), ...images])
      downloadFile(`noteflare-${exportStamp()}.zip`, zip, 'application/zip')
      const notes = [missing && t('bk.imagesMissing', { n: missing }), leftOut && t('bk.filesLeftOut', { n: leftOut })].filter(Boolean).join(' · ')
      toast.success(t('bk.exported', { n: live.filter(isNote).length }), { description: notes || undefined })
    })

  const exportBackup = () =>
    guard(async () => {
      const vault = await localStore.getVault()
      // Protected notes go in as they are stored: still encrypted, so Protected needn't be open.
      const prot = protectedRows ? await protectedRows().catch(() => []) : []
      // Shared notebooks you're in, as the server has them (still encrypted). Offline, they're left out.
      const shared = spacesBackup ? await spacesBackup().catch(() => null) : null
      const sharedCount = shared?.spaces.reduce((n, s) => n + s.items.length, 0) ?? 0
      if (!vault || (!live.length && !prot.length && !sharedCount)) return void toast(t('bk.empty'))
      // Encrypt what is on screen now, so edits that have not synced yet are included. Categories go too.
      const rows = await Promise.all(
        everything.map(async (n) => {
          const { ciphertext, iv } = await encryptNote(dek, n.id, toPayload(n))
          return localRow(n, ciphertext, iv)
        }),
      )
      downloadFile(`noteflare-backup-${exportStamp()}.json`, JSON.stringify(buildBackup(vault, rows, undefined, prot, shared)), 'application/json')
      onBackedUp?.()
      const extra = [prot.length ? t('pr.backupIncluded', { n: prot.length }) : null, sharedCount ? t('bk.sharedIncluded', { n: sharedCount }) : null].filter(Boolean).join(' · ')
      toast.success(t('bk.backedUp', { n: rows.length }), { description: extra || undefined })
    })

  const restore = async (backup: BackupFile, key: CryptoKey) => {
    const { notes: found, failed } = await decryptBackup(backup, key)
    const res = await onImport(found)
    let added = res.created + res.queued
    let skipped = failed + res.failed
    // Protected notes go back into Protected, which has to be open for that.
    const prot = (backup.protected ?? []).filter((r) => !r.trashedAt)
    let protNote: string | null = null
    if (prot.length && onImportProtected) {
      const p = await decryptProtectedRows(prot, key)
      const r = await onImportProtected(p.notes)
      added += r.created + r.queued
      skipped += p.failed + r.failed
      if (r.created + r.queued) protNote = t('pr.restored', { n: r.created + r.queued })
    } else if (prot.length) protNote = t('pr.restoreLocked', { n: prot.length })
    // Shared notebooks: back into each one you can still edit, else into your notes, in a category named after it.
    let sharedNote: string | null = null
    if (backup.spaces?.length && onImportSpace) {
      let n = 0
      for (const space of await decryptSpacesBackup(backup, key)) {
        skipped += space.failed
        if (!space.notes.length) continue
        const r = await onImportSpace(space)
        n += r.created + r.queued
        skipped += r.failed
      }
      added += n
      if (n) sharedNote = t('bk.sharedRestored', { n })
    }
    const description = [skipped ? t('imp.failed', { n: skipped }) : null, protNote, sharedNote].filter(Boolean).join(' · ') || undefined
    if (added) toast.success(t('bk.restored', { n: added }), { description })
    else toast(t('bk.restoredNone'), { description })
    reset()
    onOpenChange(false)
  }

  const restoreText = async (text: string) => {
    const backup = parseBackup(text)
    if (await canDecryptBackup(backup, dek)) await restore(backup, dek)
    else setLocked(backup)
  }

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    void guard(async () => restoreText(await file.text()))
  }

  const restoreDaily = (date: string) => guard(async () => restoreText(await api.getBackup(date)))
  const downloadDaily = (date: string) =>
    guard(async () => downloadFile(`noteflare-backup-${date}.json`, await api.getBackup(date), 'application/json'))

  const unlockBackup = (e: FormEvent) => {
    e.preventDefault()
    if (!locked) return
    void guard(async () => restore(locked, await unlockWithPassphrase(locked.vault, pass)))
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset()
        onOpenChange(o)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('bk.title')}</DialogTitle>
          <DialogDescription>{t('bk.body')}</DialogDescription>
        </DialogHeader>

        {locked ? (
          <form onSubmit={unlockBackup} className="grid gap-3">
            <p className="text-sm text-muted-foreground">{t('bk.needPass')}</p>
            <label htmlFor={`${ids}-pass`} className="text-sm font-medium">
              {t('bk.passphrase')}
            </label>
            <PassphraseInput id={`${ids}-pass`} autoFocus autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} />
            {error && <ErrorLine>{error}</ErrorLine>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={reset} disabled={busy}>
                {t('common.close')}
              </Button>
              <Button aria-busy={busy || undefined} type="submit" disabled={busy || !pass}>
                {busy ? t('bk.restoring') : t('bk.restore')}
              </Button>
            </div>
          </form>
        ) : (
          <div className="grid gap-5">
            <Row title={t('bk.mdTitle')} body={t('bk.mdBody')}>
              <Button variant="outline" onClick={() => void exportMarkdown()} disabled={busy}>
                <FileArchive /> {t('bk.mdButton')}
              </Button>
            </Row>
            {exportableBookmarks(items) > 0 && (
              <Row title={t('bk.bmTitle')} body={t('bk.bmBody')}>
                <Button variant="outline" onClick={exportBookmarks} disabled={busy}>
                  <BookmarkCheck /> {t('bk.bmButton')}
                </Button>
              </Row>
            )}
            <Row title={t('bk.encTitle')} body={t('bk.encBody')}>
              {/* What restoring needs, set apart so it isn't missed. */}
              <p role="note" className="mb-2 flex items-start gap-2 rounded-lg bg-flare/10 px-3 py-2 text-sm text-foreground">
                <KeyRound aria-hidden className="mt-0.5 size-4 shrink-0 text-flare" />
                {t('bk.encPassNote')}
              </p>
              <Button variant="outline" onClick={() => void exportBackup()} disabled={busy}>
                <FileLock2 /> {t('bk.encButton')}
              </Button>
            </Row>
            <Row title={t('bk.restoreTitle')} body={t('bk.restoreBody')}>
              <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={busy}>
                <Upload /> {busy ? t('bk.restoring') : t('bk.restoreButton')}
              </Button>
            </Row>
            {daily.length > 0 && (
              <Row title={t('bk.dailyTitle')} body={t('bk.dailyBody')}>
                <ul className="grid gap-1">
                  {daily.map((b) => (
                    <li key={b.date} className="flex items-center gap-2 text-sm">
                      <span className="flex-1">
                        {new Date(`${b.date}T00:00:00`).toLocaleDateString()}{' '}
                        <span className="text-muted-foreground">{Math.max(1, Math.round(b.size / 1024))} KB</span>
                      </span>
                      <Button variant="ghost" size="sm" onClick={() => void downloadDaily(b.date)} disabled={busy}>
                        {t('bk.dailyDownload')}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => void restoreDaily(b.date)} disabled={busy}>
                        {t('bk.dailyRestore')}
                      </Button>
                    </li>
                  ))}
                </ul>
              </Row>
            )}
            {error && <ErrorLine>{error}</ErrorLine>}
            <input ref={fileInput} type="file" hidden accept=".json,application/json" onChange={onPick} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Row({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-2">
      <div>
        <h3 className="font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{body}</p>
      </div>
      <div>{children}</div>
    </section>
  )
}

function ErrorLine({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  )
}
