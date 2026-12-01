import { useEffect, useRef, useState } from 'react'
import { Check, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { focusMenuSearch, menuSearchKey, stillPointer } from '@/lib/viewport'
import { cn } from '@/lib/utils'

interface Props {
  value: string[]
  allLabels: string[]
  onChange?: (labels: string[]) => void
  /** Called with the clicked label instead of `onChange` (for a selection that has no single value). */
  onToggle?: (label: string) => void
  disabled?: boolean
  /** Show "Labels" beside the icon: always, or from 640px up ('wide'); or under it, in a phone bar ('below'). */
  text?: 'always' | 'wide' | 'below'
}

export function LabelMenu({ value, allLabels, onChange, onToggle, disabled, text }: Props) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  // The menu focuses itself as it opens; the search box takes focus after, so typing goes there.
  useEffect(() => {
    if (open) focusMenuSearch(input)
  }, [open])
  const q = query.trim()
  const options = [...new Set([...allLabels, ...value])]
    .filter((l) => l.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.localeCompare(b))
  const canCreate = q && !options.some((l) => l.toLowerCase() === q.toLowerCase())

  const toggle = (label: string) =>
    onToggle ? onToggle(label) : onChange?.(value.includes(label) ? value.filter((l) => l !== label) : [...value, label])

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setQuery('')
      }}
    >
      <Tooltip label={t('act.labels')}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size={text === 'below' ? 'tab' : text ? 'sm' : 'icon-sm'}
            aria-label={t('act.labels')}
            disabled={disabled}
            className={cn(text === 'wide' && 'phone:aspect-square phone:px-0')}
          >
            <Tag />
            {text && <span className={cn(text === 'wide' && 'phone:hidden')}>{t('act.labels')}</span>}
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent className="w-60" align="start" side="top" collisionPadding={8}>
        <DropdownMenuLabel className="pb-0.5">{t('labels.title')}</DropdownMenuLabel>
        <p className="px-2 pb-2 text-xs text-pretty text-muted-foreground">{t('labels.hint')}</p>
        <div className="px-1 pb-1">
          <Input
            ref={input}
            enterKeyHint="done"
            value={query}
            placeholder={t('labels.search')}
            className="h-8 [@media(pointer:coarse)]:h-11"
            maxLength={40}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              menuSearchKey(e) // typing goes here, not to the menu's typeahead; arrows still move through it
              if (e.key === 'Enter' && canCreate) {
                toggle(q)
                setQuery('')
              }
            }}
          />
        </div>
        <div className="max-h-[min(14rem,calc(var(--vvh,100dvh)-10rem))] overflow-y-auto overscroll-contain">
          {options.map((l) => (
            <DropdownMenuItem key={l} {...stillPointer} onSelect={(e) => (e.preventDefault(), toggle(l))}>
              <span className="grid size-4 shrink-0 place-items-center">{value.includes(l) && <Check />}</span>
              <span className="truncate" title={l}>
                {l}
              </span>
            </DropdownMenuItem>
          ))}
          {canCreate && (
            <DropdownMenuItem {...stillPointer} onSelect={(e) => (e.preventDefault(), toggle(q), setQuery(''))}>
              <span className="size-4" />
              {t('labels.create', { q })}
            </DropdownMenuItem>
          )}
          {!options.length && !canCreate && <p className="px-2 py-1.5 text-sm text-muted-foreground">{t('labels.none')}</p>}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
