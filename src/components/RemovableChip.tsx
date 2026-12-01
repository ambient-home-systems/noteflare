import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { TOUCH_ONLY_QUERY } from '@/lib/phone'
import { cn } from '@/lib/utils'

/**
 * A label or folder chip that can be taken off (a note's or a bookmark's).
 *
 * With a mouse or trackpad the whole chip is the button, struck through on hover, as before. On a
 * touch-only screen hover never happens and a stray tap took the label off at once (M-04): there the
 * chip itself does nothing and a visible × removes it. The × is drawn 24px but takes taps over 44×44
 * (`touch-hit`); give the list `touch-only:gap-y-3` so two wrapped rows' targets don't overlap.
 */
export function RemovableChip({
  removeLabel,
  onRemove,
  disabled,
  title,
  className,
  children,
}: {
  /** What removing does, for the × and as the chip's tooltip: "Remove label Home". */
  removeLabel: string
  onRemove: () => void
  /** Read-only: shown, not removable. */
  disabled?: boolean
  /** The tooltip when read-only (the name). */
  title?: string
  /** The chip's own look (padding, weight); shared by both forms. */
  className?: string
  children: ReactNode
}) {
  const touchOnly = useMediaQuery(TOUCH_ONLY_QUERY)
  if (touchOnly && !disabled)
    return (
      <span className={cn('flex h-8 max-w-full items-center gap-1 rounded-full bg-foreground/[0.07] pr-1 pl-3 text-sm', className)}>
        {children}
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className="touch-hit relative grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:bg-foreground/10"
        >
          <X aria-hidden className="size-4" />
        </button>
      </span>
    )
  return (
    <button
      type="button"
      disabled={disabled}
      className={cn('flex max-w-full items-center gap-1 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-xs enabled:hover:line-through', className)}
      title={disabled ? title : removeLabel}
      onClick={onRemove}
    >
      {children}
    </button>
  )
}
