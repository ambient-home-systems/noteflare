import { Fragment, useState, type ReactNode } from 'react'
import { Check, FolderInput, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { MAX_CATEGORY_NAME, type Categories } from '@/lib/categories'
import { isCoarsePointer } from '@/lib/viewport'
import { cn } from '@/lib/utils'
import { CategoryIcon } from './CategoryIcon'

interface Props {
  /** The note's category id; undefined for none, or for a selection that has no single value. */
  value?: string
  categories: Categories
  /** Called with the chosen category id, or undefined for "No category". */
  onChange: (id: string | undefined) => void
  /** Make a top-level category with this name and return its id. */
  onCreate: (name: string) => string
  disabled?: boolean
  /** Show "Category" beside the icon: always, or from 640px up ('wide'). */
  text?: 'always' | 'wide'
}

/** Choose a note's category, or type a new name to make one. */
export function CategoryMenu({ value, categories, onChange, onCreate, disabled, text }: Props) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const q = query.trim()
  const match = (name: string) => name.toLocaleLowerCase().includes(q.toLocaleLowerCase())
  const exact = [...categories.byId.values()].some((c) => c.title.toLocaleLowerCase() === q.toLocaleLowerCase())
  const create = () => {
    if (!q || exact) return
    onChange(onCreate(q.slice(0, MAX_CATEGORY_NAME)))
    setQuery('')
  }
  const current = value ? categories.byId.get(value) : undefined
  const label = current ? `${t('cat.menu')}: ${current.title}` : t('cat.menu')

  const option = (id: string | undefined, content: ReactNode, indent = false) => (
    <DropdownMenuItem key={id ?? 'none'} onSelect={() => onChange(id)} className={cn(indent && 'pl-7')}>
      {content}
      <span className="ml-auto grid size-4 place-items-center">{value === id && <Check />}</span>
    </DropdownMenuItem>
  )

  return (
    <DropdownMenu onOpenChange={(o) => !o && setQuery('')}>
      <Tooltip label={label}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size={text ? 'sm' : 'icon-sm'}
            aria-label={label}
            disabled={disabled}
            className={cn(current && 'text-link', text === 'wide' && 'max-sm:aspect-square max-sm:px-0')}
          >
            <FolderInput />
            {text && <span className={cn(text === 'wide' && 'max-sm:hidden')}>{t('cat.menu')}</span>}
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent className="max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] w-64 overflow-y-auto" align="start" side="top" collisionPadding={8}>
        <DropdownMenuLabel>{t('cat.menu')}</DropdownMenuLabel>
        <div className="px-1 pb-1">
          <Input
            autoFocus={!isCoarsePointer()}
            enterKeyHint="done"
            value={query}
            placeholder={t('cat.search')}
            className="h-8"
            maxLength={MAX_CATEGORY_NAME}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation() // keep the menu's typeahead from swallowing keystrokes
              if (e.key === 'Enter') create()
            }}
          />
        </div>
        {!q && option(undefined, <span className="text-muted-foreground">{t('cat.noCategory')}</span>)}
        {categories.tree.map((node) => {
          const children = node.children.filter((c) => !q || match(c.title))
          if (q && !match(node.category.title) && !children.length) return null
          return (
            <Fragment key={node.category.id}>
              {option(node.category.id, <><CategoryIcon icon={node.category.icon} color={node.category.color} className="size-5 [&_svg]:size-3" /> <span className="truncate">{node.category.title}</span></>)}
              {children.map((c) => option(c.id, <><CategoryIcon icon={c.icon} color={c.color} className="size-5 [&_svg]:size-3" /> <span className="truncate">{c.title}</span></>, true))}
            </Fragment>
          )
        })}
        {q && !exact && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={create}>
              <Plus /> <span className="truncate">{t('cat.createNamed', { name: q })}</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
