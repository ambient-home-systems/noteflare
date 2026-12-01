import * as React from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { DropdownMenu as DM } from 'radix-ui'
import { isPhone } from '@/lib/phone'
import { cn } from '@/lib/utils'

const DropdownMenu = DM.Root

/**
 * A menu opens as its button is pressed, and Radix picks the item under the pointer when it's released, so
 * a press can be dragged onto an item. A phone's sheet opens under the button, so a mouse released where
 * it was pressed would pick whatever row landed there. On phones, a release only picks an item that was
 * also pressed inside the menu. (A finger's release goes to the button it pressed, so touch never did this.)
 */
function useSheetReleaseGuard() {
  const pressedInside = React.useRef(false)
  return {
    onPointerDownCapture: () => {
      pressedInside.current = true
    },
    onPointerUpCapture: (e: React.PointerEvent) => {
      if (!pressedInside.current && isPhone()) e.stopPropagation()
      pressedInside.current = false
    },
  }
}
const DropdownMenuTrigger = DM.Trigger

/**
 * A menu. From 640px up (and on tablets) it's a popover beside its button; on phones it's a sheet from the
 * bottom of the visible screen, full width, above the keyboard and padded for the home indicator (M-10). The
 * sheet is CSS only (`[data-slot=menu]` in src/index.css), so Radix keeps the roles, focus and Escape, and
 * callers change nothing. Submenus don't fit beside a sheet: show their choices in the menu's place, with Back.
 */
function DropdownMenuContent({ className, sideOffset = 4, collisionPadding = 8, ...props }: React.ComponentProps<typeof DM.Content>) {
  const guard = useSheetReleaseGuard()
  return (
    <DM.Portal>
      <DM.Content
        data-slot="menu"
        {...guard}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'z-50 min-w-[10rem] max-h-(--radix-dropdown-menu-content-available-height) overflow-x-hidden overflow-y-auto overscroll-contain rounded-menu border bg-popover p-1 text-popover-foreground shadow-raised',
          'origin-(--radix-dropdown-menu-content-transform-origin) duration-150 ease-[var(--ease-out)]',
          'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1',
          'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          className,
        )}
        {...props}
      />
    </DM.Portal>
  )
}

function DropdownMenuItem({
  className,
  variant,
  ...props
}: React.ComponentProps<typeof DM.Item> & { variant?: 'destructive' }) {
  return (
    <DM.Item
      data-variant={variant}
      className={cn(
        "relative flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-sm [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:py-2.5 phone:min-h-11 phone:py-2.5 outline-none select-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[variant=destructive]:text-destructive [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    />
  )
}

const DropdownMenuRadioGroup = DM.RadioGroup

const checkableItem =
  "relative flex cursor-pointer items-center gap-2 rounded-control py-1.5 pr-2 pl-8 text-sm [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:py-2.5 phone:min-h-11 phone:py-2.5 outline-none select-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

/** One of several choices: a check marks the one chosen. */
function DropdownMenuRadioItem({ className, children, ...props }: React.ComponentProps<typeof DM.RadioItem>) {
  return (
    <DM.RadioItem className={cn(checkableItem, className)} {...props}>
      <span className="absolute left-2 flex size-4 items-center justify-center">
        <DM.ItemIndicator>
          <Check className="size-4" />
        </DM.ItemIndicator>
      </span>
      {children}
    </DM.RadioItem>
  )
}

/** A choice that's on or off; the menu stays open so several can be set. */
function DropdownMenuCheckboxItem({ className, children, onSelect, ...props }: React.ComponentProps<typeof DM.CheckboxItem>) {
  return (
    <DM.CheckboxItem
      className={cn(checkableItem, className)}
      onSelect={(e) => {
        e.preventDefault()
        onSelect?.(e)
      }}
      {...props}
    >
      <span className="absolute left-2 flex size-4 items-center justify-center">
        <DM.ItemIndicator>
          <Check className="size-4" />
        </DM.ItemIndicator>
      </span>
      {children}
    </DM.CheckboxItem>
  )
}

function DropdownMenuLabel({ className, ...props }: React.ComponentProps<typeof DM.Label>) {
  return <DM.Label className={cn('px-2 py-1.5 text-xs text-muted-foreground', className)} {...props} />
}

function DropdownMenuSeparator({ className, ...props }: React.ComponentProps<typeof DM.Separator>) {
  return <DM.Separator className={cn('-mx-1 my-1 h-px bg-border', className)} {...props} />
}

const DropdownMenuSub = DM.Sub

function DropdownMenuSubTrigger({ className, children, ...props }: React.ComponentProps<typeof DM.SubTrigger>) {
  return (
    <DM.SubTrigger
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-sm [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:py-2.5 phone:min-h-11 phone:py-2.5 outline-none select-none focus:bg-accent focus:text-accent-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground" />
    </DM.SubTrigger>
  )
}

function DropdownMenuSubContent({ className, collisionPadding = 8, ...props }: React.ComponentProps<typeof DM.SubContent>) {
  return (
    <DM.Portal>
      <DM.SubContent
        data-slot="menu"
        collisionPadding={collisionPadding}
        className={cn(
          'z-50 max-h-(--radix-dropdown-menu-content-available-height) max-w-[calc(100vw-1rem)] min-w-[10rem] overflow-x-hidden overflow-y-auto overscroll-contain rounded-menu border bg-popover p-1 text-popover-foreground shadow-raised',
          'origin-(--radix-dropdown-menu-content-transform-origin) duration-150 ease-[var(--ease-out)]',
          'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          className,
        )}
        {...props}
      />
    </DM.Portal>
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
