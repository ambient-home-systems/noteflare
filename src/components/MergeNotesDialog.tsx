import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Bell, Combine, Link2Off, TriangleAlert } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { formatBytes } from '@/lib/attachments'
import { mergeNotes, type MergeResult } from '@/lib/mergeNotes'
import type { Note } from '@/lib/notes'
import { cardName } from './NoteCard'
import { formatReminder } from './ReminderMenu'
import { colorVar } from './noteColors'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The notes to merge, in the order the board shows them. */
  notes: readonly Note[]
  /** Ask the server whether any of them has a public link (not in the demo or in Protected). */
  checkLinks: boolean
  onMerge: (result: MergeResult) => void
}

/**
 * Merge notes (docs/PLAN.md section 17): the notes in order, a title to change (the first note's),
 * and what happens to reminders and public links. Refuses a result over the note size limit.
 */
export function MergeNotesDialog({ open, onOpenChange, notes, checkLinks, onMerge }: Props) {
  const { t } = useI18n()
  const titleId = useId()
  const submitRef = useRef<HTMLButtonElement>(null)
  const [title, setTitle] = useState('')
  const [linked, setLinked] = useState(0)
  // Each time it opens: the first note's title, and a fresh look at public links.
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const key = open ? notes.map((n) => n.id).join(',') : null
  if (key !== openedFor) {
    setOpenedFor(key)
    if (key) setTitle(notes[0]?.title ?? '')
    setLinked(0)
  }
  useEffect(() => {
    if (!key || !checkLinks) return
    let live = true
    const ids = new Set(key.split(','))
    const now = Date.now()
    api
      .listShares()
      .then((all) => live && setLinked(new Set(all.filter((s) => ids.has(s.noteId) && (s.expiresAt === null || s.expiresAt > now)).map((s) => s.noteId)).size))
      .catch(() => {}) // offline: nothing said, as nothing is known
    return () => {
      live = false
    }
  }, [key, checkLinks])

  const result = useMemo(() => (open ? mergeNotes(notes, title) : null), [open, notes, title])
  if (!result) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md gap-3"
        // Merge has the focus, not the title: changing it is optional, and on a phone the keyboard would cover the list.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          submitRef.current?.focus()
        }}
      >
        <DialogTitle className="flex items-center gap-2">
          <Combine className="size-5" aria-hidden /> {t('merge.title', { n: notes.length })}
        </DialogTitle>
        <DialogDescription>{t('merge.what', { n: notes.length })}</DialogDescription>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!result.tooLarge) onMerge(result)
          }}
        >
          <div className="grid gap-1.5">
            <label htmlFor={titleId} className="text-sm font-medium">
              {t('merge.titleLabel')}
            </label>
            <input
              id={titleId}
              value={title}
              maxLength={300}
              placeholder={t('ed.title')}
              onChange={(e) => setTitle(e.target.value)}
              className="h-9 rounded-control border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11"
            />
          </div>
          <div className="grid gap-1">
            <p className="text-sm font-medium">{t('merge.order')}</p>
            <ol className="grid max-h-48 list-decimal gap-0.5 overflow-y-auto pl-6 text-sm marker:text-muted-foreground">
              {notes.map((n) => (
                <li key={n.id} className="pl-1">
                  <span className="flex items-center gap-2">
                    <span aria-hidden className="size-2.5 shrink-0 rounded-full border border-foreground/20" style={{ background: n.color === 'default' ? undefined : colorVar(n.color) }} />
                    <span className="truncate">{cardName(n, t('card.untitled'))}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
          {result.reminders > 0 && (
            <p className="flex gap-2 text-sm text-muted-foreground">
              <Bell className="mt-0.5 size-4 shrink-0" aria-hidden />
              {result.keptReminder !== null ? t('merge.reminderKept', { when: formatReminder(result.keptReminder) }) : t('merge.remindersPast')}
            </p>
          )}
          {linked > 0 && (
            <p className="flex gap-2 text-sm text-muted-foreground">
              <Link2Off className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('merge.links', { n: linked })}
            </p>
          )}
          {result.tooLarge && (
            <p role="alert" className="flex gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('merge.tooLarge', { size: formatBytes(result.size.used), max: formatBytes(result.size.max) })}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button ref={submitRef} type="submit" disabled={result.tooLarge}>
              {t('merge.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
