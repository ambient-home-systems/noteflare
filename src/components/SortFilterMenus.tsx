import { ArrowDownWideNarrow, Funnel, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import type { MessageKey } from '@/i18n/en'
import { NOTE_COLORS, type NoteColor } from '@/lib/crypto'
import { filterCount, hasFilters, type NoteFilters } from '@/lib/noteFilters'
import { SORTS, type NoteSort } from '@/lib/sortNotes'
import { cn } from '@/lib/utils'
import { colorVar } from './noteColors'

export const SORT_LABEL: Record<NoteSort, MessageKey> = {
  manual: 'sort.manual',
  edited: 'sort.edited',
  created: 'sort.created',
  title: 'sort.title',
}

/** The Sort menu: Your order, Last edited, Date created, Title. */
export function SortMenu({ sort, onSort, pinned = true, className }: { sort: NoteSort; onSort: (s: NoteSort) => void; pinned?: boolean; className?: string }) {
  const { t } = useI18n()
  const label = t('sort.trigger', { sort: t(SORT_LABEL[sort]) })
  return (
    <DropdownMenu>
      <Tooltip label={label}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={label} className={cn('text-muted-foreground', sort !== 'manual' && 'text-foreground', className)}>
            <ArrowDownWideNarrow />
            <span className="max-sm:sr-only">{sort === 'manual' ? t('sort.button') : t(SORT_LABEL[sort])}</span>
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={sort} onValueChange={(v) => onSort(v as NoteSort)}>
          {SORTS.map((s) => (
            <DropdownMenuRadioItem key={s} value={s}>
              {t(SORT_LABEL[s])}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {pinned && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('sort.pinnedFirst')}</DropdownMenuLabel>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The name of one filter, as its chip and the empty board say it. */
export function useFilterNames() {
  const { t } = useI18n()
  const colorName = (c: NoteColor) => (c === 'default' ? t('filter.noColor') : t(`color.${c}` as MessageKey))
  return (f: NoteFilters): { key: keyof NoteFilters; name: string }[] => [
    ...(f.color ? [{ key: 'color' as const, name: colorName(f.color) }] : []),
    ...(f.unlabeled ? [{ key: 'unlabeled' as const, name: t('filter.unlabeled') }] : []),
    ...(f.tasks ? [{ key: 'tasks' as const, name: t('filter.tasks') }] : []),
    ...(f.files ? [{ key: 'files' as const, name: t('filter.files') }] : []),
  ]
}

/** The Filter menu: a color, no label, unticked checkboxes, attachments. */
export function FilterMenu({ filters, onFilters, labels = true }: { filters: NoteFilters; onFilters: (f: NoteFilters) => void; labels?: boolean }) {
  const { t } = useI18n()
  const n = filterCount(filters)
  const label = n ? t('filter.trigger', { n }) : t('filter.button')
  const set = (patch: NoteFilters) => {
    const next: NoteFilters = { ...filters, ...patch }
    for (const k of Object.keys(next) as (keyof NoteFilters)[]) if (!next[k]) delete next[k]
    onFilters(next)
  }
  return (
    <DropdownMenu>
      <Tooltip label={label}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={label} className={cn('text-muted-foreground', n > 0 && 'text-foreground')}>
            <Funnel />
            <span className="max-sm:sr-only">{t('filter.button')}</span>
            {n > 0 && <span className="rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground tabular-nums">{n}</span>}
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <span className="size-4 rounded-full border" style={{ background: filters.color ? colorVar(filters.color) : undefined }} aria-hidden />
            {t('filter.color')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={filters.color ?? ''} onValueChange={(v) => set({ color: (v || undefined) as NoteColor | undefined })}>
              <DropdownMenuRadioItem value="">{t('filter.anyColor')}</DropdownMenuRadioItem>
              {NOTE_COLORS.map((c) => (
                <DropdownMenuRadioItem key={c} value={c}>
                  <span className="size-4 rounded-full border" style={{ background: colorVar(c) }} aria-hidden />
                  {c === 'default' ? t('filter.noColor') : t(`color.${c}` as MessageKey)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {labels && (
          <DropdownMenuCheckboxItem checked={!!filters.unlabeled} onCheckedChange={(on) => set({ unlabeled: on })}>
            {t('filter.unlabeled')}
          </DropdownMenuCheckboxItem>
        )}
        <DropdownMenuCheckboxItem checked={!!filters.tasks} onCheckedChange={(on) => set({ tasks: on })}>
          {t('filter.tasks')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={!!filters.files} onCheckedChange={(on) => set({ files: on })}>
          {t('filter.files')}
        </DropdownMenuCheckboxItem>
        {hasFilters(filters) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onFilters({})}>
              <X /> {t('filter.clear')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The filters that are on, as chips with ×, and Clear filters when there's more than one. */
export function FilterChips({ filters, onFilters }: { filters: NoteFilters; onFilters: (f: NoteFilters) => void }) {
  const { t } = useI18n()
  const names = useFilterNames()(filters)
  if (!names.length) return null
  return (
    <ul aria-label={t('nb.filters')} className="mb-5 flex flex-wrap items-center gap-1.5 px-1">
      {names.map(({ key, name }) => (
        <li key={key}>
          <button
            type="button"
            aria-label={t('filter.remove', { f: name })}
            onClick={() => {
              const next = { ...filters }
              delete next[key]
              onFilters(next)
            }}
            className="flex items-center gap-1 rounded-full bg-primary py-1 pr-1.5 pl-2.5 text-xs font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {key === 'color' && filters.color && <span className="size-3 rounded-full border border-primary-foreground/40" style={{ background: colorVar(filters.color) }} aria-hidden />}
            {name} <X aria-hidden className="size-3.5" />
          </button>
        </li>
      ))}
      {names.length > 1 && (
        <li>
          <button type="button" className="rounded px-1 text-xs font-medium text-link underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onFilters({})}>
            {t('filter.clear')}
          </button>
        </li>
      )}
    </ul>
  )
}
