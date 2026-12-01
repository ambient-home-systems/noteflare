import * as React from 'react'
import { Slot } from 'radix-ui'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-medium transition-[color,background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96] disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-ring",
  {
    variants: {
      variant: {
        // Disabled, it turns neutral so it reads as not available yet (a faded orange looked broken).
        // While it works (aria-busy) it keeps its color.
        default:
          'bg-primary text-primary-foreground hover:bg-primary/90 disabled:not-aria-busy:bg-muted disabled:not-aria-busy:text-muted-foreground aria-busy:opacity-80',
        destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50',
        outline: 'border bg-background hover:bg-accent hover:text-accent-foreground disabled:opacity-50',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80 disabled:opacity-50',
        ghost: 'hover:bg-accent hover:text-accent-foreground disabled:opacity-50',
        link: 'text-link underline-offset-4 hover:underline disabled:opacity-50',
      },
      size: {
        default: 'h-9 px-4 py-2 [@media(pointer:coarse)]:h-11',
        // An icon-only small button (its label hidden on phones, as Sort and Filter) is still 44 wide (M-11).
        sm: 'h-8 rounded-control gap-1.5 px-3 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11',
        lg: 'h-11 rounded-control px-6 text-base',
        // Touch screens get 44px targets.
        icon: 'size-9 [@media(pointer:coarse)]:size-11',
        'icon-sm': 'size-8 [@media(pointer:coarse)]:size-11',
        // A phone bar's button: its icon with a short name under it, sharing the bar's width (M-08).
        tab: "h-auto min-h-14 min-w-11 flex-1 basis-0 flex-col gap-1 px-0.5 py-1.5 text-[10px] leading-tight whitespace-normal text-center hyphens-auto [&_svg:not([class*='size-'])]:size-5",
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'button'
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />
}

export { Button, buttonVariants }
