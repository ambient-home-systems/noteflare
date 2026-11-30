import { useState } from 'react'
import { Check, Copy, Ellipsis, LayoutTemplate, Pencil, Plus, TextCursorInput, Trash2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import type { Note } from '@/lib/notes'
import { STARTERS, starterTemplate, templateName, type StarterId } from '@/lib/templates'
import { colorVar } from './noteColors'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** This notebook's templates, as liveTemplates lists them. */
  templates: readonly Note[]
  /** A viewer of a shared notebook: can copy a template to their own, nothing else. */
  readOnly: boolean
  onUse: (template: Note) => void
  onEdit: (template: Note) => void
  onRename: (id: string, title: string) => void
  onDelete: (template: Note) => void
  onAddStarter: (id: StarterId) => void
  /** A viewer's "Copy to my templates". */
  onCopyToMine?: (template: Note) => void
}

/**
 * Templates (docs/PLAN.md section 16): use, edit, rename and delete this notebook's, and add from
 * Starters, a short built-in set. A starter is put in your templates only when you add it.
 */
export function TemplatesDialog({ open, onOpenChange, templates, readOnly, onUse, onEdit, onRename, onDelete, onAddStarter, onCopyToMine }: Props) {
  const { t } = useI18n()
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null)
  // Starters already among your templates (by name) show as added.
  const names = new Set(templates.map((n) => templateName(n).toLocaleLowerCase()))
  const starters = STARTERS.map((id) => ({ id, name: templateName(starterTemplate(id, t)) }))

  const saveRename = () => {
    if (!renaming) return
    onRename(renaming.id, renaming.title.trim())
    setRenaming(null)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setRenaming(null)
        onOpenChange(o)
      }}
    >
      <DialogContent className="max-w-lg gap-3">
        <DialogTitle className="flex items-center gap-2">
          <LayoutTemplate className="size-5" aria-hidden /> {t('tpl.title')}
        </DialogTitle>
        <DialogDescription className="sr-only">{t('tpl.placeholders')}</DialogDescription>

        <section aria-labelledby="tpl-yours" className="grid gap-1.5">
          <h3 id="tpl-yours" className="text-sm font-semibold">
            {t('tpl.yours')}
          </h3>
          {templates.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('tpl.none')}</p>
          ) : (
            <ul className="-mx-2 grid max-h-[min(22rem,45dvh)] gap-0.5 overflow-y-auto">
              {templates.map((tpl) => {
                const name = templateName(tpl) || t('tpl.untitled')
                if (renaming?.id === tpl.id)
                  return (
                    <li key={tpl.id} className="flex items-center gap-2 px-2 py-1">
                      <form
                        className="flex flex-1 items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault()
                          saveRename()
                        }}
                      >
                        <input
                          autoFocus
                          aria-label={t('tpl.renameLabel')}
                          value={renaming.title}
                          maxLength={300}
                          onChange={(e) => setRenaming({ id: tpl.id, title: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault()
                              e.stopPropagation()
                              setRenaming(null)
                            }
                          }}
                          className="h-9 min-w-0 flex-1 rounded-control border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                        <Button type="submit" size="sm">
                          {t('tpl.save')}
                        </Button>
                      </form>
                    </li>
                  )
                return (
                  <li key={tpl.id} className="flex items-center gap-2 rounded-control px-2 py-1 hover:bg-foreground/[0.04]">
                    <span aria-hidden className="size-3 shrink-0 rounded-full border border-foreground/20" style={{ background: tpl.color === 'default' ? undefined : colorVar(tpl.color) }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{name}</span>
                      {tpl.labels.length > 0 && <span className="block truncate text-xs text-muted-foreground">{tpl.labels.join(', ')}</span>}
                    </span>
                    {readOnly ? (
                      onCopyToMine && (
                        <Button variant="ghost" size="sm" onClick={() => onCopyToMine(tpl)}>
                          <Copy /> {t('tpl.copyToMine')}
                        </Button>
                      )
                    ) : (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => onUse(tpl)} aria-label={`${t('tpl.use')}: ${name}`}>
                          {t('tpl.use')}
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={`${t('act.moreShort')}: ${name}`}>
                              <Ellipsis />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => onEdit(tpl)}>
                              <Pencil /> {t('tpl.edit')}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setRenaming({ id: tpl.id, title: tpl.title })}>
                              <TextCursorInput /> {t('tpl.rename')}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => onDelete(tpl)}>
                              <Trash2 /> {t('tpl.delete')}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {!readOnly && (
          <section aria-labelledby="tpl-starters" className="grid gap-1.5 border-t pt-3">
            <div>
              <h3 id="tpl-starters" className="text-sm font-semibold">
                {t('tpl.starters')}
              </h3>
              <p className="text-xs text-muted-foreground">{t('tpl.startersHint')}</p>
            </div>
            <ul className="-mx-2 grid gap-0.5 desk:grid-cols-2">
              {starters.map(({ id, name }) => {
                const added = names.has(name.toLocaleLowerCase())
                return (
                  <li key={id} className="flex items-center gap-2 rounded-control px-2 py-0.5">
                    <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
                    <Button variant="ghost" size="sm" disabled={added} onClick={() => onAddStarter(id)} aria-label={added ? `${name}: ${t('tpl.added')}` : `${t('tpl.add')}: ${name}`}>
                      {added ? <Check /> : <Plus />}
                      {!added && <span className="phone:sr-only">{t('tpl.add')}</span>}
                    </Button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </DialogContent>
    </Dialog>
  )
}
