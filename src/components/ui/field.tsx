import { useId, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** What a field's control needs to be labelled and described: spread it onto the input. */
export interface FieldControl {
  id: string
  'aria-describedby'?: string
  'aria-invalid'?: true
}

/**
 * A visible label over its control, with an optional hint and an error under it. The control gets
 * the label's id and is described by the hint and the error, so screen readers read them with it.
 *
 *   <Field label="Email" error={err}>{(c) => <Input {...c} />}</Field>
 */
export function Field({
  label,
  hint,
  error,
  after,
  className,
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  /** Why the value can't be used; shown as an alert and marks the control invalid. */
  error?: ReactNode
  /** Anything else under the field (a link, a counter). */
  after?: ReactNode
  className?: string
  children: (control: FieldControl) => ReactNode
}) {
  const id = useId()
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  return (
    <div className={cn('grid gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children({ id, 'aria-describedby': describedBy, ...(error ? { 'aria-invalid': true as const } : {}) })}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <div id={`${id}-error`} role="alert" className="grid justify-items-start gap-1 text-sm text-destructive">
          {error}
        </div>
      )}
      {after}
    </div>
  )
}
