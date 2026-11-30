import { useDeferredValue, useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react'
import { Archive, Bell, Bookmark, BookmarkPlus, BookCopy, Folder, Image, Keyboard, LayoutTemplate, Lock, Plus, RefreshCw, Settings, SquareCheckBig, StickyNote, SunMoon, Tag, Trash2, type LucideIcon } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useI18n, type MessageKey } from '@/i18n'
import { isBookmark } from '@/lib/kinds'
import { isMac } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { switcherResults, type CommandId, type SwitcherHit, type SwitcherInput, type SwitcherSection } from '@/lib/switcher'

interface Props extends Omit<SwitcherInput, 'query'> {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Go where a row points; `newTab` with Ctrl/⌘+Enter (or a Ctrl/⌘-click). */
  onPick: (hit: SwitcherHit, opts: { newTab: boolean; query: string }) => void
}

const SECTION: Record<SwitcherSection, MessageKey> = {
  recent: 'qs.recent',
  edited: 'qs.edited',
  items: 'qs.items',
  folders: 'qs.folders',
  labels: 'qs.labels',
  notebooks: 'qs.notebooks',
  places: 'qs.places',
  commands: 'qs.commands',
}

const PLACE_ICON: Record<string, LucideIcon> = { notes: StickyNote, bookmarks: Bookmark, media: Image, reminders: Bell, archive: Archive, trash: Trash2 }
const COMMAND_ICON: Record<CommandId, LucideIcon> = {
  newNote: Plus,
  newChecklist: SquareCheckBig,
  newBookmark: BookmarkPlus,
  templates: LayoutTemplate,
  sync: RefreshCw,
  lock: Lock,
  theme: SunMoon,
  shortcuts: Keyboard,
}

function iconOf(hit: SwitcherHit): LucideIcon {
  switch (hit.kind) {
    case 'item':
      return isBookmark(hit.item) ? Bookmark : StickyNote
    case 'folder':
      return Folder
    case 'label':
      return Tag
    case 'notebook':
      return hit.id === 'protected' ? Lock : BookCopy
    case 'place':
      return hit.id.startsWith('settings:') ? Settings : (PLACE_ICON[hit.id] ?? StickyNote)
    case 'command':
      return COMMAND_ICON[hit.id]
  }
}

const hitKey = (hit: SwitcherHit): string => {
  switch (hit.kind) {
    case 'item':
      return `i:${hit.book.id}:${hit.item.id}`
    case 'folder':
      return `f:${hit.book.id}:${hit.id}`
    case 'label':
      return `l:${hit.book.id}:${hit.label}`
    case 'notebook':
      return `n:${hit.id}`
    default:
      return `${hit.kind}:${hit.id}`
  }
}

/**
 * The quick switcher (docs/PLAN.md section 13): one box over the page that goes to a note, a
 * bookmark, a folder, a label, a notebook, a place or a command. Focus stays in the field; ↑ ↓ move
 * the highlight, Enter goes, Ctrl/⌘+Enter opens in a new tab, Esc closes. Loaded when first opened.
 */
export function QuickSwitcher({ open, onOpenChange, onPick, ...input }: Props) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()
  // Opening again starts afresh.
  useEffect(() => {
    if (open) (setQuery(''), setActive(0))
  }, [open])
  // Typing stays quick with thousands of notes: the list follows a moment behind.
  const shown = useDeferredValue(query)
  const { books, recent, notebooks, places, commands, name } = input
  const sections = useMemo(
    () => (open ? switcherResults({ query: shown, books, recent, notebooks, places, commands, name }) : []),
    [open, shown, books, recent, notebooks, places, commands, name],
  )
  const flat = useMemo(() => sections.flatMap((s) => s.hits), [sections])
  const current = Math.min(active, Math.max(flat.length - 1, 0))
  useEffect(() => setActive(0), [shown])
  const rowId = (i: number) => `${listId}-${i}`
  useEffect(() => {
    if (open) document.getElementById(rowId(current))?.scrollIntoView({ block: 'nearest' })
  }, [open, current]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (hit: SwitcherHit | undefined, newTab: boolean) => hit && onPick(hit, { newTab, query: shown })
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step && flat.length) {
      e.preventDefault()
      return setActive((current + step + flat.length) % flat.length)
    }
    if ((e.key === 'Home' || e.key === 'End') && e.ctrlKey && flat.length) {
      e.preventDefault()
      return setActive(e.key === 'Home' ? 0 : flat.length - 1)
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      pick(flat[current], e.ctrlKey || e.metaKey)
    }
  }

  const first = books[0]?.id
  const where = (book: { id: string | null; name: string }) => (book.id === first ? '' : book.name)
  let index = -1
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-quick-switcher
        showClose={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement).querySelector('input')?.focus()
        }}
        className="top-[12vh] max-w-xl translate-y-0 gap-0 overflow-hidden p-0 max-sm:top-[calc(var(--vvt,0px)+0.75rem)] max-sm:max-h-[calc(var(--vvh,100dvh)-1.5rem)] max-sm:translate-y-0 max-sm:overflow-hidden max-sm:p-0 sm:max-h-[min(34rem,76vh)] flex flex-col"
      >
        <DialogTitle className="sr-only">{t('qs.title')}</DialogTitle>
        <input
          type="text"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={flat.length ? rowId(current) : undefined}
          aria-label={t('qs.title')}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKey}
          placeholder={t('qs.placeholder')}
          className="h-13 w-full shrink-0 border-b bg-transparent px-4 text-base outline-none placeholder:text-muted-foreground"
        />
        <div role="listbox" id={listId} aria-label={t('qs.title')} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
          {sections.map((s) => (
            <div key={s.section} role="group" aria-labelledby={`${listId}-${s.section}`} className="not-first:mt-1.5">
              <div id={`${listId}-${s.section}`} role="presentation" className="px-2.5 pt-1.5 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {t(SECTION[s.section])}
              </div>
              {s.hits.map((hit) => {
                const i = ++index
                const Icon = iconOf(hit)
                const { label, detail, meta, badge } = describe(hit)
                return (
                  <div
                    key={hitKey(hit)}
                    id={rowId(i)}
                    role="option"
                    aria-selected={i === current}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-control px-2.5 py-2 text-sm select-none [@media(pointer:coarse)]:min-h-11',
                      i === current && 'bg-accent text-accent-foreground',
                    )}
                    // The field keeps focus, so typing goes on after a click elsewhere in the list.
                    onPointerDown={(e) => e.preventDefault()}
                    onPointerMove={() => i !== current && setActive(i)}
                    // On a Mac a Ctrl-click is a right-click (the browser's menu), so only ⌘ opens a new tab there.
                    onClick={(e) => pick(hit, isMac ? e.metaKey : e.ctrlKey || e.metaKey)}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{label}</span>
                      {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
                    </span>
                    {badge && <span className="shrink-0 rounded-full bg-foreground/[0.07] px-1.5 text-[11px] text-muted-foreground">{badge}</span>}
                    {meta && <span className="max-w-[35%] shrink-0 truncate text-xs text-muted-foreground">{meta}</span>}
                  </div>
                )
              })}
            </div>
          ))}
          {!flat.length && <p className="px-2.5 py-3 text-sm text-muted-foreground">{shown.trim() ? t('qs.none') : t('qs.empty')}</p>}
        </div>
        <p className="shrink-0 border-t px-4 py-2 text-xs text-muted-foreground max-sm:hidden" aria-hidden>
          {t('qs.hint', { mod: isMac ? '⌘' : 'Ctrl' })}
        </p>
      </DialogContent>
    </Dialog>
  )

  function describe(hit: SwitcherHit): { label: string; detail?: string; meta?: string; badge?: string } {
    switch (hit.kind) {
      case 'item': {
        const book = where(hit.book)
        return {
          label: name(hit.item) || t('card.untitled'),
          detail: hit.line,
          meta: [book, hit.folder].filter(Boolean).join(' › '),
          badge: hit.item.archived ? t('links.archived') : undefined,
        }
      }
      case 'folder':
        return { label: hit.parent ? `${hit.parent} › ${hit.title}` : hit.title, meta: where(hit.book) }
      case 'label':
        return { label: `#${hit.label}`, meta: where(hit.book) }
      default:
        return { label: hit.name }
    }
  }
}
