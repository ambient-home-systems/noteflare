import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** A view with nothing in it: an icon, what's (not) here, one sentence on how things get here, and an action where one helps. */
export function EmptyState({ icon, title, body, children, className }: { icon: ReactNode; title?: string; body?: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('mx-auto mt-16 grid max-w-md justify-items-center gap-3 text-center animate-in fade-in-0 duration-300', className)}>
      <span aria-hidden className="text-muted-foreground [&_svg]:size-10 [&_svg]:stroke-[1.5]">
        {icon}
      </span>
      {title && <h2 className="text-lg font-semibold text-balance [overflow-wrap:anywhere]">{title}</h2>}
      {body && <p className="text-sm text-pretty text-muted-foreground">{body}</p>}
      {children && <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  )
}
