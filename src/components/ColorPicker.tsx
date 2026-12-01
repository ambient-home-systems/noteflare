import { Check, Palette } from 'lucide-react'
import { useCardTabIndex } from '@/lib/cardFocus'
import { NOTE_COLORS, type NoteColor } from '@/lib/crypto'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { colorVar } from './noteColors'

export function ColorPicker({ value, onChange, disabled }: { value: NoteColor; onChange: (c: NoteColor) => void; disabled?: boolean }) {
  const { t } = useI18n()
  const tabIndex = useCardTabIndex()
  return (
    <DropdownMenu>
      <Tooltip label={t('act.color')}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" tabIndex={tabIndex} aria-label={t('act.color')} disabled={disabled} onClick={(e) => e.stopPropagation()}>
            <Palette />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent className="flex w-[11.5rem] flex-wrap gap-1.5 p-2 [@media(pointer:coarse)]:w-[13.25rem] phone:grid phone:grid-cols-4 phone:justify-items-center" onClick={(e) => e.stopPropagation()}>
        <ColorSwatches value={value} onChange={onChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The color choices as round buttons, the chosen one checked: in the color menu and in the selection bar's More. */
export function ColorSwatches({ value, onChange }: { value: NoteColor | undefined; onChange: (c: NoteColor) => void }) {
  const { t } = useI18n()
  return NOTE_COLORS.map((c) => (
    <button
      key={c}
      type="button"
      title={t(`color.${c}`)}
      aria-label={t(`color.${c}`)}
      aria-pressed={value === c}
      onClick={() => onChange(c)}
      className="grid size-8 place-items-center rounded-full [@media(pointer:coarse)]:size-11 border-2 border-transparent outline-none transition-transform duration-150 hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-foreground/60"
      style={{ background: colorVar(c), boxShadow: 'inset 0 0 0 1px color-mix(in oklab, var(--foreground) 14%, transparent)' }}
    >
      {value === c && <Check className="size-4" />}
    </button>
  ))
}
