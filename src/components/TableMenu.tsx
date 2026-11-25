import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Table } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'

const MAX = 6
const START = { cols: 3, rows: 3 }

/**
 * The editor's Insert table button: pick a size on a grid (columns across, rows down, the header
 * row included), by pointer or with the arrow keys and Enter. The grid is one tab stop.
 */
export function TableMenu({ onInsert, className }: { onInsert: (cols: number, rows: number) => void; className?: string }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [size, setSize] = useState(START)
  const cells = useRef<(HTMLButtonElement | null)[]>([])
  const focus = (cols: number, rows: number) => {
    setSize({ cols, rows })
    cells.current[(rows - 1) * MAX + (cols - 1)]?.focus()
  }
  // Opening puts focus on the 3 × 3 cell (after the menu has focused itself), so arrows work at once.
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => cells.current[(START.rows - 1) * MAX + (START.cols - 1)]?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open])
  // The table goes in once the menu has closed and let go of focus (it keeps focus inside while
  // open), and the menu doesn't hand focus back to its button: the cursor is in the table by then.
  const pending = useRef<{ cols: number; rows: number } | null>(null)
  const choose = (cols: number, rows: number) => {
    pending.current = { cols, rows }
    setOpen(false)
  }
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
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) setSize(START)
      }}
    >
      <Tooltip label={t('ed.table')}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t('ed.table')} className={className}>
            <Table />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        side="top"
        align="start"
        collisionPadding={8}
        className="w-auto p-2"
        onCloseAutoFocus={(e) => {
          const chosen = pending.current
          if (!chosen) return
          pending.current = null
          e.preventDefault()
          onInsert(chosen.cols, chosen.rows)
        }}
      >
        <DropdownMenuLabel className="flex items-baseline justify-between gap-4 px-0.5 pt-0 pb-1.5">
          {t('ed.table')}
          <span aria-live="polite" className="text-xs font-normal tabular-nums text-muted-foreground">
            {label}
          </span>
        </DropdownMenuLabel>
        <div role="group" aria-label={t('ed.table')} className="grid grid-cols-6 gap-1" onKeyDown={onKey}>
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
                onClick={() => choose(cols, Math.max(2, rows))}
                className={cn(
                  'size-6 rounded-[4px] border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:size-8',
                  on ? (header ? 'border-primary bg-primary/60' : 'border-primary bg-primary/25') : 'border-input/60 bg-surface',
                )}
              />
            )
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
