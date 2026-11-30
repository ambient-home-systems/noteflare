import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CopyPlus, History, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Segmented } from '@/components/ui/segmented'
import { dateLocale, useI18n } from '@/i18n'
import { confirm } from '@/lib/confirm'
import type { Note } from '@/lib/notes'
import { daysAgo, groupByDay, type RevisionSource, type RevisionText } from '@/lib/revisions'
import { personName } from '@/lib/spaces'
import { collapseUnchanged, diffNotes } from '@/lib/textDiff'
import { shortDate } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { NoteRevisionInfo } from '../../shared/types'
import { NoteMarkdown } from './NoteMarkdown'

/** In a shared notebook, versions are opened in the background (to say who saved each): at most this many, this many at a time. */
const BACKGROUND_MAX = 50
const BACKGROUND_AT_ONCE = 3

type Opened = RevisionText | 'failed'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The note as it is in the editor now. */
  note: Note
  source: RevisionSource
  /** Put a title and text into the note, as an edit in the editor. */
  onRestore: (text: { title: string; body: string }) => void
  /** Make a new note with this title and text (and the note's other fields). */
  onCopy: (text: { title: string; body: string }) => void
}

/**
 * Version history (docs/PLAN.md section 9): the note's earlier versions by day, each read as it
 * was or as Changes against the note now, and restored as an ordinary edit. Opened versions are
 * kept in memory while the dialog is open, never on the device.
 */
export function VersionHistoryDialog({ open, onOpenChange, note, source, onRestore, onCopy }: Props) {
  const { t } = useI18n()
  const [list, setList] = useState<NoteRevisionInfo[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)
  const [view, setView] = useState<'version' | 'changes'>('version')
  const [busy, setBusy] = useState(false)
  // Opened versions, by version; a tick redraws when one arrives.
  const opened = useRef(new Map<number, Opened>())
  const loading = useRef(new Map<number, Promise<void>>())
  const [, setTick] = useState(0)
  const noteId = note.id

  const load = useCallback(
    (version: number) => {
      if (opened.current.has(version)) return Promise.resolve()
      const running = loading.current.get(version)
      if (running) return running
      const p = source
        .open(noteId, version)
        .then(
          (text) => void opened.current.set(version, text),
          () => void opened.current.set(version, 'failed'),
        )
        .finally(() => {
          loading.current.delete(version)
          setTick((n) => n + 1)
        })
      loading.current.set(version, p)
      return p
    },
    [source, noteId],
  )

  // The list, each time the dialog opens (and on Try again).
  useEffect(() => {
    if (!open) return
    let live = true
    opened.current = new Map()
    loading.current = new Map()
    setState('loading')
    setView('version')
    source.list(noteId).then(
      (l) => {
        if (!live) return
        setList(l)
        setSelected(l[0]?.version ?? null)
        setState('ready')
      },
      () => live && setState('failed'),
    )
    return () => {
      live = false
    }
  }, [open, attempt, source, noteId])

  // The selected version; in a shared notebook, the newest ones in the background too.
  useEffect(() => {
    if (!open || state !== 'ready') return
    if (selected !== null) void load(selected)
    if (!source.shared) return
    let live = true
    const queue = list.slice(0, BACKGROUND_MAX).map((r) => r.version)
    const worker = async () => {
      while (live && queue.length) await load(queue.shift()!)
    }
    for (let i = 0; i < BACKGROUND_AT_ONCE; i++) void worker()
    return () => {
      live = false
    }
  }, [open, state, selected, list, source.shared, load])

  const days = useMemo(() => groupByDay(list), [list])
  const current = selected !== null ? opened.current.get(selected) : undefined
  const text = current && current !== 'failed' ? current : null
  const now = { title: note.title, body: note.body }
  const same = !!text && text.title === now.title && text.body === now.body
  const diff = useMemo(() => (text && view === 'changes' ? collapseUnchanged(diffNotes(text, now)) : null), [text, view, now.title, now.body]) // eslint-disable-line react-hooks/exhaustive-deps

  const dayLabel = (day: number) => {
    const ago = daysAgo(day)
    if (ago > 1) return shortDate(day)
    const s = new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' }).format(-ago, 'day')
    return s.charAt(0).toLocaleUpperCase(dateLocale()) + s.slice(1)
  }
  const time = (ms: number) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' })

  const restore = async () => {
    if (!text || selected === null) return
    setBusy(true)
    try {
      if (!(await source.prepareRestore(noteId))) return void toast.error(t('vh.restoreFailed'))
      const before = { title: note.title, body: note.body }
      onRestore({ title: text.title, body: text.body })
      onOpenChange(false)
      toast(t('vh.restored'), { action: { label: t('common.undo'), onClick: () => onRestore(before) } })
    } finally {
      setBusy(false)
    }
  }

  const removeOne = async () => {
    if (selected === null) return
    const ok = await confirm({ title: t('vh.deleteTitle'), message: t('vh.deleteBody'), confirmLabel: t('vh.deleteConfirm'), destructive: true })
    if (!ok) return
    setBusy(true)
    try {
      await source.remove(noteId, selected)
      const rest = list.filter((r) => r.version !== selected)
      const at = list.findIndex((r) => r.version === selected)
      setList(rest)
      setSelected(rest[Math.min(at, rest.length - 1)]?.version ?? null)
      opened.current.delete(selected)
    } catch {
      toast.error(t('vh.deleteFailed'))
    } finally {
      setBusy(false)
    }
  }

  const removeAll = async () => {
    const ok = await confirm({ title: t('vh.deleteAllTitle'), message: t('vh.deleteAllBody'), confirmLabel: t('vh.deleteAllConfirm'), destructive: true })
    if (!ok) return
    setBusy(true)
    try {
      await source.removeAll(noteId)
      setList([])
      setSelected(null)
      opened.current = new Map()
    } catch {
      toast.error(t('vh.deleteFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Over the editor: clicks and keys inside must not reach it. */}
      <DialogContent className="desk:max-w-4xl" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="size-5" aria-hidden /> {t('vh.title')}
          </DialogTitle>
          <DialogDescription>{t('vh.lead')}</DialogDescription>
        </DialogHeader>

        {state === 'failed' ? (
          <div className="grid justify-items-start gap-2 text-sm">
            <p className="text-muted-foreground">{t('vh.offline')}</p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              <RefreshCw /> {t('vh.tryAgain')}
            </Button>
          </div>
        ) : state === 'loading' ? (
          <div className="grid gap-4 desk:grid-cols-[14rem_minmax(0,1fr)]" aria-busy>
            <div className="grid content-start gap-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton h-9 rounded-md" />
              ))}
            </div>
            <div className="skeleton h-48 rounded-md" />
          </div>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('vh.empty')}</p>
        ) : (
          <div className="grid gap-4 desk:grid-cols-[14rem_minmax(0,1fr)]">
            {/* The versions, by day; on phones a short scrolling list above the version. */}
            <nav aria-label={t('vh.list')} className="max-h-40 overflow-y-auto overscroll-contain rounded-md border p-1 desk:max-h-[60vh]">
              {days.map((d) => (
                <div key={d.day} className="grid gap-0.5 pb-1">
                  <p className="px-2 pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground">{dayLabel(d.day)}</p>
                  {d.revisions.map((r) => {
                    const o = opened.current.get(r.version)
                    const who = source.shared && r.savedBy && o && o !== 'failed' && !o.live ? personName(r.savedBy) : null
                    return (
                      <button
                        key={r.version}
                        type="button"
                        aria-current={r.version === selected || undefined}
                        onClick={() => setSelected(r.version)}
                        className="grid rounded px-2 py-1.5 text-left text-sm outline-none hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring aria-[current]:bg-primary/10 aria-[current]:font-medium [@media(pointer:coarse)]:py-2.5"
                      >
                        <span className="tabular-nums">{time(r.savedAt)}</span>
                        {who && <span className="truncate text-xs font-normal text-muted-foreground">{t('vh.savedBy', { name: who })}</span>}
                      </button>
                    )
                  })}
                </div>
              ))}
            </nav>

            <div className="grid min-w-0 content-start gap-3">
              <Segmented
                label={t('vh.show')}
                value={view}
                onChange={setView}
                className="desk:max-w-xs"
                options={[
                  { value: 'version', label: t('vh.version') },
                  { value: 'changes', label: t('vh.changes') },
                ]}
              />
              <div className="max-h-[45vh] min-h-32 overflow-y-auto overscroll-contain rounded-md border p-3 desk:max-h-[50vh]" aria-live="polite">
                {current === 'failed' ? (
                  <p className="text-sm text-muted-foreground">{t('vh.unreadable')}</p>
                ) : !text ? (
                  <div className="grid gap-2" aria-busy>
                    <div className="skeleton h-5 w-1/2 rounded" />
                    <div className="skeleton h-20 rounded" />
                  </div>
                ) : view === 'version' ? (
                  <article className="grid gap-2">
                    <h3 className={cn('text-base font-semibold', !text.title && 'text-muted-foreground')}>{text.title || t('vh.untitled')}</h3>
                    {text.body && <NoteMarkdown source={text.body} />}
                  </article>
                ) : same ? (
                  <p className="text-sm text-muted-foreground">{t('vh.same')}</p>
                ) : (
                  <div className="grid gap-2">
                    <p className="text-xs text-muted-foreground">{t('vh.changesLead')}</p>
                    <ol className="font-mono text-xs leading-relaxed">
                      {diff!.map((l, i) =>
                        l.kind === 'gap' ? (
                          <li key={i} className="py-1 text-muted-foreground italic">
                            {t('vh.gap', { n: l.count })}
                          </li>
                        ) : (
                          <li
                            key={i}
                            className={cn(
                              'flex gap-2 rounded-sm px-1 whitespace-pre-wrap break-words',
                              l.kind === 'removed' && 'bg-destructive/10 text-destructive',
                              l.kind === 'added' && 'bg-primary/10 text-primary',
                            )}
                          >
                            <span aria-hidden className="w-3 shrink-0 select-none">
                              {l.kind === 'removed' ? '−' : l.kind === 'added' ? '+' : ' '}
                            </span>
                            {l.kind !== 'same' && <span className="sr-only">{l.kind === 'removed' ? t('vh.removed') : t('vh.added')}: </span>}
                            <span className="min-w-0">{l.text || ' '}</span>
                          </li>
                        ),
                      )}
                    </ol>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {source.canChange && (
                  <Button size="sm" onClick={() => void restore()} disabled={!text || same || busy}>
                    <RotateCcw /> {t('vh.restore')}
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => text && onCopy({ title: text.title, body: text.body })} disabled={!text}>
                  <CopyPlus /> {t('vh.copy')}
                </Button>
                {source.canChange && (
                  <>
                    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => void removeOne()} disabled={selected === null || busy}>
                      <Trash2 /> {t('vh.delete')}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => void removeAll()} disabled={busy}>
                      {t('vh.deleteAll')}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
