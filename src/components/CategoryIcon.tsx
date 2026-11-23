import {
  BookOpen,
  Briefcase,
  Camera,
  ChefHat,
  Code,
  Dumbbell,
  Folder,
  GraduationCap,
  Heart,
  House,
  Lightbulb,
  Music,
  Plane,
  ShoppingCart,
  Star,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import type { NoteColor } from '@/lib/crypto'
import type { CategoryIconName } from '@/lib/categories'
import { cn } from '@/lib/utils'
import { colorVar } from './noteColors'

export const CATEGORY_ICON_COMPONENTS: Record<CategoryIconName, LucideIcon> = {
  folder: Folder,
  briefcase: Briefcase,
  house: House,
  book: BookOpen,
  heart: Heart,
  star: Star,
  plane: Plane,
  chef: ChefHat,
  code: Code,
  music: Music,
  school: GraduationCap,
  wallet: Wallet,
  fitness: Dumbbell,
  idea: Lightbulb,
  shopping: ShoppingCart,
  camera: Camera,
}

/** A category's icon on a tile of its color. Unknown or missing icons show a folder. */
export function CategoryIcon({ icon, color = 'default', className }: { icon?: string; color?: NoteColor; className?: string }) {
  const Icon = CATEGORY_ICON_COMPONENTS[icon as CategoryIconName] ?? Folder
  return (
    <span
      aria-hidden
      className={cn('grid size-6 shrink-0 place-items-center rounded-md [&_svg]:size-3.5', className)}
      style={{
        background: color === 'default' ? 'color-mix(in oklab, var(--foreground) 7%, transparent)' : colorVar(color),
        boxShadow: 'inset 0 0 0 1px color-mix(in oklab, var(--foreground) 8%, transparent)',
      }}
    >
      <Icon />
    </span>
  )
}
