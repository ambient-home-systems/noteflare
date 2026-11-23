import { useId, useState, type FormEvent } from 'react'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { NOTE_COLORS, type NoteColor } from '@/lib/crypto'
import { CATEGORY_ICONS, MAX_CATEGORY_NAME, type Categories, type CategoryIconName } from '@/lib/categories'
import { cn } from '@/lib/utils'
import { CATEGORY_ICON_COMPONENTS, CategoryIcon } from './CategoryIcon'
import { colorVar } from './noteColors'

export interface CategoryValues {
  name: string
  color: NoteColor
  icon: CategoryIconName
  parentId?: string
}

/** What the dialog is for: a new category (maybe inside a parent), or editing one. Null when closed. */
export type CategoryDialogMode = { kind: 'new'; parentId?: string } | { kind: 'edit'; id: string } | null

interface Props {
  mode: CategoryDialogMode
  categories: Categories
  onClose: () => void
  onSave: (values: CategoryValues) => void
}

/** Create or edit a category: its name, color, icon, and which category it sits in. */
export function CategoryDialog({ mode, categories, onClose, onSave }: Props) {
  const { t } = useI18n()
  const ids = useId()
  const editing = mode?.kind === 'edit' ? categories.byId.get(mode.id) : undefined
  const initial = (): CategoryValues => ({
    name: editing?.title ?? '',
    color: editing?.color ?? 'default',
    icon: (CATEGORY_ICONS as readonly string[]).includes(editing?.icon ?? '') ? (editing!.icon as CategoryIconName) : 'folder',
    parentId: mode?.kind === 'new' ? mode.parentId : editing ? categories.parentOf(editing.id)?.id : undefined,
  })
  const [values, setValues] = useState(initial)
  const [shown, setShown] = useState(mode)
  if (mode !== shown) {
    setShown(mode)
    if (mode) setValues(initial())
  }

  // One level only: a category with subcategories stays at the top, and only top-level ones can be parents.
  const hasChildren = !!editing && categories.tree.some((n) => n.category.id === editing.id && n.children.length > 0)
  const parents = categories.tree.map((n) => n.category).filter((c) => c.id !== editing?.id)
  const name = values.name.trim()
  const set = (patch: Partial<CategoryValues>) => setValues((v) => ({ ...v, ...patch }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!name) return
    onSave({ ...values, name })
    onClose()
  }

  return (
    <Dialog open={mode !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <CategoryIcon icon={values.icon} color={values.color} className="size-7 [&_svg]:size-4" />
            {editing ? t('cat.edit') : values.parentId ? t('cat.newSub') : t('cat.new')}
          </DialogTitle>
          <DialogDescription className="sr-only">{t('cat.dialogHint')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-5">
          <div className="grid gap-1.5">
            <label htmlFor={`${ids}-name`} className="text-sm font-medium">
              {t('cat.name')}
            </label>
            <Input
              id={`${ids}-name`}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              value={values.name}
              maxLength={MAX_CATEGORY_NAME}
              placeholder={t('cat.namePlaceholder')}
              enterKeyHint="done"
              onChange={(e) => set({ name: e.target.value })}
            />
          </div>

          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">{t('cat.color')}</legend>
            <div className="flex flex-wrap gap-1.5">
              {NOTE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={t(`color.${c}`)}
                  aria-label={t(`color.${c}`)}
                  aria-pressed={values.color === c}
                  onClick={() => set({ color: c })}
                  className="grid size-8 place-items-center rounded-full border-2 border-transparent outline-none transition-transform duration-150 hover:scale-110 focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:border-foreground/60"
                  style={{ background: colorVar(c), boxShadow: 'inset 0 0 0 1px color-mix(in oklab, var(--foreground) 14%, transparent)' }}
                >
                  {values.color === c && <Check className="size-4" />}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">{t('cat.icon')}</legend>
            <div className="grid grid-cols-8 gap-1.5">
              {CATEGORY_ICONS.map((name) => {
                const Icon = CATEGORY_ICON_COMPONENTS[name]
                return (
                  <button
                    key={name}
                    type="button"
                    title={t(`cat.icons.${name}`)}
                    aria-label={t(`cat.icons.${name}`)}
                    aria-pressed={values.icon === name}
                    onClick={() => set({ icon: name })}
                    className={cn(
                      'grid aspect-square place-items-center rounded-lg text-foreground/75 outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4',
                      values.icon === name && 'bg-primary/15 text-foreground ring-1 ring-primary/50',
                    )}
                  >
                    <Icon />
                  </button>
                )
              })}
            </div>
          </fieldset>

          {(parents.length > 0 || values.parentId) && (
            <div className="grid gap-1.5">
              <label htmlFor={`${ids}-parent`} className="text-sm font-medium">
                {t('cat.parent')}
              </label>
              <select
                id={`${ids}-parent`}
                value={values.parentId ?? ''}
                disabled={hasChildren}
                onChange={(e) => set({ parentId: e.target.value || undefined })}
                className="h-9 rounded-md border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60"
              >
                <option value="">{t('cat.topLevel')}</option>
                {parents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
              {hasChildren && <p className="text-xs text-muted-foreground">{t('cat.parentLocked')}</p>}
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={!name}>
              {editing ? t('cat.save') : t('cat.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
