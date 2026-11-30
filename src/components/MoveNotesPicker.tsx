import { useDeferredValue, useMemo, useState } from 'react'
import { Bookmark, StickyNote } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { isBookmark, isFiled } from '@/lib/kinds'
import type { Note } from '@/lib/noteModel'
import { matcher } from '@/lib/search'

/** What a note is called in the list: its title, else its first line of text, else its link. */
export function pickerName(n: Pick<Note, 'title' | 'body' | 'bookmark'>): string {
  const title = n.title.trim()
  if (title) return title
  const line = n.body
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)/, '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .trim(),
    )
    .find(Boolean)
  return line?.slice(0, 120) || n.bookmark?.url || ''
}

/**
 * Pick notes and bookmarks to move into a notebook: a searchable list with a checkbox each, and
 * "Move N". The moving itself is the caller's (`onMove`), as for moving one note. Trashed items and
 * anything that isn't a note or a bookmark (folders) are left out.
 */
export function MoveNotesPicker({
  open,
  onOpenChange,
  name,
  items,
  onMove,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The notebook they go to. */
  name: string
  /** Your own notes (the store's notes, archived ones included). */
  items: readonly Note[]
  onMove: (ids: string[]) => void | Promise<void>
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setQuery('')
      setPicked(new Set())
    }
  }
  const q = useDeferredValue(query)

  const movable = useMemo(
    () => items.filter((n) => isFiled(n) && !n.trashedAt).sort((a, b) => b.updatedAt - a.updatedAt),
    [items],
  )
  const shown = useMemo(() => movable.filter(matcher(q)), [movable, q])
  // Picks stay while the search changes; only those still movable count.
  const chosen = movable.filter((n) => picked.has(n.id))
  const allShown = shown.length > 0 && shown.every((n) => picked.has(n.id))

  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const toggleShown = () =>
    setPicked((cur) => {
      const next = new Set(cur)
      for (const n of shown) {
        if (allShown) next.delete(n.id)
        else next.add(n.id)
      }
      return next
    })

  const move = async () => {
    if (!chosen.length || busy) return
    setBusy(true)
    try {
      await onMove(chosen.map((n) => n.id))
      onOpenChange(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="desk:max-w-lg">
        <DialogHeader>
          <DialogTitle className="pr-8">{t('sp.moveNotesInto', { name })}</DialogTitle>
          <DialogDescription>{t('sp.moveLead')}</DialogDescription>
        </DialogHeader>

        {movable.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('sp.moveEmpty')}</p>
        ) : (
          <div className="grid min-h-0 gap-3">
            <Field label={t('sp.moveSearch')}>
              {(c) => <Input {...c} type="search" autoComplete="off" enterKeyHint="search" value={query} onChange={(e) => setQuery(e.target.value)} />}
            </Field>
            <div className="flex items-center justify-between gap-2 text-sm">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={allShown} disabled={!shown.length} onChange={toggleShown} />
                {t('sp.selectShown')}
              </label>
              <span className="text-muted-foreground" aria-live="polite">
                {t('sp.pickedCount', { n: chosen.length })}
              </span>
            </div>
            <ul className="-mx-2 max-h-[min(22rem,50vh)] overflow-y-auto overscroll-contain" aria-label={t('sp.moveNotesInto', { name })}>
              {shown.map((n) => {
                const label = pickerName(n) || t('card.untitled')
                return (
                  <li key={n.id}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-accent/50">
                      <input type="checkbox" className="size-4 shrink-0 accent-[var(--primary)]" checked={picked.has(n.id)} onChange={() => toggle(n.id)} />
                      {isBookmark(n) ? (
                        <Bookmark aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <StickyNote aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {isBookmark(n) && <span className="sr-only">{t('sp.bookmarkPrefix')} </span>}
                        {label}
                      </span>
                    </label>
                  </li>
                )
              })}
              {!shown.length && <li className="px-2 py-6 text-center text-sm text-muted-foreground">{t('sp.moveNone')}</li>}
            </ul>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button aria-busy={busy || undefined} onClick={() => void move()} disabled={!chosen.length || busy}>
            {t('sp.moveN', { n: chosen.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
