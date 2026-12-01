import { Bell, Bookmark, Search, StickyNote } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { currentTab, type Tab } from '@/lib/tabBar'
import { cn } from '@/lib/utils'
import type { Place } from './Sidebar'

/**
 * The bottom tab bar on a phone held upright (M-09): Notes, Bookmarks, Reminders and Search, in thumb
 * reach. The drawer keeps notebooks, folders, labels, Images, Archive and Trash. Padded for the home
 * indicator and the notch sides; gone while the keyboard is up. Toasts stack above it (`data-toast-clear`).
 * The caller leaves it out while selecting, when the selection bar takes its place.
 */
export function TabBar({ place, drawerOpen, onPlace, onSearch }: { place: Place; drawerOpen: boolean; onPlace: (p: Place) => void; onSearch: () => void }) {
  const { t } = useI18n()
  const current = currentTab(place, drawerOpen)
  const tab = (id: Tab, icon: ReactNode, label: string, onClick: () => void) => (
    <Button
      key={id}
      variant="ghost"
      size="tab"
      aria-current={current === id ? 'page' : undefined}
      onClick={onClick}
      className={cn('rounded-lg', current === id ? 'text-link hover:text-link [&_svg]:stroke-[2.25]' : 'text-muted-foreground')}
    >
      {icon}
      <span>{label}</span>
    </Button>
  )
  return (
    <nav
      aria-label={t('nav.tabs')}
      data-toast-clear
      data-tab-bar
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-surface/95 pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] backdrop-blur-md keyboard:hidden"
    >
      <div className="mx-auto flex max-w-lg gap-1 px-2">
        {tab('notes', <StickyNote />, t('nb.notes'), () => onPlace('notes'))}
        {tab('bookmarks', <Bookmark />, t('bm.view'), () => onPlace('bookmarks'))}
        {tab('reminders', <Bell />, t('rem.view'), () => onPlace('reminders'))}
        {tab('search', <Search />, t('tab.search'), onSearch)}
      </div>
    </nav>
  )
}
