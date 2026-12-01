import type { Place } from '@/components/Sidebar'

/** The tab bar's tabs (M-09): the top-level places, and Search. The drawer keeps the rest. */
export type Tab = 'notes' | 'bookmarks' | 'reminders' | 'search'
export const TABS: Tab[] = ['notes', 'bookmarks', 'reminders', 'search']

/**
 * The tab marked as where you are (aria-current="page"), if any. Search is an action, never current; a
 * place that lives only in the drawer (Images, Archive, Trash) marks no tab. While the drawer is open its
 * own row is the current one, so the page has one current place at a time (IA-01).
 */
export function currentTab(place: Place, drawerOpen: boolean): Exclude<Tab, 'search'> | null {
  if (drawerOpen) return null
  return place === 'notes' || place === 'bookmarks' || place === 'reminders' ? place : null
}
