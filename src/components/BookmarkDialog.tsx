import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { deleteAttachments, useAttachments } from '@/lib/attachments'
import { bookmarkFields, findDuplicate, hostOf, MAX_DESCRIPTION, newBookmark, normalizeUrl, readLaterDefault, rememberReadLater } from '@/lib/bookmarks'
import { knownIcon, storeIcon, storePreview, unfurlLink } from '@/lib/bookmarkSave'
import type { Categories } from '@/lib/categories'
import type { UnfurlResult } from '../../shared/types'
import type { Note, NotePatch } from '@/lib/notes'
import { CategoryMenu } from './CategoryMenu'
import { CategoryIcon } from './CategoryIcon'
import { LabelMenu } from './LabelMenu'
import { cn } from '@/lib/utils'

/** A new bookmark (maybe from the bookmarklet or a share), or editing one. Null when closed. */
export type BookmarkDialogMode =
  | { kind: 'new'; url?: string; title?: string; note?: string; popup?: boolean }
  | { kind: 'edit'; id: string }
  | null

interface Props {
  mode: BookmarkDialogMode
  /** Everything in the notebook: for duplicates, and icons already stored for a site. */
  items: Note[]
  byId: ReadonlyMap<string, Note>
  categories: Categories
  allLabels: string[]
  /** Where a new bookmark goes: the category being shown. */
  defaultCategory?: string
  onCreateCategory: (name: string) => string
  onClose: () => void
  onCreate: (bookmark: Note, opts: { popup: boolean }) => void
  onUpdate: (id: string, patch: NotePatch) => void
  onEditExisting: (id: string) => void
}

const KNOWN_KEYS = new Set(['url', 'description', 'unread', 'siteName', 'favicon', 'image'])

/** Add or edit a bookmark. The page's title, description and icon are filled in from the link. */
export function BookmarkDialog({ mode, items, byId, categories, allLabels, defaultCategory, onCreateCategory, onClose, onCreate, onUpdate, onEditExisting }: Props) {
  const { t } = useI18n()
  const ids = useId()
  const attachments = useAttachments()
  const editing = mode?.kind === 'edit' ? byId.get(mode.id) : undefined

  const blank = () => ({
    url: mode?.kind === 'new' ? (mode.url ?? '') : (editing?.bookmark?.url ?? ''),
    title: mode?.kind === 'new' ? (mode.title ?? '') : (editing?.title ?? ''),
    description: editing?.bookmark?.description ?? '',
    body: mode?.kind === 'new' ? (mode.note ?? '') : (editing?.body ?? ''),
    labels: editing?.labels ?? [],
    category: mode?.kind === 'new' ? defaultCategory : editing?.category,
    // A new one starts as the last one was saved on this device: read later or not.
    unread: editing ? !!editing.bookmark?.unread : readLaterDefault(),
  })
  const [form, setForm] = useState(blank)
  const [shown, setShown] = useState(mode)
  // What the page said, kept apart from what the user typed: it never overwrites a field they touched.
  const [page, setPage] = useState<UnfurlResult | null>(null)
  const [fetching, setFetching] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [touched, setTouched] = useState({ title: false, description: false })
  // Read when the page arrives, which can be after more typing: always the latest.
  const touchedRef = useRef(touched)
  touchedRef.current = touched
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  if (mode !== shown) {
    setShown(mode)
    if (mode) {
      setForm(blank())
      setPage(null)
      setFetching('idle')
      // A title from the bookmarklet, and anything a saved bookmark already has, count as typed.
      setTouched(
        mode.kind === 'new'
          ? { title: !!mode.title, description: false }
          : { title: !!editing?.title, description: !!editing?.bookmark?.description },
      )
      setError('')
    }
  }

  const url = normalizeUrl(form.url)
  // A pass over every item: only when the link changes, not on each keystroke elsewhere.
  const duplicate = useMemo(() => (url ? findDuplicate(url, items, editing?.id) : undefined), [url, items, editing?.id])
  // Editing keeps the page as it was saved; only a changed link is fetched again.
  const fetchable = url && url !== (editing?.bookmark?.url ?? null) ? url : null

  useEffect(() => {
    if (!mode || !fetchable) return
    const mine = ++seq.current
    const timer = window.setTimeout(async () => {
      setFetching('loading')
      const result = await unfurlLink(fetchable, { image: true })
      if (seq.current !== mine) return
      setFetching(result ? 'idle' : 'failed')
      setPage(result)
      if (!result) return
      const typed = touchedRef.current
      setForm((f) => ({
        ...f,
        title: typed.title && f.title ? f.title : (result.title ?? f.title),
        description: typed.description && f.description ? f.description : (result.description ?? f.description),
      }))
    }, 450)
    return () => window.clearTimeout(timer)
  }, [fetchable, mode]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!url) return setError(t('bm.badUrl'))
    if (saving) return
    setSaving(true)
    try {
      const sameSite = editing?.bookmark && hostOf(editing.bookmark.url) === hostOf(url) ? editing.bookmark.favicon : undefined
      const favicon =
        sameSite ??
        knownIcon(url, items) ??
        (attachments?.enabled && page?.icon ? await storeIcon(attachments.dek, page.icon, attachments.space) : undefined)
      // The preview goes with the page: a changed link gets the new page's, or none.
      const oldImage = typeof editing?.bookmark?.image === 'string' ? editing.bookmark.image : undefined
      const image = page
        ? attachments?.enabled && page.image
          ? await storePreview(attachments.dek, page.image, attachments.space)
          : undefined
        : oldImage
      const fields = {
        url,
        title: form.title.trim() || page?.title || hostOf(url),
        description: form.description,
        body: form.body,
        labels: form.labels,
        category: form.category,
        unread: form.unread,
        siteName: page?.siteName ?? editing?.bookmark?.siteName,
        favicon,
        image,
      }
      if (editing) {
        // Keep what a newer version stored in the bookmark object.
        const kept = Object.fromEntries(Object.entries(editing.bookmark ?? {}).filter(([k]) => !KNOWN_KEYS.has(k)))
        onUpdate(editing.id, {
          title: fields.title,
          body: fields.body,
          labels: fields.labels,
          category: fields.category,
          bookmark: { ...kept, ...bookmarkFields(fields) },
        })
        if (oldImage && oldImage !== image) deleteAttachments([oldImage])
      } else {
        rememberReadLater(form.unread)
        onCreate(newBookmark(fields), { popup: mode?.kind === 'new' && !!mode.popup })
      }
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const category = form.category ? categories.byId.get(form.category) : undefined
  const status = error ? (
    <span className="text-destructive">{error}</span>
  ) : duplicate ? (
    <span>
      {t('bm.duplicate', { title: duplicate.title || hostOf(duplicate.bookmark!.url) })}{' '}
      <button type="button" className="font-medium text-link underline" onClick={() => onEditExisting(duplicate.id)}>
        {t('bm.openExisting')}
      </button>
    </span>
  ) : fetching === 'loading' ? (
    t('bm.fetching')
  ) : fetching === 'failed' ? (
    t('bm.fetchFailed')
  ) : null

  return (
    <Dialog open={mode !== null} onOpenChange={(o) => !o && onClose()}>
      {/* Held near the top, not centred: a status under the link grows the dialog downwards, so the link field never moves. */}
      <DialogContent className="phone:top-[calc(var(--vvt,0px)+0.75rem)] phone:translate-y-0 desk:top-[max(1.5rem,10vh)] desk:max-w-lg desk:translate-y-0">
        <DialogHeader>
          <DialogTitle>{editing ? t('bm.edit') : t('bm.new')}</DialogTitle>
          <DialogDescription className="sr-only">{t('bm.dialogHint')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          <div className="grid">
            <label htmlFor={`${ids}-url`} className="mb-1.5 text-sm font-medium">
              {t('bm.url')}
            </label>
            <div className="relative">
              <Link2 className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id={`${ids}-url`}
                autoFocus={!editing && !form.url}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                className="pr-9 pl-9"
                placeholder="https://"
                value={form.url}
                onChange={(e) => (set({ url: e.target.value }), setError(''))}
              />
              {fetching === 'loading' && <Loader2 className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-label={t('bm.fetching')} />}
            </div>
            {/* No room is kept for it: it opens below the field when there's something to say. */}
            <div className={cn('grid transition-[grid-template-rows] duration-200 ease-[var(--ease-out)]', status ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
              <p role="status" className="min-h-0 overflow-hidden text-xs text-muted-foreground">
                {status && <span className="block pt-1.5">{status}</span>}
              </p>
            </div>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={`${ids}-title`} className="text-sm font-medium">
              {t('bm.title')}
            </label>
            <Input
              id={`${ids}-title`}
              value={form.title}
              maxLength={300}
              placeholder={url ? hostOf(url) : ''}
              onChange={(e) => (set({ title: e.target.value }), setTouched((x) => ({ ...x, title: true })))}
            />
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={`${ids}-desc`} className="text-sm font-medium">
              {t('bm.description')}
            </label>
            <Textarea
              id={`${ids}-desc`}
              rows={2}
              value={form.description}
              maxLength={MAX_DESCRIPTION}
              onChange={(e) => (set({ description: e.target.value }), setTouched((x) => ({ ...x, description: true })))}
            />
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={`${ids}-notes`} className="text-sm font-medium">
              {t('bm.notes')}
            </label>
            <Textarea id={`${ids}-notes`} rows={3} value={form.body} placeholder={t('bm.notesPlaceholder')} onChange={(e) => set({ body: e.target.value })} />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <LabelMenu value={form.labels} allLabels={allLabels} onChange={(labels) => set({ labels })} text="always" />
            <CategoryMenu value={form.category} categories={categories} onChange={(c) => set({ category: c })} onCreate={onCreateCategory} text="always" />
            {category && (
              <button
                type="button"
                className="flex items-center gap-1 rounded-full bg-foreground/[0.07] py-0.5 pr-2 pl-0.5 text-xs font-medium hover:line-through"
                title={t('cat.removeFrom', { name: category.title })}
                onClick={() => set({ category: undefined })}
              >
                <CategoryIcon icon={category.icon} color={category.color} className="size-4 rounded-full [&_svg]:size-2.5" />
                {category.title}
              </button>
            )}
            {form.labels.map((l) => (
              <button
                key={l}
                type="button"
                className="rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs hover:line-through"
                title={t('ed.removeLabel', { l })}
                onClick={() => set({ labels: form.labels.filter((x) => x !== l) })}
              >
                {l}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={form.unread} onChange={(e) => set({ unread: e.target.checked })} />
              {t('bm.readLater')}
            </label>
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" aria-busy={saving || undefined} disabled={!form.url.trim() || saving}>
              {saving && <Loader2 className="animate-spin" />} {editing ? t('cat.save') : t('bm.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
