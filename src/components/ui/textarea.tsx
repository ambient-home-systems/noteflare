import * as React from 'react'
import { cn } from '@/lib/utils'
import { useAutoGrow } from '@/hooks/useAutoGrow'

function Textarea({ className, ref, ...props }: React.ComponentProps<'textarea'>) {
  // Grows with its text: CSS field-sizing where the browser has it, a script where it doesn't (M-06).
  const own = React.useRef<HTMLTextAreaElement | null>(null)
  useAutoGrow(own)
  const setRef = React.useCallback(
    (el: HTMLTextAreaElement | null) => {
      own.current = el
      if (typeof ref === 'function') ref(el)
      else if (ref) ref.current = el
    },
    [ref],
  )
  return (
    <textarea
      ref={setRef}
      data-slot="textarea"
      className={cn(
        'flex field-sizing-content min-h-16 w-full rounded-control border border-input bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 md:text-sm',
        className,
      )}
      {...props}
    />
  )
}

export { Textarea }
