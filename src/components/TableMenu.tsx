import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { DropdownMenuLabel } from '@/components/ui/dropdown-menu'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'

const MAX = 6
const START = { cols: 3, rows: 3 }

/**
 * Insert table: pick a size on a grid (columns across, rows down, the header row included), by
 * pointer or with the arrow keys and Enter. The grid is one tab stop, focused on 3 × 3 when it
 * appears. It sits in the editor's More menu (NoteActions), which inserts the table once it has closed.
 */
export function TableGrid({ onChoose }: { onChoose: (cols: number, rows: number) => void }) {
  const { t } = useI18n()
  const [size, setSize] = useState(START)
  const cells = useRef<(HTMLButtonElement | null)[]>([])
  const focus = (cols: number, rows: number) => {
    setSize({ cols, rows })
    cells.current[(rows - 1) * MAX + (cols - 1)]?.focus()
  }
  // Showing it puts focus on the 3 × 3 cell (after the menu has focused itself), so arrows work at once.
  useEffect(() => {
    const frame = requestAnimationFrame(() => cells.current[(START.rows - 1) * MAX + (START.cols - 1)]?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key]
    // The menu would move between its items on arrows; this grid moves its own highlight.
    e.stopPropagation()
    if (!step) return
    e.preventDefault()
    focus(Math.min(MAX, Math.max(1, size.cols + step[0])), Math.min(MAX, Math.max(2, size.rows + step[1])))
  }
  const label = t('ed.tableSize', { cols: size.cols, rows: size.rows })
  return (
    <div className="p-1">
      <DropdownMenuLabel className="flex items-baseline justify-between gap-4 px-0.5 pt-0 pb-1.5">
        {t('ed.table')}
        <span aria-live="polite" className="text-xs font-normal tabular-nums text-muted-foreground">
          {label}
        </span>
      </DropdownMenuLabel>
      <div role="group" aria-label={t('ed.table')} className="grid w-fit grid-cols-6 gap-1" onKeyDown={onKey}>
        {Array.from({ length: MAX * MAX }, (_, i) => {
          const cols = (i % MAX) + 1
          const rows = Math.floor(i / MAX) + 1
          const on = cols <= size.cols && rows <= size.rows
          const header = rows === 1
          return (
            <button
              key={i}
              ref={(el) => {
                cells.current[i] = el
              }}
              type="button"
              tabIndex={cols === size.cols && rows === size.rows ? 0 : -1}
              // Rows count the header, so the smallest table is a header and one row.
              aria-label={t('ed.tableCell', { cols, rows: Math.max(2, rows) })}
              onMouseEnter={() => setSize({ cols, rows: Math.max(2, rows) })}
              onFocus={() => setSize({ cols, rows: Math.max(2, rows) })}
              onClick={() => onChoose(cols, Math.max(2, rows))}
              className={cn(
                // Touch: 40px cells 4px apart, each taking taps over 44×44 (its ::after), so the targets tile without a gap (M-11). The ::after is placed from inside the 1px border.
                'relative size-6 rounded-[4px] border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:size-10 [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-[3px]',
                on ? (header ? 'border-primary bg-primary/60' : 'border-primary bg-primary/25') : 'border-input/60 bg-surface',
              )}
            />
          )
        })}
      </div>
    </div>
  )
}
