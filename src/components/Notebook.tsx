import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Archive, ArchiveRestore, Bell, BookCopy, Circle, CircleCheck, Combine, Download, FileInput, FileUp, FolderTree, FunnelX, FolderUp, ImagePlus, Keyboard, LayoutGrid, LayoutTemplate, Lock, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, Pencil, Pin, PinOff, Plus, RefreshCw, Rows3, Search, SearchX, Settings, SquareCheckBig, StickyNote, Sun, Tag, Trash2, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { confirm } from '@/lib/confirm'
import { useVault } from '@/lib/vault'
import { copyNote, emptyNote, isEmptyNote, useNotes, type Note, type NotePatch } from '@/lib/notes'
import { lowEndDevice, prefersReducedMotion, transition, VT_CLASS, vtName } from '@/lib/motion'
import { PendingDeletes, UNDO_DELETE_MS } from '@/lib/pendingDelete'
import { lazyDialog } from '@/lib/lazyDialog'
import { dateLocale, useI18n } from '@/i18n'
import { useTheme } from '@/hooks/useTheme'
import { usePullToSync } from '@/hooks/usePullToSync'
import { PullIndicator } from './PullIndicator'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { PHONE_QUERY, TABBAR_QUERY } from '@/lib/phone'
import { TabBar } from './TabBar'
import { isStandalone, setInstallHelpOpen, useInstallHelpOpen, useInstallPrompt } from '@/lib/pwa'
import { ResizableSidebar } from './ResizableSidebar'
import { cardName, ListHeader, NOTE_DRAG_TYPE, NoteCard, type ReorderHandlers } from './NoteCard'
import { Masonry } from './Masonry'
import { cardProps, MAX_REVEAL, stableHandlers, type BoardState, type CardHandlers } from '@/lib/cardProps'
import { insertChanges, neighbourId, reorderChanges } from '@/lib/reorder'
import { dropPlace, withPreview, type DropPlace } from '@/lib/dragPreview'
import { pick } from '@/lib/selection'
import { NoteEditor } from './NoteEditor'
import { EditorBoundary } from './EditorBoundary'
import { LabelMenu } from './LabelMenu'
import { bulkLabelChanges, commonLabels, labelChoices, renameLabelChanges, resolveLabel, restoreLabelChanges, undoLabelChanges } from '@/lib/bulkLabels'
import { RenameLabelDialog } from './RenameLabelDialog'
import { ChangePassphraseDialog } from './ChangePassphraseDialog'
import { NewRecoveryCodeDialog } from './RecoveryCode'
import { AuthenticatorDialog } from './AuthenticatorDialog'
import { BrowsersDialog } from './BrowsersDialog'
import { SettingsDialog, type SettingsSection } from './SettingsDialog'
import { GettingStarted, PasskeyPrompt } from './GettingStarted'
import { closePasskeyPrompt, useOnboarding, usePasskeyPrompt, type OnboardingStep } from '@/lib/onboarding'
import { PasskeysDialog } from './PasskeysDialog'
const StorageDialog = lazyDialog(() => import('./StorageDialog').then((m) => m.StorageDialog))
import { FileShareContext, FileShareDialog, type ShareableFile } from './FileShareDialog'
const SharedLinksDialog = lazyDialog(() => import('./SharedLinksDialog').then((m) => m.SharedLinksDialog))
import { YourKeyDialog } from './YourKeyDialog'
import { IdentityContext, useIdentitySetup } from '@/lib/identity'
import { NoteMoveContext, personName, SpaceBoardContext, spaceName, useJoinedNotices, useReadyInvites, useSpaces, useSpaceStore, type SpaceBoard } from '@/lib/spaces'
import { MoveNotesPicker } from './MoveNotesPicker'
import { exitSpace, SpaceDialog, SpaceIcon, SpaceMembersDialog, SpaceMenu, type SpaceDialogMode } from './SpaceDialogs'
import { NotebookSwitcher } from './SpaceNav'
import { BinsNav, LabelsNav, NavDrawer, PlacesNav, type Place } from './Sidebar'
import { ProtectedBanner, ProtectedUnlockDialog } from './ProtectedDialogs'
import { lockedProtectedPending, moveOnServer, PROTECTED, ProtectedBoardContext, protectedBackupRows, protectedCipher, useProtected } from '@/lib/protected'
import { revisionSource, RevisionsContext, type RevisionSource } from '@/lib/revisions'
import { dekCipher } from '@/lib/sync/engine'
import { api, ApiError } from '@/lib/api'
import { intoOwnNotes, type RestoredSpace } from '@/lib/spaceBackup'
import type { SpaceView } from '@/lib/sync/spaces'
const IntegrationsDialog = lazyDialog(() => import('./IntegrationsDialog').then((m) => m.IntegrationsDialog))
const BackupDialog = lazyDialog(() => import('./BackupDialog').then((m) => m.BackupDialog))
import { AttachmentsContext, attachmentIds, attachmentRefs, clearAttachments, copyAttachments, deleteAttachments, itemBlobIds, upgradeAttachment, upgradeLinks, uploadAttachment } from '@/lib/attachments'
import { SaveIndicator, useSyncLabel } from './SaveIndicator'
import type { AboutTab } from './AboutDialog'
const AboutDialog = lazyDialog(() => import('./AboutDialog').then((m) => m.AboutDialog))
const TemplatesDialog = lazyDialog(() => import('./TemplatesDialog').then((m) => m.TemplatesDialog))
const MergeNotesDialog = lazyDialog(() => import('./MergeNotesDialog').then((m) => m.MergeNotesDialog))
import { ShortcutsDialog } from './ShortcutsDialog'
import { InstallHelpDialog } from './InstallHelpDialog'
import { RejectedChanges } from './RejectedChanges'
import { takeNewReleases, useUpdates } from '@/lib/updates'
import { onLaunch, type LaunchAction } from '@/lib/launch'
import { ImportDropzone, type ImportHandle } from './ImportDropzone'
import { ImageLibrary } from './ImageLibrary'
import { scanLibrary } from '@/lib/library'
import { buildCategories, categoryPath, countByCategory, deleteCategoryChanges, moveCategory, newCategory, reorderCategories, scopeFilter, validScope, type Scope } from '@/lib/categories'
import { CategorySidebar } from './CategoryNav'
import { CategoryDialog, type CategoryDialogMode, type CategoryValues } from './CategoryDialog'
import { CategoryMenu } from './CategoryMenu'
import { ColorPicker } from './ColorPicker'
import { SelectionMore } from './SelectionMore'
import { Bookmarks } from './Bookmarks'
import { hostOf, type BookmarkFilter } from '@/lib/bookmarks'
import { BookmarkDialog, type BookmarkDialogMode } from './BookmarkDialog'
const CaptureDialog = lazyDialog(() => import('./CaptureDialog').then((m) => m.CaptureDialog))
const QuickSwitcher = lazyDialog(() => import('./QuickSwitcher').then((m) => m.QuickSwitcher))
import { EmptyState } from './EmptyState'
import { isBookmark, isCategory, isFiled, isNote, isTemplate } from '@/lib/kinds'
import { canMerge, undoMerge, type MergeResult } from '@/lib/mergeNotes'
import { markdownZip } from '@/lib/exportNote'
import { downloadFile, exportStamp } from '@/lib/exportNotes'
import { canShareNotes, shareNotes } from '@/lib/shareNotes'
import { liveTemplates, noteFromTemplate, starterTemplate, templateFromNote, type StarterId } from '@/lib/templates'
import { copyBookmarkFiles, hasBookmarkFiles } from '@/lib/bookmarkSave'
import { keepUsedAttachments } from '@/lib/keepAttachments'
import { reminderPatch, useReminderAlerts, withReminders } from '@/lib/reminders'
import { clearPushState, disablePush, usePushReminders, useServiceWorkerMessage } from '@/lib/push'
import { newReminderToken } from '@/lib/crypto'
import { NotifyPrompt } from './NotifyPrompt'
import { OverdueReminders } from './OverdueReminders'
import { matcher } from '@/lib/search'
import { readRecent, rememberRecent, switcherCommands, withRecent, type CommandId, type RecentRef, type SwitcherBook, type SwitcherHit } from '@/lib/switcher'
import { isMac } from '@/lib/platform'
import { NoteLinksContext, noteHref, relinkMoved, type NoteLinking, type NoteRef } from '@/lib/noteLinks'
import { historyMode, pageTitle, parseRoute, PROTECTED_SEGMENT, routePath, stripBase, type Route } from '@/lib/router'
import { noteComparator, readSorts, writeSort, type NoteSort, type SortChoices, type SortPlace } from '@/lib/sortNotes'
import { filterTest, hasFilters, NO_FILTERS, type NoteFilters } from '@/lib/noteFilters'
import { FilterChips, FilterMenu, SORT_LABEL, SortMenu, useFilterNames } from './SortFilterMenus'

type View = { kind: 'notes' } | { kind: 'archive' } | { kind: 'trash' } | { kind: 'label'; label: string } | { kind: 'images' } | { kind: 'reminders' } | { kind: 'bookmarks' }

/** Where an address puts the board (src/lib/router.ts). */
const viewOf = (r: Route | null): View =>
  !r ? { kind: 'notes' } : r.label && r.place === 'notes' ? { kind: 'label', label: r.label } : { kind: r.place === 'media' ? 'images' : r.place }
const scopeOf = (r: Route | null): Scope =>
  r?.category === 'none' ? { kind: 'none' } : r?.category ? { kind: 'category', id: r.category } : { kind: 'all' }
/** What a history entry of ours remembers: the address below it (Back closes what it opened), and an open drawer. */
type NavState = { under?: string; drawer?: boolean } | null
const BASE = import.meta.env.BASE_URL
const here = () => location.pathname + location.search

const byPosition = (a: Note, b: Note) => b.position - a.position
/** Where a view's sort is kept: a label is in Notes; Trash, Reminders and Media have no Sort menu. */
const sortPlaceOf = (kind: View['kind']): SortPlace | null =>
  kind === 'notes' || kind === 'label' ? 'notes' : kind === 'archive' || kind === 'bookmarks' ? kind : null
/** Views whose cards the Filter menu narrows. Bookmarks have filters of their own. */
const filterable = (kind: View['kind']) => kind !== 'bookmarks' && kind !== 'images'
/** A note's name in the quick switcher: its title, else its first line, else a bookmark's site. */
const switcherName = (n: Note) => cardName(n, '')
/** Search results from other places: how many show before "Bookmarks (n) →" takes you there. */
const GROUP_MAX = 8
/** Up to this many pinned notes share one masonry with the others, instead of a row of their own. */
const MERGE_PINNED = 2
const GROUP_LABEL = { notes: 'search.groupNotes', bookmarks: 'search.groupBookmarks', archive: 'search.groupArchive' } as const
const sameView = (a: View, b: View) => a.kind === b.kind && (a.kind !== 'label' || a.label === (b as typeof a).label)
const LAYOUT_KEY = 'noteflare:layout'
type Layout = 'grid' | 'list'
/** The list view's column: the width of a phone's screen or a tablet's, up to 64rem on a desktop screen (LIST-02). */
const LIST_WIDTH = 'max-w-2xl lg:max-w-5xl'
const SIDEBAR_KEY = 'noteflare:sidebar'

function readSidebar(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) !== 'hidden'
  } catch {
    return true
  }
}

function readLayout(): Layout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

export function Notebook({ dek }: { dek: CryptoKey }) {
  const { t, lang } = useI18n()
  // The address the notebook was opened at (also after unlocking): the board starts there.
  const [initialRoute] = useState(() => parseRoute(stripBase(location.pathname, BASE), location.search))
  const { email, lock, signOut, sessionExpired, attachments, maxUploadBytes, passkeySupport, passkeys, autoLock, setAutoLock, admin, peopleManaged } = useVault()
  // Decrypted images live only while the notebook is unlocked.
  useEffect(() => clearAttachments, [dek])
  const { canInstall, install, needsIosHelp } = useInstallPrompt()
  const iosHelpOpen = useInstallHelpOpen()
  const setIosHelpOpen = setInstallHelpOpen
  // Your own notes, always running; live updates about shared notebooks and Protected are passed on.
  const spaceLive = useRef<(space: string | null) => void>(() => {})
  const protectedLive = useRef(() => {})
  const own = useNotes(dek, { onSpace: (space) => spaceLive.current(space), onProtected: () => protectedLive.current() })
  const ownItems = useRef(own.items)
  ownItems.current = own.items
  // Protected: closed until you prove it's you again, and closed again when you leave it.
  const prot = useProtected(dek, () => ownItems.current)
  protectedLive.current = prot.onLive
  const protectedAvailable = import.meta.env.VITE_DEMO !== '1'
  const [unlockOpen, setUnlockOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const { theme, setTheme } = useTheme()
  const [view, setView] = useState<View>(() => viewOf(initialRoute))
  const [query, setQuery] = useState(initialRoute?.query ?? '')
  const [editing, setEditing] = useState<Note | null>(null)
  // The search a note was opened from, handed to its find bar. In memory only, like the search itself.
  const findSeed = useRef<{ id: string; query: string } | null>(null)
  // Every other way a note opens (a link, a reminder, Back, a new note) leaves the seed behind.
  useEffect(() => {
    if (findSeed.current && findSeed.current.id !== editing?.id) findSeed.current = null
  }, [editing?.id])
  // Select mode: the ids picked so far; null when the board is in its normal mode.
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null)
  /** The bookmarks the list shows (after its own filters), for selecting them. */
  const [bookmarksShown, setBookmarksShown] = useState<Note[]>([])
  // The note that just closed keeps the top layer while it settles back into the grid.
  const [focusId, setFocusId] = useState<string | null>(null)
  const [pwOpen, setPwOpen] = useState(false)
  const [rcOpen, setRcOpen] = useState(false)
  const [totpOpen, setTotpOpen] = useState(false)
  const [browsersOpen, setBrowsersOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(!!initialRoute?.settings)
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(initialRoute?.settings ? initialRoute.settings : 'general')
  const [pkOpen, setPkOpen] = useState(false)
  const [intOpen, setIntOpen] = useState(false)
  const [backupOpen, setBackupOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [aboutTab, setAboutTab] = useState<AboutTab>('updates')
  const [keysOpen, setKeysOpen] = useState(false)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [storageOpen, setStorageOpen] = useState(false)
  const [shareFile, setShareFile] = useState<ShareableFile | null>(null)
  const [linksOpen, setLinksOpen] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)
  const identity = useIdentitySetup(dek)
  // The notebook the board shows: your own notes (null), Protected, or a shared notebook.
  const shared = useSpaces(identity, email)
  spaceLive.current = shared.onLive
  // SHR-01: "<owner> shared <name> with you" once per notebook, and "<email> is ready — Add now" for invites.
  useJoinedNotices(shared.spaces, email, shared.loaded, (id) => pickNotebook(id))
  useReadyInvites(shared.manager, shared.spaces)
  /** The shared notebook whose "Move notes into …" picker is open. */
  const [moveInto, setMoveInto] = useState<string | null>(null)
  const [spaceId, setSpaceId] = useState<string | null>(() =>
    initialRoute?.notebook && initialRoute.notebook !== PROTECTED_SEGMENT ? initialRoute.notebook : null,
  )
  const activeSpace = (spaceId && spaceId !== PROTECTED && shared.spaces.find((v) => v.id === spaceId && v.meta)) || null
  const inProtected = spaceId === PROTECTED && prot.isOpen
  const isOwn = !activeSpace && !inProtected
  // Your own notes are edited live between your devices under your data key (it has one version).
  const ownLiveKeys = useMemo(() => ({ version: 1, key: dek, byVersion: (v: number) => (v === 1 ? dek : undefined) }), [dek])
  const notebookId = activeSpace?.id ?? (inProtected ? PROTECTED : null)
  const readOnly = activeSpace?.info.role === 'viewer'
  const spaceStore = useSpaceStore(shared.manager, activeSpace?.id ?? null, readOnly)
  const store = activeSpace ? spaceStore : inProtected ? prot.store : own
  // Version history for the notebook on show (docs/PLAN.md section 9). `store` is a new object every
  // render, so the source reads it through a ref.
  const storeRef = useRef(store)
  storeRef.current = store
  const activeCipher = activeSpace ? (shared.manager?.cipher(activeSpace.id) ?? null) : null
  const revisions = useMemo<RevisionSource | null>(() => {
    const store = () => storeRef.current
    if (activeSpace) {
      if (!activeCipher) return null
      const space = activeSpace.id
      return revisionSource({ base: (id) => `/spaces/${space}/items/${id}`, cipher: activeCipher, store, http: api, canChange: !readOnly, shared: true })
    }
    if (inProtected) return revisionSource({ base: (id) => `/protected/${id}`, cipher: protectedCipher(dek), store, http: api, canChange: true, shared: false })
    return revisionSource({ base: (id) => `/notes/${id}`, cipher: dekCipher(dek), store, http: api, canChange: true, shared: false })
  }, [activeSpace?.id, activeCipher, inProtected, readOnly, dek]) // eslint-disable-line react-hooks/exhaustive-deps
  const activeName = activeSpace ? spaceName(activeSpace) : null
  const spaceBoard = useMemo<SpaceBoard | null>(
    () => (activeSpace && activeName && email ? { id: activeSpace.id, name: activeName, me: email, readOnly } : null),
    [activeSpace?.id, activeName, email, readOnly], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // Attachments live in your own storage, under your key: not in shared notebooks yet.
  // In a shared notebook, attachments are the notebook's: stored as its, under its key.
  const spaceTarget = activeSpace ? (shared.manager?.uploadTarget(activeSpace.id) ?? undefined) : undefined
  /** Imports land in the open notebook, unless it's one you can only read. */
  const importsHere = !readOnly && (inProtected || (!!activeSpace && !!spaceTarget))
  const attachmentsState = useMemo(
    () => ({ dek, enabled: attachments, maxBytes: maxUploadBytes, space: spaceTarget }),
    [dek, attachments, maxUploadBytes, spaceTarget?.id, spaceTarget?.key], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const [spaceDialog, setSpaceDialog] = useState<SpaceDialogMode>(null)
  const [membersOf, setMembersOf] = useState<string | null>(null)
  const [layout, setLayoutState] = useState<Layout>(readLayout)
  // Sort and filter (docs/PLAN.md section 14): the sort is kept on this device per place, the filters go in the address.
  const [sorts, setSorts] = useState<SortChoices>(readSorts)
  const [filters, setFiltersState] = useState<NoteFilters>(initialRoute?.filters ?? NO_FILTERS)
  // What part of the notebook shows: everything, one category (with its subcategories), or uncategorized.
  const [scope, setScopeState] = useState<Scope>(() => scopeOf(initialRoute))
  // Wide screens show the sidebar (places, notebooks, categories) unless hidden; phones open it as a drawer.
  const [sidebar, setSidebarState] = useState(readSidebar)
  const [catDialog, setCatDialog] = useState<CategoryDialogMode>(null)
  const [bmDialog, setBmDialog] = useState<BookmarkDialogMode>(null)
  const [bmFilter, setBmFilter] = useState<BookmarkFilter>(initialRoute?.filter ?? 'all')
  const [mediaTab, setMediaTab] = useState<'images' | 'files'>(initialRoute?.files ? 'files' : 'images')
  const [captureOpen, setCaptureOpen] = useState(false)
  const headerRef = useRef<HTMLElement>(null)
  const [headerHeight, setHeaderHeight] = useState(0)
  // The grid follows the search box after a short pause, so results glide into place instead of flickering per keystroke.
  const [appliedQuery, setAppliedQuery] = useState(initialRoute?.query ?? '')
  const updates = useUpdates()
  // Skipped with reduced motion and on low-end devices (few cores or little memory), where it cost the most.
  const [revealing, setRevealing] = useState(() => !prefersReducedMotion() && !lowEndDevice())
  const searchRef = useRef<HTMLInputElement>(null)
  const navRef = useRef<HTMLDivElement>(null)
  /** The two lists as displayed, for drag-and-drop reordering. */
  const sectionsRef = useRef<{ pinned: Note[]; others: Note[] }>({ pinned: [], others: [] })
  const byIdRef = useRef(store.byId)

  useEffect(() => {
    if (query === appliedQuery) return
    const timer = window.setTimeout(() => transition(() => setAppliedQuery(query)), query ? 160 : 0)
    return () => window.clearTimeout(timer)
  }, [query, appliedQuery])

  const setLayout = (l: Layout) => {
    transition(() => setLayoutState(l))
    try {
      localStorage.setItem(LAYOUT_KEY, l)
    } catch {
      /* per-device preference only */
    }
  }

  const openAbout = useCallback((tab: AboutTab) => {
    setAboutTab(tab)
    setAboutOpen(true)
  }, [])

  // After a new version is deployed, offer the release notes once.
  useEffect(() => {
    const fresh = takeNewReleases()
    if (!fresh.length) return
    toast(t('new.toast', { v: fresh[0].version }), {
      duration: 10000,
      action: { label: t('new.action'), onClick: () => openAbout('changelog') },
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Tell the owner about a new release once per version; the menu keeps a badge after that.
  const latest = updates.state.status === 'done' ? updates.state.info.latest : null
  useEffect(() => {
    if (!updates.updateAvailable || !latest) return
    const key = 'noteflare:notifiedUpdate'
    try {
      if (localStorage.getItem(key) === latest.version) return
      localStorage.setItem(key, latest.version)
    } catch {
      return
    }
    toast(t('up.toast', { v: latest.version }), { action: { label: t('up.toastAction'), onClick: () => openAbout('updates') } })
  }, [updates.updateAvailable, latest, openAbout, t])
  const importer = useRef<ImportHandle>(null)

  // The decrypt animation runs once, right after unlocking.
  useEffect(() => {
    if (store.loading || !revealing) return
    const timer = window.setTimeout(() => setRevealing(false), MAX_REVEAL * 70 + 1300)
    return () => window.clearTimeout(timer)
  }, [store.loading, revealing])

  // Every label, for the label menus; the filter row shows the ones used in the current category.
  const labels = useMemo(
    () => [...new Set(store.notes.filter((n) => !n.trashedAt).flatMap((n) => n.labels))].sort((a, b) => a.localeCompare(b)),
    [store.notes],
  )
  // A label is one thing on notes and bookmarks: a label picker offers the ones in use on either.
  // The filter row above the board, and renaming or deleting a label from it, stay with notes.
  const allLabels = useMemo(() => labelChoices(store.items), [store.items])

  const cats = store.categories
  const activeScope = useMemo(() => validScope(scope, cats), [scope, cats])
  const inScope = useMemo(() => scopeFilter(activeScope, cats), [activeScope, cats])
  const scoped = useMemo(() => store.notes.filter(inScope), [store.notes, inScope])
  const scopedBookmarks = useMemo(() => store.bookmarks.filter((b) => !b.trashedAt && inScope(b)), [store.bookmarks, inScope])
  // Notes and bookmarks share one trash.
  // Deleted forever but still undoable: gone from the trash until the Undo toast ends.
  const pendingDeletes = useMemo(() => new PendingDeletes(), [])
  const deleting = useSyncExternalStore(pendingDeletes.subscribe, () => pendingDeletes.hidden)
  useEffect(() => () => pendingDeletes.flush(), [pendingDeletes])
  // Templates share it too, marked as such on their card.
  const trashed = useMemo(() => store.items.filter((n) => (isFiled(n) || isTemplate(n)) && n.trashedAt && !deleting.has(n.id)), [store.items, deleting])
  const scopedLabels = useMemo(
    () => (activeScope.kind === 'all' ? labels : [...new Set(scoped.filter((n) => !n.trashedAt).flatMap((n) => n.labels))].sort((a, b) => a.localeCompare(b))),
    [activeScope, labels, scoped],
  )
  const bookmarkView = view.kind === 'bookmarks'

  const counts = useMemo(() => {
    const live = scoped.filter((n) => !n.trashedAt)
    return {
      notes: live.filter((n) => !n.archived).length,
      // The trash is one place for every category.
      trash: trashed.length,
      bookmarks: scopedBookmarks.filter((b) => !b.archived).length,
      // Archive counts what the view lists: archived bookmarks while you're in Bookmarks.
      archive: bookmarkView ? scopedBookmarks.filter((b) => b.archived).length : live.filter((n) => n.archived).length,
    }
  }, [scoped, trashed, scopedBookmarks, bookmarkView])

  const reminderCount = useMemo(() => withReminders(scoped).length, [scoped])

  const ownLibrary = useMemo(() => scanLibrary(own.notes), [own.notes])
  const fullLibrary = useMemo(() => (isOwn ? ownLibrary : scanLibrary(store.notes)), [isOwn ? null : store.notes, ownLibrary]) // eslint-disable-line react-hooks/exhaustive-deps
  // Images and files narrow to a folder too: the ones in a note in it.
  const library = useMemo(() => {
    if (activeScope.kind === 'all') return fullLibrary
    const narrow = (items: typeof fullLibrary.images) => items.map((i) => ({ ...i, notes: i.notes.filter(inScope) })).filter((i) => i.notes.length)
    return { images: narrow(fullLibrary.images), files: narrow(fullLibrary.files) }
  }, [fullLibrary, activeScope, inScope])

  /**
   * What each place lists, before any folder: the sidebar's folder counts count these, so a count
   * always means the place you're in (bookmarks on Bookmarks, archived notes in the Archive…).
   */
  const placeItems = useCallback(
    (kind: View['kind']): Note[] => {
      const live = store.notes.filter((n) => !n.trashedAt)
      switch (kind) {
        case 'bookmarks':
          return store.bookmarks.filter((b) => !b.trashedAt && (bmFilter === 'archived' ? b.archived : !b.archived))
        case 'archive':
          return live.filter((n) => n.archived)
        case 'reminders':
          return withReminders(live)
        case 'images': {
          const ids = new Set([...fullLibrary.images, ...fullLibrary.files].flatMap((i) => i.notes.map((n) => n.id)))
          return live.filter((n) => ids.has(n.id))
        }
        case 'trash':
          return []
        default:
          return live.filter((n) => !n.archived)
      }
    },
    [store.notes, store.bookmarks, bmFilter, fullLibrary],
  )
  const catCounts = useMemo(() => countByCategory(placeItems(view.kind), cats), [placeItems, view.kind, cats])
  // Names of files in the chunked format, for the Shared links screen; only those can be shared.
  const fileNames = useMemo(
    () => new Map([...ownLibrary.images, ...ownLibrary.files].filter((i) => i.src.startsWith('/api/files/')).map((i) => [i.id, i.name] as const)),
    [ownLibrary],
  )
  // Public file links: not from Protected (its notes are never public).
  // Public file links are for your own files: not Protected's, and not a shared notebook's.
  const canShareFiles = attachmentsState.enabled && !inProtected && !activeSpace && import.meta.env.VITE_DEMO !== '1'
  /**
   * Share a file by link. An older one-piece attachment has no key of its own to give a link, so it's
   * saved again in the chunked format first, and your notes are pointed at the copy. The original is
   * deleted (kept for a while, in case another device still shows it).
   */
  const shareFileByLink = useCallback(
    async (file: ShareableFile) => {
      if (!file.v1) return setShareFile(file)
      const toastId = toast.loading(t('fs.upgrading'))
      try {
        const fresh = await upgradeAttachment(dek, file.id, file.name)
        const old = file.id.toLowerCase()
        const users = own.notes.filter((n) => attachmentIds(n.body).includes(old))
        for (const n of users) own.update(n.id, { body: upgradeLinks(n.body, old, fresh) }, { immediate: true })
        toast.dismiss(toastId)
        setShareFile({ id: fresh, name: file.name })
        if (users.length) deleteAttachments([old])
      } catch {
        toast.error(t('fs.upgradeFailed'), { id: toastId })
      }
    },
    [dek, own], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const showLibrary = attachmentsState.enabled || library.images.length + library.files.length > 0

  // Search ignores accents and case, and looks in titles, text, labels and folder names (src/lib/search.ts).
  const matches = useMemo(() => matcher(appliedQuery, cats), [appliedQuery, cats])
  // Sort and filter (src/lib/sortNotes.ts, src/lib/noteFilters.ts). One comparator per place, for the
  // board, the list view and search results alike, so a note never jumps after a save.
  const sortFor = (place: SortPlace): NoteSort => sorts[place] ?? 'manual'
  const viewSortPlace = sortPlaceOf(view.kind)
  const sort: NoteSort = viewSortPlace ? sortFor(viewSortPlace) : 'manual'
  const compare = useMemo(() => noteComparator(sort, lang), [sort, lang])
  const compareIn = useMemo(
    () => ({
      notes: noteComparator(sorts.notes ?? 'manual', lang),
      bookmarks: noteComparator(sorts.bookmarks ?? 'manual', lang),
      archive: noteComparator(sorts.archive ?? 'manual', lang),
    }),
    [sorts, lang],
  )
  const setSort = (place: SortPlace, next: NoteSort) => {
    const choices = writeSort(sorts, place, next)
    transition(() => setSorts(choices))
  }
  const filtersOn = filterable(view.kind) && hasFilters(filters)
  const passes = useMemo(() => filterTest(filterable(view.kind) ? filters : NO_FILTERS), [filters, view.kind])
  const setFilters = (f: NoteFilters) => transition(() => setFiltersState(f))
  /** What the board lists before the filters: an empty board says whether the filters hid notes. */
  const beforeFilters = useMemo(() => {
    if (view.kind === 'reminders') return withReminders(scoped).filter(matches)
    return (view.kind === 'trash' ? trashed : scoped)
      .filter((n) => {
        switch (view.kind) {
          case 'notes': return !n.trashedAt && !n.archived
          case 'archive': return !n.trashedAt && n.archived
          case 'trash': return !!n.trashedAt
          case 'label': return !n.trashedAt && n.labels.includes(view.label)
          case 'images': return false
          case 'bookmarks': return false
        }
      })
      .filter(matches)
      .sort(view.kind === 'trash' ? byPosition : compare)
  }, [scoped, trashed, view, matches, compare])
  const visible = useMemo(() => (filtersOn ? beforeFilters.filter(passes) : beforeFilters), [beforeFilters, filtersOn, passes])
  /** Only the filters hide notes here: the board says which, with Clear filters. */
  const hiddenByFilters = filtersOn && !visible.length && beforeFilters.length > 0

  /**
   * A search also looks in the places next to this one, shown after its own results: notes (from
   * Bookmarks and the Archive), bookmarks, and the archive. Never the trash, and never another notebook:
   * Protected's notes only ever show inside Protected.
   */
  const searchGroups = useMemo(() => {
    if (!appliedQuery.trim() || view.kind === 'trash') return []
    const groups: { place: 'notes' | 'bookmarks' | 'archive'; items: Note[] }[] = []
    if (view.kind !== 'notes' && view.kind !== 'label')
      groups.push({ place: 'notes', items: scoped.filter((n) => !n.trashedAt && !n.archived && matches(n)).sort(compareIn.notes) })
    if (view.kind !== 'bookmarks')
      groups.push({ place: 'bookmarks', items: scopedBookmarks.filter((b) => !b.archived && matches(b)).sort(compareIn.bookmarks) })
    if (view.kind !== 'archive')
      groups.push({ place: 'archive', items: scoped.filter((n) => !n.trashedAt && n.archived && matches(n)).sort(compareIn.archive) })
    return groups.filter((g) => g.items.length)
  }, [appliedQuery, view.kind, scoped, scopedBookmarks, matches, compareIn])
  const archiveHits = searchGroups.find((g) => g.place === 'archive')?.items.length ?? 0
  // A folder or label narrows the search: say so, with a way to search the whole notebook (SRCH-01).
  const narrowedBy = !appliedQuery.trim()
    ? []
    : [
        ...(activeScope.kind === 'category' ? [cats.byId.get(activeScope.id)?.title ?? ''] : activeScope.kind === 'none' ? [t('cat.none')] : []),
        ...(view.kind === 'label' ? [`#${view.label}`] : []),
      ].filter(Boolean)
  const widerHits = useMemo(
    () => (narrowedBy.length ? store.notes.filter((n) => !n.trashedAt && !n.archived && matches(n)).length : 0),
    [narrowedBy.length, store.notes, matches],
  )
  /** Search all notebooks: your notes and every shared notebook you're in, never Protected (SRCH-01). */
  const [allBooks, setAllBooks] = useState(false)
  const otherHits = useMemo(() => {
    if (!appliedQuery.trim()) return []
    const out: { note: Note; book: string }[] = []
    const live = (n: Note) => isNote(n) && !n.trashedAt && !n.archived && matches(n)
    if (!isOwn) for (const n of own.notes) if (live(n)) out.push({ note: n, book: t('sp.myNotes') })
    for (const v of shared.spaces) {
      if (v.id === notebookId) continue
      for (const n of v.snapshot?.notes.values() ?? []) if (live(n)) out.push({ note: n, book: spaceName(v) })
    }
    return out
  }, [appliedQuery, isOwn, own.notes, shared.spaces, notebookId, matches, t])
  /** Jump to another place's results, keeping the search. */
  const showGroup = (place: 'notes' | 'bookmarks' | 'archive') => {
    if (place === 'bookmarks') setBmFilter('all')
    go({ kind: place })
  }

  const pinned = view.kind === 'trash' || view.kind === 'reminders' ? [] : visible.filter((n) => n.pinned)
  const others = view.kind === 'trash' || view.kind === 'reminders' ? visible : visible.filter((n) => !n.pinned)
  const ordered = [...pinned, ...others]
  sectionsRef.current = { pinned, others }
  byIdRef.current = store.byId
  const selecting = selected !== null && view.kind !== 'trash'
  // What can be picked: the cards on the board, or the bookmarks the list shows.
  const selectable = view.kind === 'bookmarks' ? bookmarksShown : ordered
  // Only items still shown count: a search, a filter or a sync may have removed some.
  const picked = selecting ? selectable.filter((n) => selected.has(n.id)) : []
  const canReorder = view.kind !== 'trash' && !selecting

  /** A new note where you are: in the folder, label or archive the board shows, and with a title when one is given (from a search). */
  /** What a new note starts with, from the "Take a note…" bar: a checklist, or the file picker. */
  const [startWith, setStartWith] = useState<'checklist' | 'attach' | undefined>()
  /** An empty note where you are: the folder, label or archive the board shows. */
  const noteHere = () => {
    const n = emptyNote()
    if (activeScope.kind === 'category') n.category = activeScope.id
    if (view.kind === 'label') n.labels = [view.label]
    if (view.kind === 'archive') n.archived = true
    return n
  }
  const newNote = (title?: string, start?: 'checklist' | 'attach') => {
    if (readOnly) return
    if (view.kind === 'bookmarks') return setBmDialog({ kind: 'new' })
    setStartWith(start)
    const n = noteHere()
    if (title) n.title = title
    transition(() => setEditing(n), 'none')
  }

  // Shortcuts: "/" to search, "c" (or Alt+N) for a new note, "j"/"k" to the next or previous card, "?" for the list of shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      // Escape in the selection bar's label menu closes the menu, not select mode.
      if (e.key === 'Escape' && selected && !editing && !el.closest('[role=menu], [role=dialog], [role=alertdialog]')) return setSelected(null)
      // Alt+N: a new note from anywhere on the board, the search box too, where "c" is typing. By the key's
      // place, since on a Mac Option+N is a dead key. There, in a text field, Option+N is how ñ is typed,
      // so it's left to the field. Not Ctrl/⌘+N: browsers keep that for a new window.
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyN') {
        if (editing || selecting || el.closest('[role=dialog], [role=alertdialog], [role=menu]')) return
        if (isMac && el.closest('input, textarea, [contenteditable]')) return
        e.preventDefault()
        return newNote()
      }
      if (editing || el.closest('input, textarea, [contenteditable], [role=dialog], [role=alertdialog], [role=menu]')) return
      // Ctrl/⌘+A picks every note shown (not the page's text); Delete (⌘+⌫ on a Mac) trashes the
      // picked notes, or the card that has the focus. Both can be undone from the toast.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        if (readOnly || view.kind === 'trash' || view.kind === 'images' || !selectable.length) return
        e.preventDefault()
        return setSelected(new Set(selectable.map((n) => n.id)))
      }
      if ((e.key === 'Delete' && !e.ctrlKey && !e.metaKey && !e.altKey) || (isMac && e.metaKey && e.key === 'Backspace')) {
        if (readOnly || view.kind === 'trash') return
        if (selecting) return void (picked.length && (e.preventDefault(), trashSelected()))
        const id = el.matches('[data-card-open]') ? el.closest<HTMLElement>('article[data-note]')?.dataset.note : undefined
        if (!id) return
        e.preventDefault()
        // The focus goes on to the next card (the previous one after the last), so Delete can be pressed again.
        const cards = Array.from(document.querySelectorAll<HTMLElement>('#board [data-card-open]'))
        const next = cards[cards.indexOf(el) + 1] ?? cards[cards.indexOf(el) - 1]
        change(id, { trashedAt: Date.now(), pinned: false }, true)
        requestAnimationFrame(() => next?.isConnected && next.focus())
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === '/') (e.preventDefault(), searchRef.current?.focus())
      if (e.key === 'c' && !selecting) (e.preventDefault(), newNote())
      // J and K go from card to card as the arrow keys do; with no card focused, J goes to the first.
      if (e.key === 'j' || e.key === 'k') {
        const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-card-open]'))
        const from = el.closest('article[data-note]')?.querySelector<HTMLElement>('[data-card-open]')
        const at = from ? cards.indexOf(from) : -1
        const next = at < 0 ? (e.key === 'j' ? cards[0] : undefined) : cards[at + (e.key === 'j' ? 1 : -1)]
        if (next) (e.preventDefault(), next.focus())
      }
      if (e.key === '?') (e.preventDefault(), setKeysOpen(true))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /**
   * Ctrl/⌘+K opens the quick switcher (docs/PLAN.md section 13) from anywhere but a note's text, where
   * it is Link (the editor takes it first) and Esc leaves the text. Menus and other dialogs keep it; a
   * second Ctrl/⌘+K closes the switcher.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return
      const el = e.target instanceof Element ? e.target : document.activeElement
      if (el?.closest('[data-quick-switcher]')) return (e.preventDefault(), setSwitcherOpen(false))
      if (el?.closest('[role=menu]')) return
      if (el?.closest('[role=dialog], [role=alertdialog]') && !el.closest('[data-note-editor]')) return
      e.preventDefault()
      setSwitcherOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const { update, upsert, flush, discard, destroy, status } = store
  const saveState = !status.online || status.authExpired ? 'local' : status.syncing || status.pending ? 'saving' : 'idle'

  // Launches from outside the app: the "New note" shortcut, something shared to NoteFlare,
  // or .md files opened with the installed app. They wait until the notes have loaded.
  const launchRef = useRef<(a: LaunchAction) => void>(() => {})
  launchRef.current = (a) => {
    // From outside the app: into your own notes.
    if (!isOwn) pickNotebook(null)
    if (a.kind === 'new') {
      const n = emptyNote()
      return transition(() => setEditing(n), 'none')
    }
    if (a.kind === 'bookmark') {
      go({ kind: 'bookmarks' })
      return setBmDialog({ kind: 'new', url: a.url, title: a.title, note: a.note, popup: a.popup })
    }
    if (a.kind === 'files') return importer.current?.importFiles(a.files)
    const n = { ...emptyNote(), title: a.title, body: a.text, ...(isOwn && activeScope.kind === 'category' && { category: activeScope.id }) }
    own.upsert(n) // saved straight away, so nothing shared is lost if the app closes
    transition(() => setEditing(n), 'none')
  }
  useEffect(() => {
    if (own.loading) return
    return onLaunch((a) => launchRef.current(a))
  }, [own.loading])

  // Deleted attachments are kept on the server for a while; keep the ones a note here still uses (another
  // device may have deleted them while this one had a note using them). Once your notes and shared
  // notebooks have loaded, and again when Protected opens.
  const keepItemsRef = useRef<() => Note[]>(() => [])
  keepItemsRef.current = () => [
    ...own.items,
    ...(prot.isOpen ? prot.store.items : []),
    ...shared.spaces.flatMap((v) => [...(v.snapshot?.notes.values() ?? [])]),
  ]
  useEffect(() => {
    if (own.loading || own.decrypting || import.meta.env.VITE_DEMO === '1') return
    const timer = window.setTimeout(() => void keepUsedAttachments(keepItemsRef.current()), 8000)
    return () => window.clearTimeout(timer)
  }, [own.loading, !own.decrypting, prot.isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSignOut = async () => {
    flush()
    own.flush()
    // Signing out deletes this device's copy: changes not on the server, refused ones included, would be lost.
    const statuses = [own.status, prot.isOpen ? prot.store.status : null, ...shared.spaces.map((v) => v.snapshot?.status)]
    const unsaved =
      statuses.reduce((sum, s) => sum + (s ? s.pending + s.rejected.length : 0), 0) + (prot.isOpen ? 0 : await lockedProtectedPending())
    if (
      unsaved &&
      !(await confirm({ title: t('nb.signOutTitle'), message: t('nb.signOutUnsynced', { n: unsaved }), confirmLabel: unsaved === 1 ? t('nb.signOutLoseOne') : t('nb.signOutLose', { n: unsaved }), destructive: true }))
    )
      return
    void disablePush()
    clearPushState()
    await signOut()
  }

  const syncLabel = useSyncLabel(status)
  /** Push what is waiting and ask the server for changes from other devices. */
  const syncNow = () => {
    flush()
    return store.sync({ reconcile: true })
  }

  // Behind Access, navigating home re-runs its login; with built-in sign-in the notebook locks and the
  // sign-in screen signs in and unlocks again. Queued changes wait safely in the device cache.
  const signInAgain = () => {
    flush()
    sessionExpired()
  }
  const open = (id: string) => {
    const n = store.byId.get(id)
    if (n && isBookmark(n)) return setBmDialog({ kind: 'edit', id })
    // Opened from a search: the note opens with it in its find bar (docs/PLAN.md section 12).
    findSeed.current = n && query.trim() ? { id, query: query.trim() } : null
    // Nothing else moves when a note opens: only its card morphs into the editor.
    if (n) transition(() => setEditing(n), { id })
  }
  /** Open one of your own notes, from wherever the board is (a reminder). */
  const openOwn = (id: string) => {
    const n = own.byId.get(id)
    if (!n) return
    if (!isOwn) pickNotebook(null)
    transition(() => setEditing(n), 'none')
  }
  // Reminders ring for your notes and for every shared notebook you're in (not Protected: it'd show what's locked).
  const reminderNotes = useMemo(
    () => [...own.notes, ...shared.spaces.flatMap((v) => [...(v.snapshot?.notes.values() ?? [])].filter(isNote))],
    [own.notes, shared.spaces],
  )
  /** Open a note a reminder rang for, in whichever notebook it's in. */
  const openReminder = (id: string) => {
    if (own.byId.has(id)) return openOwn(id)
    const v = shared.spaces.find((s) => s.snapshot?.notes.has(id))
    const n = v?.snapshot?.notes.get(id)
    if (!v || !n) return
    if (notebookId !== v.id) pickNotebook(v.id)
    transition(() => setEditing(n), 'none')
  }
  useReminderAlerts(reminderNotes, openReminder)
  // Web Push (REM-01): each reminder's opaque token and time go to the server, never the note. A
  // reminder set before tokens existed gets one, on your own notes only.
  usePushReminders(reminderNotes, {
    assignToken: (n) => {
      if (own.byId.has(n.id)) own.update(n.id, { reminderToken: newReminderToken() })
    },
  })
  const openFromLibrary = (id: string) => {
    const n = store.byId.get(id)
    if (n) transition(() => setEditing(n), 'none')
  }

  const moveWithUndo = useCallback(
    (id: string, patch: NotePatch, message: string, undo: NotePatch) => {
      transition(() => update(id, patch, { immediate: true }))
      toast(message, { action: { label: t('common.undo'), onClick: () => transition(() => update(id, undo, { immediate: true })) } })
    },
    [update, t],
  )

  const change = useCallback(
    (id: string, patch: NotePatch, immediate?: boolean) => {
      if (patch.trashedAt) return moveWithUndo(id, patch, t('nb.movedToTrash'), { trashedAt: null })
      if (patch.archived === true) return moveWithUndo(id, patch, t('nb.archived'), { archived: false })
      const moves = 'pinned' in patch || 'archived' in patch || 'trashedAt' in patch
      if (moves) transition(() => update(id, patch, { immediate }))
      else update(id, patch, { immediate })
    },
    [update, moveWithUndo, t],
  )

  /**
   * Delete a note (or bookmark) in the trash for good. It leaves the trash at once, with Undo for 8 s;
   * only then (or when the page is hidden or closed first) does the delete go to the server, and its
   * images with it (src/lib/pendingDelete.ts).
   */
  const deleteForever = (id: string) => {
    const target = store.byId.get(id)
    if (!target) return
    const run = destroy
    transition(() => {
      setEditing((e) => (e?.id === id ? null : e))
      pendingDeletes.schedule(id, () => {
        // Its images, thumbnails included, go once the server confirms the delete and no other note uses them.
        const item = store.byId.get(id) ?? target
        return run(id, { blobs: itemBlobIds(item) })
      })
    })
    toast(t('nb.deletedForever'), {
      duration: UNDO_DELETE_MS,
      action: { label: t('common.undo'), onClick: () => transition(() => void pendingDeletes.cancel(id)) },
    })
  }

  const copy = (note: Note) => {
    if (readOnly) {
      // A viewer's copy goes to their own notes, out of any of this notebook's categories.
      const { category: _, ...mine } = copyNote(note)
      own.upsert(mine, { immediate: true })
      return void toast(t('sp.copiedToMine'), { action: { label: t('sp.open'), onClick: () => openOwn(mine.id) } })
    }
    transition(() => void upsert(copyNote(note), { immediate: true }))
    toast(t('nb.copied'))
  }

  // ------------------------------------------------------------ templates (docs/PLAN.md section 16)

  const templates = useMemo(() => liveTemplates(store.items, lang), [store.items, lang])
  const [templatesOpen, setTemplatesOpen] = useState(false)
  /** A note made from a template in the dialog: where the caret starts in it. */
  const caretSeed = useRef<{ id: string; at: number } | null>(null)
  useEffect(() => {
    if (caretSeed.current && caretSeed.current.id !== editing?.id) caretSeed.current = null
  }, [editing?.id])
  /** Save as template, from a note's More menu: its title, text, color and labels, in this notebook. */
  const saveAsTemplate = (n: Note) => {
    if (readOnly) return
    upsert(templateFromNote(n), { immediate: true })
    toast.success(t('tpl.saved'), { action: { label: t('tpl.title'), onClick: () => setTemplatesOpen(true) } })
  }
  /** A new note from a template, made and saved where you are, open with the caret where the template put it. */
  const startFromTemplate = (tpl: Note) => {
    if (readOnly) return
    const base = view.kind === 'bookmarks' || view.kind === 'trash' || view.kind === 'reminders' ? emptyNote() : noteHere()
    const { note, caret } = noteFromTemplate(base, tpl, new Date(), dateLocale())
    if (view.kind === 'bookmarks' || view.kind === 'trash' || view.kind === 'reminders') go({ kind: 'notes' })
    setTemplatesOpen(false)
    upsert(note, { immediate: true })
    caretSeed.current = { id: note.id, at: caret ?? note.body.length }
    if (editing) switchNote(note)
    else transition(() => setEditing(note), 'none')
  }
  /** Edit a template in the editor, like a note (with a banner saying what it is). */
  const editTemplate = (tpl: Note) => {
    setTemplatesOpen(false)
    if (editing) switchNote(tpl)
    else transition(() => setEditing(tpl), 'none')
  }
  const deleteTemplate = (tpl: Note) => {
    update(tpl.id, { trashedAt: Date.now() }, { immediate: true })
    toast(t('tpl.deleted'), { action: { label: t('common.undo'), onClick: () => update(tpl.id, { trashedAt: null }, { immediate: true }) } })
  }
  const addStarter = (id: StarterId) => {
    upsert(starterTemplate(id, t), { immediate: true })
    toast.success(t('tpl.added'))
  }
  /** A viewer's copy of a shared notebook's template, into their own notes' templates. */
  const copyTemplateToMine = (tpl: Note) => {
    own.upsert(templateFromNote(tpl), { immediate: true })
    toast.success(t('tpl.copied'))
  }

  // ------------------------------------------------------------ notebooks: yours, Protected, shared

  /** Show another notebook: your own notes (null), Protected (asks who you are first), or a shared one. */
  const pickNotebook = (id: string | null) => {
    setDrawerOpen(false)
    if (id === notebookId) return
    if (id === PROTECTED && !prot.isOpen) return setUnlockOpen(true)
    enterNotebook(id)
    // Leaving Protected locks it: it opens again only after you prove it's you.
    if (inProtected) prot.lock()
  }
  const enterNotebook = (id: string | null) => {
    flush()
    setSelected(null)
    setEditing(null)
    transition(() => {
      setSpaceId(id)
      setScopeState({ kind: 'all' })
      setView((v) => (v.kind === 'bookmarks' || v.kind === 'archive' || v.kind === 'trash' ? v : { kind: 'notes' }))
    })
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }
  /** It's you: open Protected and show it. */
  const openProtected = () => {
    setUnlockOpen(false)
    prot.open()
    enterNotebook(PROTECTED)
    // Reached from an address in Protected: its place, and the note it names, now that it's open.
    const r = pendingRoute.current
    pendingRoute.current = null
    if (r) {
      applyBoard(r)
      if (r.note) pendingNote.current = { notebook: PROTECTED, id: r.note }
    }
  }
  // Protected locked itself (idle, or a while in the background): back to your notes.
  useEffect(() => {
    if (spaceId !== PROTECTED || prot.isOpen) return
    setEditing(null)
    setSelected(null)
    transition(() => {
      setSpaceId(null)
      setScopeState({ kind: 'all' })
      setView({ kind: 'notes' })
    })
  }, [spaceId, prot.isOpen])

  // A notebook that disappears (you were removed, or it was deleted) takes the board back to your notes.
  const departing = useRef<string | null>(null)
  const lastName = useRef('')
  if (activeName) lastName.current = activeName
  // A notebook named by the address that isn't yours to open (left, deleted, or a mistyped link) does the same.
  const spacesKnown = shared.loaded || identity.status === 'unavailable'
  useEffect(() => {
    if (!spaceId || spaceId === PROTECTED || !spacesKnown || shared.spaces.some((v) => v.id === spaceId)) return
    setSpaceId(null)
    setEditing(null)
    if (departing.current !== spaceId) toast(lastName.current ? t('sp.gone', { name: lastName.current }) : t('route.missingNotebook'))
    departing.current = null
  }, [spaceId, shared.spaces, spacesKnown, t])

  const moveError = (err: unknown) =>
    err instanceof ApiError
      ? t(err.status === 409 ? 'pr.moveConflict' : 'sp.failed')
      : navigator.onLine === false || err instanceof TypeError
        ? t('pr.moveOffline')
        : t('sp.failed')

  /**
   * Between your notes and Protected the server moves the note in one step: same id, attachments
   * and all, with no copy left in a trash. The note must be saved first.
   */
  /** `relink`: the notes moved together in this batch (their ids stay), whose links among them follow to the other side. */
  const moveAcross = async (note: Note, to: 'protected' | 'notes', quiet = false, asked = false, relink?: ReadonlyMap<string, string>): Promise<(() => void) | null> => {
    const from = to === 'protected' ? own : prot.store
    // Its earlier versions can't go with it (the other side uses other additional data): ask first.
    if (!asked && !(await confirmLosingHistory(await historyCount([note.id], to)))) return null
    from.flush(note.id)
    await from.sync()
    const cur = from.current(note.id)
    if (!cur) return null
    if (from.hasLocalWork(note.id)) {
      toast.error(t('pr.moveUnsaved'))
      return null
    }
    try {
      // Links to notes moved with it now name the side they're going to; Undo sends back the text as it was.
      const sent = relink ? { ...cur, body: relinkMoved(cur.body, relink, (id) => noteHref({ notebook: to === 'protected' ? PROTECTED_SEGMENT : null, id })) } : cur
      const landed = await moveOnServer(dek, sent, to)
      setEditing((e) => (e?.id === note.id ? null : e))
      if (!quiet) await Promise.all([own.sync({ reconcile: true }), prot.store.sync({ reconcile: true })])
      const undo = () =>
        void moveOnServer(dek, { ...cur, version: landed.version }, to === 'protected' ? 'notes' : 'protected')
          .then(() => Promise.all([own.sync({ reconcile: true }), prot.store.sync({ reconcile: true })]))
          .catch((err) => toast.error(moveError(err)))
      if (!quiet) toast(to === 'protected' ? t('pr.movedIn') : t('sp.movedTo', { name: t('sp.myNotes') }), { action: { label: t('common.undo'), onClick: undo } })
      return undo
    } catch (err) {
      toast.error(moveError(err))
      return null
    }
  }

  /** How many earlier versions these notes have on the side they leave (none when that can't be read). */
  const historyCount = async (ids: string[], to: 'protected' | 'notes') => {
    const side = to === 'protected' ? 'notes' : 'protected'
    const counts = await Promise.all(ids.map((id) => api.listRevisions(`/${side}/${id}`).then((l) => l.length, () => 0)))
    return counts.reduce((a, b) => a + b, 0)
  }
  /** Moving into or out of Protected deletes a note's history: say so when there is some. True to go on. */
  const confirmLosingHistory = (n: number) =>
    n === 0
      ? Promise.resolve(true)
      : confirm({ title: t('vh.moveTitle'), message: n === 1 ? t('vh.moveOne') : t('vh.moveMany', { n }), confirmLabel: t('vh.moveConfirm'), destructive: true })

  /** Move a note to another notebook. Into or out of a shared notebook: a copy there, the original to this one's trash. One toast undoes it. */
  /**
   * Returns how to undo it (null when nothing moved). `quiet`: no toast of its own, for a batch that
   * says it once (moveSelectedTo).
   */
  /** `from`: the store the note is in, when it isn't the board on show (your own notes, moved from the picker). */
  /** `relink`: old id → new id of every note moved in this batch, so the links among them point at the copies. */
  const moveNote = async (note: Note, target: string | null, quiet = false, from?: { update: typeof update }, asked = false, relink?: ReadonlyMap<string, string>): Promise<(() => void) | null> => {
    if (!from && notebookId === null && target === PROTECTED) return moveAcross(note, 'protected', quiet, asked, relink)
    if (!from && notebookId === PROTECTED && target === null) return moveAcross(note, 'notes', quiet, asked, relink)
    const dest = target === null ? own : target === PROTECTED ? null : shared.manager?.engine(target)
    if (!dest) return null
    // A bookmark stays a bookmark: its kind and link go with it.
    const { category: _, ...moved } = {
      ...copyNote(note),
      createdAt: note.createdAt,
      ...(note.kind && { kind: note.kind }),
      ...(note.bookmark && { bookmark: note.bookmark }),
      ...(relink?.has(note.id) && { id: relink.get(note.id)! }),
    }
    // Its images and files (a bookmark's icon, preview and saved copy too) are copied first, encrypted
    // for the notebook it goes to: the others there couldn't open yours (and you keep the originals
    // until the note leaves the trash).
    if (attachmentRefs(note.body).length || hasBookmarkFiles(note.bookmark)) {
      const into = target === null ? undefined : (shared.manager?.uploadTarget(target) ?? null)
      if (into === null) return null
      const copying = toast.loading(t('sp.copyingFiles'))
      try {
        if (attachmentRefs(note.body).length) moved.body = await copyAttachments(dek, note.body, into, maxUploadBytes)
        if (note.bookmark && hasBookmarkFiles(note.bookmark)) moved.bookmark = await copyBookmarkFiles(dek, note.bookmark, into)
      } catch {
        toast.error(t('sp.copyFailed'), { id: copying })
        return null
      }
      toast.dismiss(copying)
    }
    // After the files (which rebuild the body from the original): links among the notes moved together go to their copies.
    if (relink) moved.body = relinkMoved(moved.body, relink, (id) => noteHref({ notebook: target, id }))
    const sourceUpdate = from?.update ?? update
    const trashedAt = Date.now()
    transition(() => {
      dest.upsert(moved, { immediate: true })
      sourceUpdate(note.id, { trashedAt }, { immediate: true })
      setEditing((e) => (e?.id === note.id ? null : e))
    })
    const undo = () => {
      dest.update(moved.id, { trashedAt: Date.now() }, { immediate: true })
      sourceUpdate(note.id, { trashedAt: null }, { immediate: true })
    }
    if (!quiet) toast(t('sp.movedTo', { name: notebookName(target) }), { action: { label: t('common.undo'), onClick: undo } })
    return undo
  }
  const notebookName = (target: string | null) =>
    target === null ? t('sp.myNotes') : target === PROTECTED ? t('pr.title') : spaceName(shared.spaces.find((v) => v.id === target)!)
  /** Move the picked notes to another notebook, one after another (each copies its files first). One toast undoes them all. */
  const moveSelectedTo = async (target: string | null) => {
    const notes = picked.filter((n) => !n.bookmark)
    if (!notes.length) return
    // Into or out of Protected: ask once for all of them when any has earlier versions.
    const across = notebookId === null && target === PROTECTED ? 'protected' : notebookId === PROTECTED && target === null ? 'notes' : null
    if (across && !(await confirmLosingHistory(await historyCount(notes.map((n) => n.id), across)))) return
    setSelected(null)
    // Links among the notes moved together follow them: to their copies, or (into or out of Protected, same ids) to the other side.
    const relink = new Map(notes.map((n) => [n.id, across ? n.id : crypto.randomUUID()]))
    const undos: (() => void)[] = []
    for (const n of notes) {
      const undo = await moveNote(n, target, true, undefined, !!across, relink)
      if (undo) undos.push(undo)
    }
    if (target === PROTECTED || notebookId === PROTECTED) await Promise.all([own.sync({ reconcile: true }), prot.store.sync({ reconcile: true })])
    if (!undos.length) return
    toast(t('nb.movedMany', { n: undos.length, name: notebookName(target) }), {
      action: { label: t('common.undo'), onClick: () => undos.forEach((u) => u()) },
    })
  }
  /** "Move notes into <name>": your own notes and bookmarks picked in MoveNotesPicker, with one Undo. */
  const moveOwnInto = async (ids: string[], target: string) => {
    const undos: (() => void)[] = []
    const relink = new Map(ids.map((id) => [id, crypto.randomUUID()]))
    for (const id of ids) {
      const n = own.byId.get(id)
      const undo = n ? await moveNote(n, target, true, own, false, relink) : null
      if (undo) undos.push(undo)
    }
    if (!undos.length) return
    toast(t('nb.movedMany', { n: undos.length, name: notebookName(target) }), {
      action: { label: t('common.undo'), onClick: () => undos.forEach((u) => u()) },
    })
  }
  /** Rename a shared notebook (and change its color). */
  const renameSpace = (id: string) => {
    const v = shared.spaces.find((s) => s.id === id)
    if (v?.meta) setSpaceDialog({ kind: 'edit', id, meta: v.meta })
  }
  /** Leave a shared notebook, or delete it if it's yours, after asking. */
  const leaveSpace = (id: string) => {
    const v = shared.spaces.find((s) => s.id === id)
    if (v && shared.manager) void exitSpace(v, shared.manager, (gone) => (departing.current = gone))
  }
  /** A shared notebook from a backup: back into it if you can still edit it, else into your own notes, in a category named after it. */
  const restoreSpace = (space: RestoredSpace) => {
    const here = shared.spaces.find((v) => v.id === space.id && v.meta && v.info.role !== 'viewer')
    const engine = here ? shared.manager?.engine(space.id) : null
    return engine ? engine.importMany(space.notes) : own.importMany(intoOwnNotes(space, t('sp.untitled')))
  }
  const moveRef = useRef(moveNote)
  moveRef.current = moveNote
  // Where a note can go from here. Protected notes go back to your notes only, never straight to other people.
  const targetList = readOnly
    ? []
    : [
        ...(notebookId !== null ? [{ id: null, name: t('sp.myNotes') }] : []),
        ...(notebookId === null && protectedAvailable ? [{ id: PROTECTED, name: t('pr.title') }] : []),
        ...(notebookId !== PROTECTED && shared.manager
          ? shared.spaces.filter((v) => v.meta && v.info.role !== 'viewer' && v.id !== activeSpace?.id).map((v) => ({ id: v.id, name: spaceName(v), color: v.meta?.color }))
          : []),
      ]
  const targetsKey = JSON.stringify(targetList)
  // One value while the targets are the same, so the cards (memoized) don't all redraw on every sync.
  const noteMove = useMemo(
    () => (targetList.length ? { targets: targetList, move: (n: Note, to: string | null) => moveRef.current(n, to) } : null),
    [targetsKey], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const [renaming, setRenaming] = useState<string | null>(null)
  /** Rename a label on every note (trashed ones too). An existing target merges. One toast undoes it. */
  const renameLabel = (from: string, typed: string) => {
    const to = resolveLabel(typed, labels, from)
    const merged = labels.includes(to)
    const changes = renameLabelChanges(store.notes, from, to)
    if (!changes.length) return
    transition(() => {
      for (const c of changes) update(c.id, { labels: c.labels }, { immediate: true })
      setView((v) => (v.kind === 'label' && v.label === from ? { kind: 'label', label: to } : v))
    })
    toast(merged ? t('labels.merged', { from, to }) : t('labels.renamed', { l: to }), {
      action: {
        label: t('common.undo'),
        onClick: () =>
          transition(() => {
            restoreLabelChanges(changes, (id) => byIdRef.current.get(id)).forEach((c) => update(c.id, { labels: c.labels }, { immediate: true }))
            setView((v) => (v.kind === 'label' && v.label === to && !merged ? { kind: 'label', label: from } : v))
          }),
      },
    })
  }
  /** Take a label off every note (the notes stay). One toast undoes it, so nothing asks first. */
  const deleteLabel = (label: string) => {
    const changes = bulkLabelChanges(store.notes, label, false)
    if (!changes.length) return
    transition(() => {
      for (const c of changes) update(c.id, { labels: c.labels }, { immediate: true })
      setView((v) => (v.kind === 'label' && v.label === label ? { kind: 'notes' } : v))
    })
    toast(t('labels.deleted', { l: label }), {
      action: {
        label: t('common.undo'),
        onClick: () => undoLabelChanges(changes, (id) => byIdRef.current.get(id), label, false).forEach((c) => update(c.id, { labels: c.labels }, { immediate: true })),
      },
    })
  }

  /** The note picked last, where a Shift+click's range starts; and what can be picked, in the order shown. */
  const anchorRef = useRef<string | null>(null)
  const selectableRef = useRef(selectable)
  selectableRef.current = selectable
  const toggleSelected = useCallback((id: string, range?: boolean) => {
    setSelected((cur) => {
      const next = pick(cur, anchorRef.current, selectableRef.current.map((n) => n.id), id, range)
      anchorRef.current = next.anchor
      return next.selected
    })
  }, [])
  const allPicked = selecting && picked.length === selectable.length
  const selectAll = () => setSelected(allPicked ? new Set() : new Set(selectable.map((n) => n.id)))
  /** Move the picked notes to the trash, as one note goes from its card: no question, and one toast undoes the whole batch. */
  const trashSelected = () => {
    const ids = picked.map((n) => n.id)
    if (!ids.length) return
    const trashedAt = Date.now()
    transition(() => {
      for (const id of ids) update(id, { trashedAt }, { immediate: true })
      setSelected(null)
    })
    toast(ids.length === 1 ? t('nb.movedToTrash') : t('nb.movedManyToTrash', { n: ids.length }), {
      action: { label: t('common.undo'), onClick: () => transition(() => ids.forEach((id) => update(id, { trashedAt: null }, { immediate: true }))) },
    })
  }
  /**
   * Merge the picked notes into one new note (docs/PLAN.md section 17): it's saved, the originals go
   * to the trash, and one toast undoes both (the originals back, the merged note deleted).
   */
  const [mergeOpen, setMergeOpen] = useState(false)
  const mergeButton = (
    <Tooltip label={canMerge(picked) ? t('merge.button') : t('merge.needTwo')}>
      <Button variant="ghost" size="icon-sm" aria-label={t('merge.button')} aria-haspopup="dialog" disabled={!canMerge(picked)} onClick={() => setMergeOpen(true)}>
        <Combine />
      </Button>
    </Tooltip>
  )
  /**
   * The picked notes as Markdown in one .zip, with their pictures and files, as the full export writes
   * them (docs/PLAN.md section 18). Links between them become links between their files.
   */
  const [downloading, setDownloading] = useState(false)
  const downloadSelected = async () => {
    const notes = picked.filter(isNote)
    if (!notes.length || downloading) return
    setDownloading(true)
    try {
      const r = await markdownZip(notes, dek, {
        root: 'NoteFlare',
        folderOf: (n) => categoryPath(n.category, cats),
        maxFile: 100 * 1024 * 1024,
        maxTotal: 500 * 1024 * 1024,
        notebook: routeNotebook,
      })
      downloadFile(`noteflare-${exportStamp()}.zip`, r.zip, 'application/zip')
      const said = [r.missing && t('exp.missing', { n: r.missing }), r.leftOut && t('exp.leftOutCount', { n: r.leftOut })].filter(Boolean).join(' · ')
      toast(t('exp.downloadedNotes', { n: notes.length }), { description: said || undefined })
    } catch {
      toast.error(t('exp.failed'))
    } finally {
      setDownloading(false)
    }
  }
  /** The picked notes to the system share sheet, straight from the tap (M-12): one as text, several as Markdown files. */
  const shareSelected = () => {
    const notes = picked.filter(isNote)
    if (!notes.length) return
    void shareNotes(notes, (n) => categoryPath(n.category, cats)).then((r) => r === 'failed' && toast.error(t('exp.shareFailed')))
  }
  const downloadButton = (
    <Tooltip label={t('exp.download')}>
      <Button variant="ghost" size="icon-sm" aria-label={t('exp.download')} aria-busy={downloading} disabled={!picked.some(isNote) || downloading} onClick={() => void downloadSelected()}>
        <Download />
      </Button>
    </Tooltip>
  )
  const mergeSelected = (r: MergeResult) => {
    setMergeOpen(false)
    const trashedAt = Date.now()
    transition(() => {
      upsert(r.note, { immediate: true })
      for (const id of r.from) update(id, { trashedAt }, { immediate: true })
      setSelected(null)
    })
    toast(t('merge.done', { n: r.from.length }), {
      action: {
        label: t('common.undo'),
        onClick: () => transition(() => void undoMerge(r, { update, destroy, sync: () => store.sync(), current: store.current, hasLocalWork: store.hasLocalWork })),
      },
    })
  }
  /** Add the label to every picked note, or take it off all of them when they all have it. One toast undoes the batch. */
  const labelSelected = (label: string) => {
    const add = !commonLabels(picked).includes(label)
    const changes = bulkLabelChanges(picked, label, add)
    if (!changes.length) return
    for (const c of changes) update(c.id, { labels: c.labels }, { immediate: true })
    toast(t(add ? 'nb.labelAdded' : 'nb.labelRemoved', { l: label }), {
      // Undo works on the notes as they are by then, so a label set after this batch is kept.
      action: {
        label: t('common.undo'),
        onClick: () => undoLabelChanges(changes, (id) => byIdRef.current.get(id), label, add).forEach((c) => update(c.id, { labels: c.labels }, { immediate: true })),
      },
    })
  }

  /** Bookmarks in your own order: a new position between its new neighbours in the list as shown. */
  const reorderBookmark = (id: string, targetId: string) => {
    const changes = reorderChanges(bookmarksShown, id, targetId)
    if (changes) transition(() => changes.forEach((c) => update(c.id, { position: c.position }, { immediate: true })))
  }

  /**
   * Drag-and-drop reordering. While a note is dragged over the board it is shown where it would
   * land (`preview`): the place nearest the pointer, worked out from the board's own layout
   * (src/lib/dragPreview.ts), in the other section too, which pins or unpins it. Letting go keeps
   * exactly what is shown; leaving the board, or Esc, puts the note back.
   */
  const [dragId, setDragId] = useState<string | null>(null)
  const [preview, setPreview] = useState<DropPlace | null>(null)
  const dragRef = useRef<string | null>(null)
  const previewRef = useRef<DropPlace | null>(null)
  const showPreview = useCallback((place: DropPlace | null) => {
    const was = previewRef.current
    if (was === place || (was && place && was.pinned === place.pinned && was.index === place.index)) return
    previewRef.current = place
    setPreview(place)
  }, [])
  const endDrag = useCallback(() => {
    dragRef.current = null
    setDragId(null)
    showPreview(null)
  }, [showPreview])
  /** Keep the previewed place: the note's position (and pin) change, nothing moves on screen. */
  const commitDrag = useCallback(() => {
    const id = dragRef.current
    const place = previewRef.current
    const { pinned, others } = sectionsRef.current
    const wasPinned = pinned.some((n) => n.id === id)
    const from = wasPinned ? pinned : others
    const moved = from.find((n) => n.id === id)
    if (moved && place && !(place.pinned === wasPinned && place.index === from.indexOf(moved))) {
      const rest = (place.pinned ? pinned : others).filter((n) => n !== moved)
      for (const { id: changed, position } of insertChanges(rest, moved, place.index)) {
        update(changed, changed === id && wasPinned !== place.pinned ? { position, pinned: place.pinned } : { position }, { immediate: true })
      }
    }
    endDrag()
  }, [update, endDrag])
  // Alt+↑/↓: one place earlier or later in the note's own section.
  const moveTo = useCallback(
    (id: string, targetId: string) => {
      const { pinned, others } = sectionsRef.current
      const changes = reorderChanges(pinned.some((n) => n.id === id) ? pinned : others, id, targetId)
      if (changes) transition(() => changes.forEach((c) => update(c.id, { position: c.position }, { immediate: true })))
    },
    [update],
  )
  const reorder = useMemo<ReorderHandlers>(
    () => ({
      onDragStart: (id) => {
        dragRef.current = id
        setDragId(id)
      },
      // The board's own handlers (boardDrop) follow the pointer: a card is no longer a target.
      onDragOver: () => {},
      onDrop: commitDrag,
      onDragEnd: endDrag,
      onMove: (id, delta) => {
        const { pinned, others } = sectionsRef.current
        const target = neighbourId(pinned.some((n) => n.id === id) ? pinned : others, id, delta)
        if (target) moveTo(id, target)
      },
    }),
    [moveTo, commitDrag, endDrag],
  )

  /** In a sort other than Your order, dragging onto a card or Alt+↑/↓ says how to rearrange instead. */
  const sortedHint = useRef<(place?: SortPlace) => void>(() => {})
  sortedHint.current = (place = viewSortPlace ?? 'notes') =>
    toast(t('sort.manualOnly', { sort: t(SORT_LABEL[sortFor(place)]) }), {
      id: 'sort-manual-only',
      action: { label: t('sort.useManual'), onClick: () => setSort(place, 'manual') },
    })
  // Dragging still works, onto a folder in the sidebar; dropping onto a card only shows the hint.
  const sortedReorder = useMemo<ReorderHandlers>(
    () => ({
      onDragStart: (id) => {
        dragRef.current = id
        setDragId(id)
      },
      onDragOver: () => {},
      onDrop: (id) => {
        const moved = dragRef.current
        endDrag()
        if (moved && moved !== id) sortedHint.current()
      },
      onDragEnd: endDrag,
      onMove: () => sortedHint.current(),
    }),
    [endDrag],
  )
  const manual = sort === 'manual'
  // The note goes where the pointer is, as it moves and (browsers repeat dragover) while it rests.
  const followDrag = (e: DragEvent<HTMLElement>) => {
    if (!dragRef.current || !e.dataTransfer.types.includes(NOTE_DRAG_TYPE)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    showPreview(dropPlace(e.currentTarget, dragRef.current, e.clientX, e.clientY))
  }
  const boardReorder = !canReorder ? undefined : manual ? reorder : sortedReorder
  // Your order: the whole board takes the drop, between cards and past the last one too.
  const boardDrop = boardReorder &&
    manual && {
      'data-dragging': dragId ? '' : undefined,
      onDragEnter: followDrag,
      onDragOver: followDrag,
      // Off the board (towards a folder in the sidebar, or to give up): the note goes back.
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        const r = e.currentTarget.getBoundingClientRect()
        if (e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom) showPreview(null)
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (e.defaultPrevented || !dragRef.current || !e.dataTransfer.types.includes(NOTE_DRAG_TYPE)) return
        e.preventDefault()
        commitDrag()
      },
    }
  /**
   * The end of a drag, however it ends. A card shown in the other section is a new element, and the
   * one the drag started on is gone, so its own dragend may never reach React: the window hears
   * it instead, or a drop anywhere (after the drop's own handler), or the mouse moving again with
   * no button down, which a browser sends only once the drag is over.
   */
  useEffect(() => {
    if (!dragId) return
    const later = () => window.setTimeout(endDrag)
    const moved = (e: MouseEvent) => e.buttons === 0 && endDrag()
    window.addEventListener('dragend', endDrag, true)
    window.addEventListener('drop', later, true)
    window.addEventListener('mousemove', moved, true)
    return () => {
      window.removeEventListener('dragend', endDrag, true)
      window.removeEventListener('drop', later, true)
      window.removeEventListener('mousemove', moved, true)
    }
  }, [dragId, endDrag])
  // The sections as shown: with the dragged note where it would land.
  const shown = dragId && preview && manual ? withPreview(pinned, others, dragId, preview) : { pinned, others }

  // Cards are memoized and there may be hundreds: their handlers keep one identity for good,
  // so an edit to one note (a new `store.byId` per keystroke) re-renders only that note's card.
  const handlersRef = useRef<CardHandlers>(null as never)
  handlersRef.current = { onOpen: open, onChange: change, onDeleteForever: deleteForever, onCopy: copy, onSelect: toggleSelected }
  const [cardHandlers] = useState(() => stableHandlers(() => handlersRef.current))
  const board: BoardState = {
    editingId: editing?.id ?? null,
    focusId,
    dragId,
    overId: null,
    selected: selecting ? selected : null,
    reorder: boardReorder,
    revealing,
    compact: layout === 'list',
    // No chip for the category the board is showing: every card would carry it.
    categoryOf: (n) => {
      const c = n.category ? cats.byId.get(n.category) : undefined
      return c && !(activeScope.kind === 'category' && activeScope.id === c.id) ? c : undefined
    },
  }

  // ------------------------------------------------------------ categories

  const setScope = (s: Scope) => {
    setSelected(null)
    // A folder with nothing in Images and files or Bookmarks shows its notes instead: one step, one history entry.
    const empty = (view.kind === 'images' || view.kind === 'bookmarks') && s.kind !== 'all' && !(s.kind === 'none' ? catCounts.none : (catCounts.byId.get(s.id) ?? 0))
    transition(() => {
      setScopeState(s)
      if (empty) setView({ kind: 'notes' })
    })
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }
  const setSidebar = (on: boolean) => {
    transition(() => setSidebarState(on))
    try {
      localStorage.setItem(SIDEBAR_KEY, on ? 'shown' : 'hidden')
    } catch {
      /* per-device preference only */
    }
  }
  /** A new top-level category from a name typed in a category menu; returns its id. */
  const createCategory = (name: string) => {
    const c = newCategory(name)
    upsert(c, { immediate: true })
    return c.id
  }
  const saveCategory = (v: CategoryValues) => {
    const fields = { title: v.name, color: v.color, icon: v.icon, parentId: v.parentId }
    if (catDialog?.kind === 'edit') return update(catDialog.id, fields, { immediate: true })
    const c = newCategory(v.name, { color: v.color, icon: v.icon, parentId: v.parentId })
    upsert(c, { immediate: true })
    setScope({ kind: 'category', id: c.id })
  }
  /** Delete a category: its notes move to its parent or out of any category, nothing is deleted. Undo puts it all back, so nothing asks first. */
  const deleteCategory = (id: string) => {
    const c = cats.byId.get(id)
    if (!c) return
    const parent = cats.parentOf(id)
    const changes = deleteCategoryChanges(id, store.items, cats)
    for (const n of changes.notes) update(n.id, { category: n.category }, { immediate: true })
    for (const s of changes.subcategories) update(s, { parentId: undefined }, { immediate: true })
    update(id, { trashedAt: Date.now() }, { immediate: true })
    if (activeScope.kind === 'category' && activeScope.id === id) setScope(parent ? { kind: 'category', id: parent.id } : { kind: 'all' })
    toast(parent ? t('cat.deletedSub', { name: c.title, parent: parent.title }) : t('cat.deleted', { name: c.title }), {
      action: {
        label: t('common.undo'),
        onClick: () => {
          update(id, { trashedAt: null }, { immediate: true })
          for (const n of changes.notes) update(n.id, { category: id }, { immediate: true })
          for (const s of changes.subcategories) update(s, { parentId: id }, { immediate: true })
        },
      },
    })
  }
  /** Save categories' new places. Undo puts back the order they had (none, for a list still by name). */
  const applyOrder = (changes: { id: string; order: number }[]) => {
    if (!changes.length || readOnly) return
    const before = changes.map((c) => ({ id: c.id, order: cats.byId.get(c.id)?.order }))
    transition(() => {
      for (const c of changes) update(c.id, { order: c.order }, { immediate: true })
    })
    toast(t('cat.reordered'), {
      action: { label: t('common.undo'), onClick: () => transition(() => before.forEach((b) => update(b.id, { order: b.order }, { immediate: true }))) },
    })
  }
  /** A card dropped on a category in the sidebar (or on Uncategorized) moves there; undo puts it back. */
  const dropOnCategory = (id: string, target: Scope) => {
    const n = store.byId.get(id)
    const category = target.kind === 'category' ? target.id : undefined
    if (!n || readOnly || n.category === category) return
    const before = n.category
    update(id, { category }, { immediate: true })
    const name = category ? cats.byId.get(category)?.title : undefined
    toast(name ? t('cat.movedTo', { n: 1, name }) : t('cat.movedOut', { n: 1 }), {
      action: { label: t('common.undo'), onClick: () => update(id, { category: before }, { immediate: true }) },
    })
  }
  /** Bookmarks: mark the picked ones read (or all to read later, when they're all read already). One toast undoes it. */
  const pickedAllRead = picked.every((n) => !n.bookmark?.unread)
  const readSelected = () => {
    const before = picked.filter((n) => n.bookmark).map((n) => ({ id: n.id, bookmark: n.bookmark! }))
    if (!before.length) return
    const unread = pickedAllRead
    for (const b of before) update(b.id, { bookmark: { ...b.bookmark, unread: unread || undefined } }, { immediate: true })
    toast(unread ? t('bm.markedUnread', { n: before.length }) : t('bm.markedRead', { n: before.length }), {
      action: {
        label: t('common.undo'),
        onClick: () => before.forEach((b) => {
          const now = byIdRef.current.get(b.id)?.bookmark
          if (now) update(b.id, { bookmark: { ...now, unread: b.bookmark.unread } }, { immediate: true })
        }),
      },
    })
  }
  /**
   * Archive the picked items, or take them out of the archive when they're all in it (as in Archive).
   * Archiving unpins a note, as it does from its card. One toast undoes it, back to how each one was.
   */
  const pickedAllArchived = picked.length > 0 && picked.every((n) => n.archived)
  const archiveSelected = () => {
    const archived = !pickedAllArchived
    const before = picked.filter((n) => n.archived !== archived).map((n) => ({ id: n.id, pinned: n.pinned }))
    if (!before.length) return
    transition(() => {
      for (const b of before) update(b.id, archived && b.pinned ? { archived, pinned: false } : { archived }, { immediate: true })
      setSelected(null)
    })
    const n = before.length
    const message =
      view.kind === 'bookmarks'
        ? t(archived ? 'bm.archivedMany' : 'bm.unarchivedMany', { n })
        : archived
          ? n === 1 ? t('nb.archived') : t('nb.archivedMany', { n })
          : n === 1 ? t('nb.unarchivedOne') : t('nb.unarchivedMany', { n })
    toast(message, {
      action: {
        label: t('common.undo'),
        onClick: () => transition(() => before.forEach((b) => update(b.id, b.pinned ? { archived: !archived, pinned: true } : { archived: !archived }, { immediate: true }))),
      },
    })
  }
  /** Pin the picked notes, or unpin them when they're all pinned. They stay picked. One toast undoes it. */
  const pickedAllPinned = picked.length > 0 && picked.every((n) => n.pinned)
  const pinSelected = () => {
    const pinned = !pickedAllPinned
    const ids = picked.filter((n) => n.pinned !== pinned).map((n) => n.id)
    if (!ids.length) return
    transition(() => {
      for (const id of ids) update(id, { pinned }, { immediate: true })
    })
    const n = ids.length
    const message = pinned ? (n === 1 ? t('nb.pinnedOne') : t('nb.pinnedMany', { n })) : n === 1 ? t('nb.unpinnedOne') : t('nb.unpinnedMany', { n })
    toast(message, {
      action: { label: t('common.undo'), onClick: () => transition(() => ids.forEach((id) => update(id, { pinned: !pinned }, { immediate: true }))) },
    })
  }
  /** Move the picked notes into a category (or out of any). One toast undoes it, back to each one's folder. */
  const moveSelected = (category: string | undefined) => {
    const before = picked.filter((n) => n.category !== category).map((n) => ({ id: n.id, category: n.category }))
    if (!before.length) return
    for (const b of before) update(b.id, { category }, { immediate: true })
    const name = category ? cats.byId.get(category)?.title : undefined
    toast(name ? t('cat.movedTo', { n: before.length, name }) : t('cat.movedOut', { n: before.length }), {
      action: { label: t('common.undo'), onClick: () => before.forEach((b) => update(b.id, { category: b.category }, { immediate: true })) },
    })
  }
  /** Give the picked notes one color. One toast puts each one's color back. */
  const colorSelected = (color: Note['color']) => {
    const before = picked.filter((n) => n.color !== color).map((n) => ({ id: n.id, color: n.color }))
    if (!before.length) return
    for (const b of before) update(b.id, { color }, { immediate: true })
    toast(before.length === 1 ? t('nb.coloredOne') : t('nb.coloredMany', { n: before.length }), {
      action: { label: t('common.undo'), onClick: () => before.forEach((b) => update(b.id, { color: b.color }, { immediate: true })) },
    })
  }
  const pickedColor = picked.length && picked.every((n) => n.color === picked[0].color) ? picked[0].color : 'default'
  const pickedCategory = picked.length && picked.every((n) => n.category === picked[0].category) ? picked[0].category : undefined
  const categoryNav = {
    categories: cats,
    counts: catCounts,
    scope: activeScope,
    // The trash is one place for every folder; everywhere else a folder narrows the place you're in.
    scopeApplies: view.kind !== 'trash',
    // What the counts count, when it isn't notes.
    counting: { bookmarks: t('cat.countBookmarks'), archive: t('cat.countArchived'), images: t('cat.countMedia'), reminders: t('cat.countReminders') }[view.kind as string],
    onScope: (sc: Scope) => {
      setDrawerOpen(false)
      setScope(sc)
    },
    onNew: (parentId?: string) => setCatDialog({ kind: 'new', parentId }),
    onEdit: (id: string) => setCatDialog({ kind: 'edit', id }),
    onDelete: deleteCategory,
    readOnly,
    onDropNote: dropOnCategory,
    onReorder: (id: string, targetId: string) => applyOrder(reorderCategories(cats, id, targetId)),
    onMove: (id: string, delta: -1 | 1) => applyOrder(moveCategory(cats, id, delta)),
  }
  const notebookNav = {
    spaces: shared.spaces,
    active: notebookId,
    onPick: pickNotebook,
    protectedState: protectedAvailable ? { open: prot.isOpen } : null,
    onNew: shared.manager ? () => (setDrawerOpen(false), setSpaceDialog({ kind: 'new' })) : null,
    onDetails: (id: string) => (setDrawerOpen(false), setMembersOf(id)),
    onRename: (id: string) => (setDrawerOpen(false), renameSpace(id)),
    onExit: (id: string) => (setDrawerOpen(false), leaveSpace(id)),
  }
  // Where you are, for the sidebar: a label is a filter on Notes, and archived bookmarks are Bookmarks' Archive.
  const place: Place = view.kind === 'label' ? 'notes' : view.kind === 'bookmarks' && bmFilter === 'archived' ? 'archive' : view.kind
  const goPlace = (p: Place) => {
    setDrawerOpen(false)
    // In Bookmarks, Archive is the archived bookmarks (the count beside it says so); Bookmarks again is all of them.
    if (bookmarkView && (p === 'archive' || p === 'bookmarks')) {
      setSelected(null)
      return setBmFilter(p === 'archive' ? 'archived' : 'all')
    }
    if (p === 'bookmarks') setBmFilter('all')
    go({ kind: p })
  }  // A reminder notification clicked while the app is open: show Reminders (a reload would lock it).
  useServiceWorkerMessage('open-reminders', () => goPlace('reminders'))

  const canCreate = view.kind !== 'trash' && !readOnly
  const newLabel = view.kind === 'bookmarks' ? t('bm.new') : t('nb.newNote')
  /** Labels filter Notes: choosing one shows its notes, choosing it again all of them. */
  const pickLabel = (l: string | null) => {
    setDrawerOpen(false)
    go(l ? { kind: 'label', label: l } : { kind: 'notes' })
  }
  // The same sidebar on wide screens and in the phone drawer: the notebook, then its places, folders,
  // labels, and Archive and Trash. Wide screens also get a New button (the floating one stays).
  const sidebarContent = (withNew: boolean) => (
    <>
      {(shared.manager || protectedAvailable) && <NotebookSwitcher {...notebookNav} />}
      {withNew && canCreate && (
        <Button className="mb-4 w-full justify-start" aria-keyshortcuts="c Alt+N" onClick={() => newNote()}>
          <Plus /> {newLabel}
          {/* Its shortcut, where there's a keyboard to press it on. */}
          <kbd aria-hidden className="ml-auto rounded border border-primary-foreground/40 px-1.5 font-mono text-[11px] text-primary-foreground/90 touch-only:hidden">
            C
          </kbd>
        </Button>
      )}
      <PlacesNav
        active={place}
        counts={{ notes: counts.notes, bookmarks: counts.bookmarks, reminders: reminderCount, images: library.images.length + library.files.length }}
        show={{ reminders: true, images: showLibrary }}
        onPlace={goPlace}
      />
      <CategorySidebar {...categoryNav} />
      <LabelsNav labels={scopedLabels} active={view.kind === 'label' ? view.label : null} onLabel={pickLabel} />
      <BinsNav active={place} counts={{ archive: counts.archive, trash: counts.trash }} onPlace={goPlace} />
      {/* The drawer (phones): Lock now at its foot, as the header has no room for it. */}
      {!withNew && (
        <div className="mt-4 border-t pt-4">
          <Button variant="ghost" className="w-full justify-start gap-2.5 px-2" onClick={() => (setDrawerOpen(false), transition(lock))}>
            <Lock /> {t('nb.lockNow')}
          </Button>
        </div>
      )}
    </>
  )
  /** The menu button: the sidebar on wide screens, the drawer on narrower ones. */
  const toggleNav = () => {
    if (window.matchMedia('(min-width: 1024px)').matches) setSidebar(!sidebar)
    else setDrawerOpen(true)
  }

  // The sidebar sits just below the sticky header, which changes height on phones and with the safe area.
  useEffect(() => {
    const el = headerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setHeaderHeight(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /** Delete everything in the trash forever, after asking. Images only those notes used go too. */
  const emptyTrash = async () => {
    if (!trashed.length) return
    const message = trashed.length === 1 ? t('nb.emptyTrashConfirmOne') : t('nb.emptyTrashConfirm', { n: trashed.length })
    const confirmLabel = trashed.length === 1 ? t('nb.deleteOneForever') : t('nb.deleteManyForever', { n: trashed.length })
    if (!(await confirm({ title: t('nb.emptyTrashTitle'), message, confirmLabel, destructive: true }))) return
    const gone = new Set(trashed.map((n) => n.id))
    setEditing((e) => (e && gone.has(e.id) ? null : e))
    // Each note's images go once the server confirms its delete and no remaining note uses them.
    for (const n of trashed) await destroy(n.id, { blobs: itemBlobIds(n) })
    // Deleted categories wait in the trash unseen; they go with it.
    for (const c of store.items.filter((x) => x.trashedAt && isCategory(x))) await destroy(c.id)
    toast(t('nb.trashEmptied'))
  }

  useEffect(() => {
    if (!focusId) return
    const timer = window.setTimeout(() => setFocusId(null), 700)
    return () => window.clearTimeout(timer)
  }, [focusId])

  const closeEditor = (n: Note) => {
    // Promote the card before the old state is captured, then close.
    flushSync(() => setFocusId(n.id))
    transition(() => setEditing(null))
    if (isEmptyNote(n) && n.version === 0) return discard(n.id)
    if (n.trashedAt && !n.archived)
      toast(t('nb.movedToTrash'), {
        action: { label: t('common.undo'), onClick: () => transition(() => update(n.id, { trashedAt: null }, { immediate: true })) },
      })
    flush(n.id)
  }

  /** The newest text in the editor, kept outside it so a failure inside it can't lose it. */
  const editorDraft = useRef<Note | null>(null)
  /** What was typed in the open note is sent (or, for an empty new one, dropped) before the editor shows something else. */
  const sendDraft = () => {
    const d = editing ? (editorDraft.current ?? editing) : null
    if (d) (isEmptyNote(d) && d.version === 0 ? discard(d.id) : flush(d.id))
  }
  /** Show another note in the editor: what was typed in the one it replaces is sent first. */
  const switchNote = (n: Note) => {
    sendDraft()
    transition(() => setEditing(n), 'none')
  }
  /**
   * The editor failed while rendering (EditorBoundary): keep what was typed, close it, and offer to open
   * the note again. A new note that was never saved is saved now, unless it's empty.
   */
  const editorCrashed = () => {
    const d = editorDraft.current
    editorDraft.current = null
    setEditing(null)
    if (!d) return
    if (!readOnly && !isEmptyNote(d)) {
      upsert(d)
      flush(d.id)
    }
    toast.error(t('ed.crashed'), {
      duration: 10000,
      action: { label: t('ed.reopen'), onClick: () => setEditing(byIdRef.current.get(d.id) ?? d) },
    })
  }

  const go = (v: View) => {
    if (sameView(v, view)) return
    setSelected(null)
    transition(() => setView(v))
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }

  // ------------------------------------------------------------ the address (src/lib/router.ts)

  // Where the board is, as an address. Nothing typed or chosen inside Protected goes into the
  // browser's history: no search, label or folder there.
  const routeNotebook = inProtected ? PROTECTED_SEGMENT : spaceId && spaceId !== PROTECTED ? spaceId : null
  const route: Route = {
    notebook: routeNotebook,
    place: view.kind === 'label' ? 'notes' : view.kind === 'images' ? 'media' : view.kind,
    ...(!inProtected && view.kind === 'label' && { label: view.label }),
    ...(!inProtected && scope.kind === 'category' && { category: scope.id }),
    ...(!inProtected && scope.kind === 'none' && { category: 'none' }),
    ...(!inProtected && query.trim() && { query }),
    ...(view.kind === 'images' && mediaTab === 'files' && { files: true }),
    ...(view.kind === 'bookmarks' && bmFilter !== 'all' && { filter: bmFilter }),
    ...(!inProtected && filtersOn && { filters }),
    ...(editing && { note: editing.id }),
    ...(settingsOpen && { settings: settingsSection }),
  }
  const routeUrl = BASE.slice(0, -1) + routePath(route)
  const lastRoute = useRef<Route | null>(null)
  /**
   * Keep the address in step with the board. A new place, notebook, folder, label, open note or Settings
   * is a new history entry; typing a search changes the entry you're on. Closing what an entry opened
   * (a note, Settings, the drawer) goes back to the entry below it, so Back doesn't open it again.
   */
  useEffect(() => {
    const hs = history.state as NavState
    const at = here()
    // The phone drawer is an entry of its own at the same address, so Back closes it.
    if (drawerOpen && !hs?.drawer) {
      if (routeUrl !== at) history.replaceState(hs, '', routeUrl)
      lastRoute.current = route
      return history.pushState({ drawer: true, under: routeUrl }, '', routeUrl)
    }
    if (!drawerOpen && hs?.drawer) {
      lastRoute.current = route
      // Closed by itself: back to the entry below. Closed by choosing a place: that place takes its entry.
      if (routeUrl === hs.under) return history.back()
      return history.replaceState({ under: hs.under }, '', routeUrl)
    }
    const from = lastRoute.current
    lastRoute.current = route
    if (routeUrl === at) return
    const mode = historyMode(from, route)
    const closing = !!from && ((!!from.settings && !route.settings) || (!!from.note && !route.note && !route.settings))
    if ((closing || mode === 'push') && hs?.under === routeUrl) return history.back()
    if (closing || mode !== 'push') return history.replaceState(hs, '', routeUrl)
    history.pushState({ under: at }, '', routeUrl)
  }, [routeUrl, drawerOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  // An address that isn't the app's (a typo, an old link) shows Notes, and says so.
  useEffect(() => {
    if (!initialRoute && stripBase(location.pathname, BASE) !== '/') toast(t('route.unknown'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // The tab's title: the place, never a note's title or a label's name.
  const titlePlace = { notes: t('nb.notes'), label: t('nb.notes'), bookmarks: t('bm.view'), reminders: t('rem.view'), images: t('nb.images'), archive: t('nb.archive'), trash: t('nb.trash') }[view.kind]
  useEffect(() => {
    document.title = pageTitle(settingsOpen ? t('set.title') : titlePlace)
    return () => void (document.title = 'NoteFlare')
  }, [titlePlace, settingsOpen, t])

  /**
   * Back and Forward: show what the entry's address says. Closing the editor this way keeps its newest
   * text (editorDraft). Protected asks who you are before showing anything.
   */
  const popRef = useRef<() => void>(() => {})
  popRef.current = () => {
    const hs = history.state as NavState
    if (drawerOpen && !hs?.drawer) setDrawerOpen(false)
    const r = parseRoute(stripBase(location.pathname, BASE), location.search) ?? { notebook: null, place: 'notes' }
    lastRoute.current = r
    if (r.settings) {
      setSettingsSection(r.settings)
      return setSettingsOpen(true)
    }
    setSettingsOpen(false)
    const nb = r.notebook === PROTECTED_SEGMENT ? PROTECTED : r.notebook
    if (nb !== notebookId) {
      if (nb === PROTECTED && !prot.isOpen) {
        pendingRoute.current = r
        return setUnlockOpen(true)
      }
      if (inProtected) prot.lock()
      setSelected(null)
      if (editing) sendDraft()
      setEditing(null)
      setSpaceId(nb)
      applyBoard(r)
      // Back from a note reached through a link in another notebook: that note opens once its notebook's notes are in.
      if (r.note) pendingNote.current = { notebook: nb, id: r.note }
      return
    }
    applyBoard(r)
    if (!r.note) {
      if (editing) closeEditor(editorDraft.current ?? editing)
    } else if (editing?.id !== r.note) {
      const n = store.byId.get(r.note)
      // Back and Forward can move between two notes reached through a link.
      if (n && !isBookmark(n)) (editing ? switchNote(n) : setEditing(n))
    }
  }
  useEffect(() => {
    const onPop = () => popRef.current()
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  /** The place, folder, label, search and tabs an address names. */
  const applyBoard = (r: Route) => {
    setView(viewOf(r))
    setScopeState(scopeOf(r))
    setQuery(r.query ?? '')
    setAppliedQuery(r.query ?? '')
    setBmFilter(r.filter ?? 'all')
    setFiltersState(r.filters ?? NO_FILTERS)
    setMediaTab(r.files ? 'files' : 'images')
  }

  // An address in Protected (opened, reloaded, or reached with Back): ask first, show nothing before.
  const pendingRoute = useRef<Route | null>(initialRoute?.notebook === PROTECTED_SEGMENT ? initialRoute : null)
  useEffect(() => {
    if (pendingRoute.current && protectedAvailable) setUnlockOpen(true)
    else pendingRoute.current = null
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Asked and declined: nothing from Protected stays in the address.
  useEffect(() => {
    if (!unlockOpen && !prot.isOpen) pendingRoute.current = null
  }, [unlockOpen, prot.isOpen])

  // A note named by the address opens once its notebook has loaded; one that's gone says so.
  const pendingNote = useRef<{ notebook: string | null; id: string } | null>(
    initialRoute?.note ? { notebook: initialRoute.notebook === PROTECTED_SEGMENT ? PROTECTED : initialRoute.notebook, id: initialRoute.note } : null,
  )
  useEffect(() => {
    const want = pendingNote.current
    if (!want) return
    // Wait for that notebook's notes: yours, Protected once it's open, or the shared one once it's here.
    if (want.notebook !== notebookId || store.loading || store.decrypting) return
    if (want.notebook && want.notebook !== PROTECTED && !activeSpace) return
    pendingNote.current = null
    const n = store.byId.get(want.id)
    if (n && !isBookmark(n) && !isCategory(n)) setEditing(n)
    else toast(t('route.missingNote'))
  }, [store.loading, store.decrypting, store.byId, notebookId, activeSpace]) // eslint-disable-line react-hooks/exhaustive-deps

  // A folder that's gone (deleted, or never in this notebook): the whole place instead, and say so.
  useEffect(() => {
    if (store.loading || store.decrypting || scope.kind !== 'category' || cats.byId.get(scope.id)) return
    if (spaceId && spaceId !== PROTECTED && !activeSpace) return
    setScopeState({ kind: 'all' })
    toast(t('route.missingFolder'))
  }, [store.loading, store.decrypting, scope, cats, spaceId, activeSpace]) // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------ links between notes (src/lib/noteLinks.ts)

  /** Follow a link to a note: here, in another notebook, or in Protected (which asks who you are first). */
  const openLink = (ref: NoteRef) => {
    if (ref.notebook === routeNotebook) {
      const n = store.byId.get(ref.id)
      if (!n || isBookmark(n) || isCategory(n)) return void toast(t('route.missingNote'))
      if (editing?.id === n.id) return
      return editing ? switchNote(n) : transition(() => setEditing(n), 'none')
    }
    if (ref.notebook === PROTECTED_SEGMENT && !prot.isOpen) {
      if (!protectedAvailable) return void toast(t('route.missingNote'))
      // openProtected opens the note once it's you; declining leaves you where you were.
      pendingRoute.current = { notebook: PROTECTED_SEGMENT, place: 'notes', note: ref.id }
      return setUnlockOpen(true)
    }
    if (ref.notebook && ref.notebook !== PROTECTED_SEGMENT && !shared.spaces.some((v) => v.id === ref.notebook && v.meta))
      return void toast(t('route.missingNotebook'))
    sendDraft()
    // Set before switching: the effect that opens a pending note runs once that notebook's notes are in.
    pendingNote.current = { notebook: ref.notebook, id: ref.id }
    pickNotebook(ref.notebook)
  }
  /** "Create a note titled …" in the picker: saved at once here, in the folder of the note being edited. */
  const createLinked = (title: string, category?: string): Note => {
    const n: Note = { ...emptyNote(), title: title.slice(0, 300), ...(category && { category }) }
    upsert(n, { immediate: true })
    return n
  }
  const editorLinks = useMemo(
    () => ({ notebook: routeNotebook, notes: store.notes, ...(!readOnly && { create: (title: string, category?: string) => createLinkedRef.current(title, category) }) }),
    [routeNotebook, store.notes, readOnly],
  )
  const createLinkedRef = useRef(createLinked)
  createLinkedRef.current = createLinked
  const openLinkRef = useRef(openLink)
  openLinkRef.current = openLink
  const linking = useMemo<NoteLinking>(() => {
    const space = (id: string) => shared.spaces.find((v) => v.id === id)
    const find = (ref: NoteRef): Note | null => {
      const n =
        ref.notebook === null
          ? own.byId.get(ref.id)
          : ref.notebook === PROTECTED_SEGMENT
            ? prot.isOpen
              ? prot.store.byId.get(ref.id)
              : undefined
            : space(ref.notebook)?.snapshot?.notes.get(ref.id)
      return n && isNote(n) ? n : null
    }
    const known = (nb: string | null): boolean | 'no' => {
      if (nb === null) return !own.loading && !own.decrypting
      if (nb === PROTECTED_SEGMENT) return prot.isOpen && !prot.store.loading && !prot.store.decrypting
      const v = space(nb)
      if (!v) return spacesKnown ? 'no' : false
      if (!v.meta) return 'no'
      return !!v.snapshot && !v.snapshot.loading && !v.snapshot.decrypting
    }
    return {
      find,
      state: (ref) => {
        const k = known(ref.notebook)
        if (k === false) return 'unknown'
        if (k === 'no') return 'gone'
        const n = find(ref)
        return !n ? 'gone' : n.trashedAt ? 'trash' : 'ok'
      },
      open: (ref) => openLinkRef.current(ref),
    }
  }, [own.byId, own.loading, own.decrypting, prot.isOpen, prot.store.byId, prot.store.loading, prot.store.decrypting, shared.spaces, spacesKnown])

  // ------------------------------------------------------------ the quick switcher (src/lib/switcher.ts)

  /** Notes opened last: your own and shared notebooks' on this device, Protected's in memory until it locks. */
  const [recent, setRecent] = useState<RecentRef[]>(readRecent)
  const [protectedRecent, setProtectedRecent] = useState<RecentRef[]>([])
  useEffect(() => {
    if (!prot.isOpen) setProtectedRecent([])
  }, [prot.isOpen])
  useEffect(() => {
    // A new note counts once it's saved; one closed empty never does.
    if (!editing || !store.byId.has(editing.id)) return
    const ref = { notebook: routeNotebook, id: editing.id }
    if (inProtected) return setProtectedRecent((list) => withRecent(list, ref))
    rememberRecent(ref)
    setRecent(readRecent())
  }, [editing?.id, !!editing && store.byId.has(editing.id)]) // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * The notebooks it looks in, the open one first. Inside Protected, Protected alone; outside it,
   * never Protected. Built only while the switcher is open.
   */
  const switcherBooks = useMemo<SwitcherBook[]>(() => {
    if (!switcherOpen) return []
    if (inProtected) return [{ id: PROTECTED_SEGMENT, name: t('pr.title'), items: prot.store.items, cats: prot.store.categories }]
    const books: SwitcherBook[] = [{ id: null, name: t('sp.myNotes'), items: own.items, cats: own.categories }]
    for (const v of shared.spaces) {
      if (!v.meta || !v.snapshot) continue
      const items = [...v.snapshot.notes.values()]
      books.push({ id: v.id, name: spaceName(v), items, cats: v.id === activeSpace?.id ? store.categories : buildCategories(items) })
    }
    const open = books.findIndex((b) => b.id === routeNotebook)
    if (open > 0) books.unshift(...books.splice(open, 1))
    return books
  }, [switcherOpen, inProtected, prot.store.items, prot.store.categories, own.items, own.categories, shared.spaces, activeSpace?.id, store.categories, routeNotebook, t])
  const switcherNotebooks = useMemo(
    () => [
      { id: null, name: t('sp.myNotes') },
      ...(protectedAvailable ? [{ id: PROTECTED_SEGMENT, name: t('pr.title') }] : []),
      ...shared.spaces.filter((v) => v.meta).map((v) => ({ id: v.id, name: spaceName(v) })),
    ],
    [shared.spaces, protectedAvailable, t],
  )
  const switcherPlaces = useMemo(
    () => [
      { id: 'notes', name: t('nb.notes') },
      { id: 'bookmarks', name: t('bm.view') },
      ...(showLibrary ? [{ id: 'media', name: t('nb.images') }] : []),
      { id: 'reminders', name: t('rem.view') },
      { id: 'archive', name: t('nb.archive') },
      { id: 'trash', name: t('nb.trash') },
      ...(
        [
          ['general', 'menu.general'],
          ['security', 'menu.security'],
          ...(protectedAvailable && (admin || !peopleManaged) ? [['people', 'people.title'] as const] : []),
          ['data', 'menu.data'],
          ['advanced', 'menu.advanced'],
        ] as const
      ).map(([tab, label]) => ({ id: `settings:${tab}`, name: `${t('set.title')} › ${t(label)}` })),
    ],
    [showLibrary, admin, peopleManaged, protectedAvailable, t],
  )
  const darkNow = theme === 'dark' || (theme === 'system' && typeof document !== 'undefined' && document.documentElement.classList.contains('dark'))
  const switcherCommandList = useMemo(() => {
    const names: Record<CommandId, string> = {
      newNote: t('nb.newNote'),
      newChecklist: t('nb.newChecklist'),
      newBookmark: t('bm.new'),
      templates: t('tpl.title'),
      sync: t('save.syncNow'),
      lock: t('nb.lockNow'),
      theme: darkNow ? t('nb.lightTheme') : t('nb.darkTheme'),
      shortcuts: t('kb.title'),
    }
    return switcherCommands(!readOnly).map((id) => ({ id, name: names[id] }))
  }, [readOnly, darkNow, t])

  /** Where a row goes, as an address in the app (Ctrl/⌘+Enter opens it in a new tab). */
  const switcherHref = (hit: SwitcherHit): string | null => {
    const app = (r: Route) => BASE.slice(0, -1) + routePath(r)
    switch (hit.kind) {
      case 'item':
        return isBookmark(hit.item) ? (hit.item.bookmark?.url ?? null) : BASE.slice(0, -1) + noteHref({ notebook: hit.book.id, id: hit.item.id })
      case 'folder':
        return app({ notebook: hit.book.id, place: 'notes', category: hit.id })
      case 'label':
        return app({ notebook: hit.book.id, place: 'notes', label: hit.label })
      case 'notebook':
        return app({ notebook: hit.id, place: 'notes' })
      case 'place':
        return hit.id.startsWith('settings:')
          ? app({ notebook: null, place: 'notes', settings: hit.id.slice(9) as SettingsSection })
          : app({ notebook: routeNotebook, place: hit.id as Route['place'] })
      case 'command':
        return null
    }
  }

  /** A folder or label in another notebook: shown once that notebook is (pickNotebook starts at its Notes). */
  const pendingBoard = useRef<{ notebook: string | null; scope: Scope; view: View } | null>(null)
  /** A bookmark in another notebook: opened once that notebook's items are in. */
  const pendingBookmark = useRef<{ notebook: string | null; id: string } | null>(null)
  useEffect(() => {
    const want = pendingBoard.current
    if (!want || want.notebook !== routeNotebook) return
    pendingBoard.current = null
    setScopeState(want.scope)
    setView(want.view)
  }, [routeNotebook])
  useEffect(() => {
    const want = pendingBookmark.current
    if (!want || want.notebook !== routeNotebook || store.loading || store.decrypting) return
    pendingBookmark.current = null
    const b = store.byId.get(want.id)
    if (b && isBookmark(b)) setBmDialog({ kind: 'edit', id: want.id })
    else toast(t('route.missingNote'))
  }, [routeNotebook, store.loading, store.decrypting, store.byId]) // eslint-disable-line react-hooks/exhaustive-deps

  /** The open note closes (what was typed is kept) before the board shows something else. */
  const leaveEditor = () => {
    if (editing) closeEditor(editorDraft.current ?? editing)
  }
  /** Show a folder or a label, in this notebook or another. */
  const showBoard = (notebook: string | null, scope: Scope, v: View) => {
    if (notebook !== routeNotebook) {
      sendDraft()
      pendingBoard.current = { notebook, scope, view: v }
      return pickNotebook(notebook)
    }
    leaveEditor()
    setSelected(null)
    transition(() => {
      setScopeState(scope)
      setView(v)
    })
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }

  const pickSwitcher = (hit: SwitcherHit, { newTab, query: typed }: { newTab: boolean; query: string }) => {
    const href = newTab ? switcherHref(hit) : null
    if (href) {
      setSwitcherOpen(false)
      return void window.open(href, '_blank', 'noopener')
    }
    setSwitcherOpen(false)
    switch (hit.kind) {
      case 'item': {
        const { item, book } = hit
        if (isBookmark(item)) {
          if (book.id === routeNotebook) return (leaveEditor(), setBmDialog({ kind: 'edit', id: item.id }))
          sendDraft()
          pendingBookmark.current = { notebook: book.id, id: item.id }
          return pickNotebook(book.id)
        }
        // Found by its text: the note opens with what was typed in its find bar, as from a search.
        if (book.id === routeNotebook && hit.byText && typed.trim()) findSeed.current = { id: item.id, query: typed.trim() }
        return openLink({ notebook: book.id, id: item.id })
      }
      case 'folder':
        return showBoard(hit.book.id, { kind: 'category', id: hit.id }, { kind: 'notes' })
      case 'label':
        return showBoard(hit.book.id, { kind: 'all' }, { kind: 'label', label: hit.label })
      case 'notebook':
        if (hit.id === routeNotebook) return leaveEditor()
        sendDraft()
        return pickNotebook(hit.id)
      case 'place': {
        if (hit.id.startsWith('settings:')) return openSettings(hit.id.slice(9) as SettingsSection)
        leaveEditor()
        if (hit.id === 'bookmarks') setBmFilter('all')
        return go(viewOf({ notebook: routeNotebook, place: hit.id as Route['place'] }))
      }
      case 'command':
        switch (hit.id) {
          case 'newNote':
          case 'newChecklist': {
            // A note where you are (folder, label, archive), as "Take a note…" makes it; from a place
            // that lists no notes, in Notes.
            sendDraft()
            const n = emptyNote()
            const here = view.kind === 'notes' || view.kind === 'label' || view.kind === 'archive'
            if (activeScope.kind === 'category') n.category = activeScope.id
            if (view.kind === 'label') n.labels = [view.label]
            if (view.kind === 'archive') n.archived = true
            if (!here) go({ kind: 'notes' })
            setStartWith(hit.id === 'newChecklist' ? 'checklist' : undefined)
            return transition(() => setEditing(n), 'none')
          }
          case 'templates':
            return setTemplatesOpen(true)
          case 'newBookmark':
            leaveEditor()
            if (view.kind !== 'bookmarks') go({ kind: 'bookmarks' })
            return setBmDialog({ kind: 'new' })
          case 'sync':
            return syncNow()
          case 'lock':
            return transition(lock)
          case 'theme':
            return setTheme(darkNow ? 'light' : 'dark')
          case 'shortcuts':
            return setKeysOpen(true)
        }
    }
  }

  // The search box says what it searches: the place, or the notebook you're in.
  const searchPlaceholder = activeName
    ? t('nb.searchIn', { name: activeName })
    : inProtected
      ? t('nb.searchIn', { name: t('pr.title') })
      : view.kind === 'bookmarks'
        ? t('bm.searchPlaceholder')
        : view.kind === 'images'
          ? t('nb.searchMedia')
          : view.kind === 'archive'
            ? t('nb.searchArchive')
            : view.kind === 'trash'
              ? t('nb.searchTrash')
              : t('nb.searchPlaceholder')

  const showLabelRow = (view.kind === 'notes' || view.kind === 'label') && scopedLabels.length > 0
  /**
   * The page title is where you are, as a breadcrumb: the place, the folder (after its parent), the
   * label ("Notes › Work › #dev"). Choosing a part leaves what's narrower than it.
   */
  const placeTitle = { notes: t('nb.notes'), label: t('nb.notes'), bookmarks: t('bm.view'), reminders: t('rem.view'), images: t('nb.images'), archive: t('nb.archive'), trash: t('nb.trash') }[view.kind]
  const crumbs: { label: string; onClick?: () => void }[] = []
  {
    const labelled = view.kind === 'label'
    const toPlace = () =>
      transition(() => {
        setSelected(null)
        setScopeState({ kind: 'all' })
        if (labelled) setView({ kind: 'notes' })
      })
    const narrowed = activeScope.kind !== 'all' || labelled
    crumbs.push({ label: placeTitle, onClick: narrowed ? toPlace : undefined })
    if (activeScope.kind === 'category') {
      const parent = cats.parentOf(activeScope.id)
      if (parent) crumbs.push({ label: parent.title, onClick: () => setScope({ kind: 'category', id: parent.id }) })
      crumbs.push({ label: cats.byId.get(activeScope.id)?.title ?? '', onClick: labelled ? () => go({ kind: 'notes' }) : undefined })
    } else if (activeScope.kind === 'none') crumbs.push({ label: t('cat.none'), onClick: labelled ? () => go({ kind: 'notes' }) : undefined })
    if (labelled) crumbs.push({ label: `#${view.label}` })
  }
  // Keep the active filter chip in view when the row scrolls sideways (phones, many labels).
  useEffect(() => {
    const nav = navRef.current
    const active = nav?.querySelector<HTMLElement>('[aria-current]')
    if (!nav || !active) return
    const left = active.offsetLeft - nav.clientWidth / 2 + active.offsetWidth / 2
    nav.scrollTo({ left, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [view])

  // Fade the edges of the filter row only where there is more to scroll to.
  const [edges, setEdges] = useState({ start: false, end: false })
  useEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const update = () =>
      setEdges({ start: nav.scrollLeft > 4, end: nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4 })
    update()
    nav.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(nav)
    return () => (nav.removeEventListener('scroll', update), ro.disconnect())
  }, [labels.length, showLabelRow])

  const isNewDraft = !!editing && editing.version === 0 && !store.byId.has(editing.id)

  // Phones: the New note button folds to its icon while you scroll down, so it covers less of the cards,
  // and opens out again when you scroll up or reach the top.
  const [fabCompact, setFabCompact] = useState(false)
  useEffect(() => {
    let last = window.scrollY
    let frame = 0
    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const y = window.scrollY
        if (Math.abs(y - last) < 12) return
        setFabCompact(y > last && y > 120)
        last = y
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [])

  // Touch screens: pull down on the board, at its top, to sync (M-16). Not while selecting or with the
  // editor, a dialog or the drawer open (the hook also checks the page for any open dialog or menu).
  const pull = usePullToSync(!selecting && !editing && !drawerOpen && !settingsOpen && !unlockOpen, syncNow)

  // Import starts from Settings → Your data: each choice opens a file picker, and Settings closes for the import.
  const importItems = (
    <>
      <DropdownMenuItem onSelect={() => (setSettingsOpen(false), importer.current?.pickFolder())}>
        <FolderUp /> {t('nb.importFolder')}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => (setSettingsOpen(false), importer.current?.pickFolderAsCategories())}>
        <FolderTree /> {t('nb.importFolderCategories')}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => (setSettingsOpen(false), importer.current?.pickFiles())}>
        <FileUp /> {t('nb.importFiles')}
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          setSettingsOpen(false)
          toast(t('imp.keepHint'))
          importer.current?.pickFolder()
        }}
      >
        <StickyNote /> {t('nb.importKeep')}
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          setSettingsOpen(false)
          toast(t('imp.otherHint'))
          importer.current?.pickFiles()
        }}
      >
        <FileInput /> {t('nb.importOther')}
      </DropdownMenuItem>
    </>
  )
  const openSettings = (section: SettingsSection = 'general') => {
    setSettingsSection(section)
    setSettingsOpen(true)
  }
  // The demo has no server for tokens, keys or links, and its passphrase is fixed (shown in the banner).
  const demo = import.meta.env.VITE_DEMO === '1'
  const settingsActions = {
    passkeys: passkeySupport ? () => setPkOpen(true) : undefined,
    changePassphrase: demo ? undefined : () => setPwOpen(true),
    recoveryCode: demo ? undefined : () => setRcOpen(true),
    authenticator: demo ? undefined : () => setTotpOpen(true),
    browsers: demo ? undefined : () => setBrowsersOpen(true),
    identity: demo ? undefined : () => setKeyOpen(true),
    backup: () => (flush(), own.flush(), setBackupOpen(true)),
    storage: attachments && !demo ? () => setStorageOpen(true) : undefined,
    sharedLinks: demo ? undefined : () => setLinksOpen(true),
    apiTokens: demo ? undefined : () => setIntOpen(true),
    install: canInstall || needsIosHelp ? () => (canInstall ? void install() : setIosHelpOpen(true)) : undefined,
    about: () => openAbout('updates'),
  }
  // After first setup, "Get started" sits at the top of Notes until each step is done or it's dismissed.
  // A passkey has its own card (PasskeyPrompt), above the list.
  const installable = (canInstall || needsIosHelp) && !isStandalone()
  const onboarding = useOnboarding(['import', 'backup', ...(installable ? (['install'] as const) : []), ...(shared.manager ? (['family'] as const) : [])])
  const { complete: completeStep } = onboarding
  const passkeyPending = usePasskeyPrompt()
  useEffect(() => {
    if (passkeys.length && passkeyPending) closePasskeyPrompt()
  }, [passkeys.length, passkeyPending])
  const showPasskeyPrompt = passkeyPending && passkeySupport && !passkeys.length && isOwn && view.kind === 'notes' && !appliedQuery.trim() && !selecting && !store.loading
  const startStep = (step: OnboardingStep) => {
    if (step === 'passkey') return setPkOpen(true)
    if (step === 'import') return openSettings('data')
    if (step === 'install') {
      completeStep('install')
      return canInstall ? void install() : setIosHelpOpen(true)
    }
    if (step === 'family') return setSpaceDialog({ kind: 'new' })
    settingsActions.backup()
  }
  // Ticks itself: you're in a shared notebook, or running the installed app.
  useEffect(() => {
    if (shared.spaces.length) completeStep('family')
  }, [shared.spaces.length, completeStep])
  useEffect(() => {
    if (isStandalone()) completeStep('install')
  }, [completeStep])
  const showStart = !!onboarding.steps && isOwn && view.kind === 'notes' && !appliedQuery.trim() && !selecting && !store.loading

  // The notebooks picked notes can move to, as menu items: in the selection bar's Move menu, or its More on phones.
  const moveTargetItems = targetList.map((target) => (
    <DropdownMenuItem key={target.id ?? 'own'} onSelect={() => void moveSelectedTo(target.id)}>
      {target.id === PROTECTED ? <Lock /> : target.id ? <SpaceIcon color={'color' in target ? target.color : undefined} className="size-5 [&_svg]:size-3" /> : <StickyNote />}
      <span className="truncate">{target.name}</span>
    </DropdownMenuItem>
  ))

  // Wide screens show or hide the sidebar; narrower ones open it as a drawer. The button says which.
  const wide = useMediaQuery('(min-width: 1024px)')
  // Phones get a selection bar of labelled buttons and More (M-08).
  const phone = useMediaQuery(PHONE_QUERY)
  // The bottom tab bar (M-09): a phone held upright, except while selecting, when the selection bar takes its place.
  const tabBar = useMediaQuery(TABBAR_QUERY) && !selecting
  const navLabel = wide ? (sidebar ? t('nav.hideSidebar') : t('nav.showSidebar')) : t('nav.menu')
  // The list view's column names, once above its first section; Title and Edited sort where there's a Sort menu.
  const listHeader =
    layout === 'list' ? (
      <ListHeader sort={sort} onSort={viewSortPlace ? (next) => setSort(viewSortPlace, next) : undefined} selecting={selecting} trash={view.kind === 'trash'} />
    ) : undefined

  return (
    <AttachmentsContext.Provider value={attachmentsState}>
    <NoteLinksContext.Provider value={linking}>
    <IdentityContext.Provider value={identity}>
    <FileShareContext.Provider value={canShareFiles ? shareFileByLink : null}>
    <SpaceBoardContext.Provider value={spaceBoard}>
    <NoteMoveContext.Provider value={noteMove}>
    <ProtectedBoardContext.Provider value={inProtected}>
    <TooltipProvider delayDuration={400}>
    <div className="min-h-dvh">
      {/* Clear of the notch on a phone on its side (M-03): the edges keep at least the safe-area insets. */}
      <header ref={headerRef} className="sticky top-0 z-30 border-b bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-md" style={{ viewTransitionName: 'site-header' }}>
        <PullIndicator distance={pull.distance} syncing={pull.syncing} />
        <div className="mx-auto flex h-16 max-w-[120rem] items-center gap-3 phone:gap-2 pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] desk:pr-[max(1.5rem,env(safe-area-inset-right))] desk:pl-[max(1.5rem,env(safe-area-inset-left))]">
          <Tooltip label={navLabel}>
            <Button
              variant="ghost"
              size="icon"
              className="-mr-1.5 shrink-0"
              aria-label={navLabel}
              aria-expanded={wide ? sidebar : drawerOpen}
              onClick={toggleNav}
            >
              {wide ? sidebar ? <PanelLeftClose /> : <PanelLeftOpen /> : <Menu />}
            </Button>
          </Tooltip>
          <a
            href={import.meta.env.BASE_URL}
            // Phones: the drawer shows the logo; the search box gets the room.
            className="flex shrink-0 items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring phone:hidden"
            aria-label="NoteFlare"
            onClick={(e) => {
              // Home, without reloading: a reload would drop the key and lock the notebook.
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
              e.preventDefault()
              setQuery('')
              if (!isOwn) pickNotebook(null)
              go({ kind: 'notes' })
              window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
            }}
          >
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-8" />
            <span className="text-lg font-semibold tracking-tight phone:hidden">NoteFlare</span>
          </a>

          <label className="relative mx-auto flex max-w-xl flex-1 items-center">
            <span className="sr-only">{searchPlaceholder}</span>
            <Search className="pointer-events-none absolute left-3.5 size-4 text-muted-foreground" />
            <input
              ref={searchRef}
              type="search"
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && (setQuery(''), e.currentTarget.blur())}
              placeholder={searchPlaceholder}
              // The field's edge is --input, 3:1 against the header in both themes (scripts/contrast.mjs).
              className={cn(
                'h-10 w-full rounded-full border border-input bg-surface pr-3 [@media(pointer:coarse)]:h-11 pl-10 phone:pl-9 text-sm text-ellipsis outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground focus:border-ring focus:shadow-[0_0_0_1px_var(--ring)] [&::-webkit-search-cancel-button]:hidden',
                // Room for the key hints (shown only where there's a mouse or trackpad): "/", and from xl "Go to Ctrl K".
                // Room for the clear button only when there's something to clear, so the placeholder fits a phone (M-20).
                query && 'pr-9 [@media(pointer:coarse)]:pr-11',
                !query && 'md:[@media(any-pointer:fine)]:pr-10 xl:[@media(any-pointer:fine)]:pr-36',
              )}
            />
            {query ? (
              <button type="button" aria-label={t('nb.clearSearch')} className="absolute right-2.5 rounded-full p-1 text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:right-0 [@media(pointer:coarse)]:grid [@media(pointer:coarse)]:size-11 [@media(pointer:coarse)]:place-items-center" onClick={() => setQuery('')}>
                <X className="size-4" />
              </button>
            ) : (
              // "/" searches here. Ctrl/⌘+K is something else, the quick switcher, so it says so ("Go to"), and only
              // where the field has room for both (xl). Not on touch-only screens, which have no keys to press (M-19).
              <span className="pointer-events-none absolute right-3 flex items-center gap-1 phone:hidden touch-only:hidden" aria-hidden>
                <kbd className="rounded border px-1.5 font-mono text-[11px] text-muted-foreground">/</kbd>
                <span className="ml-2 hidden items-center gap-1 text-[11px] text-muted-foreground xl:flex">
                  {t('qs.title')}
                  <kbd className="rounded border px-1.5 font-mono">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
                </span>
              </span>
            )}
          </label>

          <div className="flex items-center gap-0.5">
            <SaveIndicator status={status} onSignIn={signInAgain} onSync={syncNow} />
            <Tooltip label={t('nb.lockNow')}>
              <Button variant="ghost" size="icon" aria-label={t('nb.lockNow')} className="phone:hidden" onClick={() => transition(lock)}>
                <Lock />
              </Button>
            </Tooltip>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('nb.account')}
                  className="relative rounded-full"
                >
                  <span className="grid size-8 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
                    {email?.[0]?.toUpperCase()}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-[calc(var(--radix-dropdown-menu-content-available-height)-0.5rem)] w-64 overflow-y-auto">
                <DropdownMenuLabel className="truncate">{email}</DropdownMenuLabel>
                {/* The sync state in words: on a phone the header only has room for its icon. */}
                <DropdownMenuItem onSelect={syncNow} className="text-xs text-muted-foreground">
                  <RefreshCw /> <span className="truncate">{syncLabel}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => openSettings(updates.updateAvailable ? 'advanced' : 'general')}>
                  <Settings /> {t('set.title')}
                </DropdownMenuItem>
                {/* The theme's quick switch lives here, not in the header (HDR-01); Settings → General has all three. */}
                <DropdownMenuItem onSelect={() => setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark')}>
                  <Sun className="hidden dark:block" />
                  <Moon className="dark:hidden" /> {theme === 'dark' || (theme === 'system' && document.documentElement.classList.contains('dark')) ? t('nb.lightTheme') : t('nb.darkTheme')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setKeysOpen(true)}>
                  <Keyboard /> {t('kb.title')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => transition(lock)}>
                  <Lock /> {t('nb.lockNow')}
                </DropdownMenuItem>
                {!demo && (
                  <DropdownMenuItem onSelect={() => void handleSignOut()}>
                    <LogOut /> {t('nb.signOut')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

      </header>

      <div className="mx-auto flex max-w-[120rem] gap-8 pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] desk:pr-[max(1.5rem,env(safe-area-inset-right))] desk:pl-[max(1.5rem,env(safe-area-inset-left))]">
      {sidebar && wide && <ResizableSidebar top={headerHeight}>{sidebarContent(true)}</ResizableSidebar>}
      <NavDrawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        {sidebarContent(false)}
      </NavDrawer>
      {/* Room at the bottom so the last card scrolls clear of the New note button, and of the selection bar (two rows on phones). */}
      <main id="main" tabIndex={-1} data-toast-board className={cn("min-w-0 flex-1 pt-6 pb-[calc(8.5rem+env(safe-area-inset-bottom))] outline-none lg:pb-16", selecting && phone && "pb-[calc(10.5rem+env(safe-area-inset-bottom))]", tabBar && "pb-[calc(11.75rem+env(safe-area-inset-bottom))]")}>
        {/* The rows above the notes line up with them: centred like the list, or the bookmarks, on wide screens. */}
        <div className={cn(view.kind === 'bookmarks' ? 'mx-auto max-w-3xl' : layout === 'list' && view.kind !== 'images' && cn('mx-auto', LIST_WIDTH))}>
        {activeSpace && (
          <SpaceBanner
            space={activeSpace}
            me={email ?? ''}
            onPeople={() => setMembersOf(activeSpace.id)}
            onRename={activeSpace.meta && !readOnly ? () => renameSpace(activeSpace.id) : undefined}
            onExit={() => leaveSpace(activeSpace.id)}
          />
        )}
        {inProtected && <ProtectedBanner onLock={() => pickNotebook(null)} />}
        <RejectedChanges
          rejected={status.rejected}
          notes={store.byId}
          onOpen={open}
          onRetry={() => void store.retryRejected()}
          onUndo={(id) => void store.discardRejected(id)}
        />
        <div className="mb-4 flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1">
          <PageTitle as={activeSpace || inProtected ? 'h2' : 'h1'} crumbs={crumbs} />
          {(() => {
            const canSelect = !selecting && !readOnly && view.kind !== 'trash' && view.kind !== 'images' && !store.loading && (view.kind === 'bookmarks' ? bookmarksShown.length > 0 : visible.length > 0)
            // The notes layout switch sits with what it changes (HDR-01): Notes, labels, Reminders, Archive and Trash.
            const canLayout = !selecting && view.kind !== 'bookmarks' && view.kind !== 'images' && !store.loading && visible.length > 0
            // Sort and Filter sit beside it (Bookmarks has its own, in its toolbar); Filter stays while filters hide everything.
            const canFilter = !selecting && filterable(view.kind) && !store.loading && (visible.length > 0 || filtersOn)
            const canSort = canFilter && !!viewSortPlace
            if (!canSelect && !canLayout && !canFilter) return null
            return (
            <div className="ml-auto flex flex-wrap justify-end gap-1">
              {canSort && <SortMenu sort={sort} onSort={(next) => setSort(viewSortPlace!, next)} />}
              {canFilter && <FilterMenu filters={filters} onFilters={setFilters} labels={view.kind !== 'label'} />}
              {canSelect && view.kind === 'label' && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm" className="text-muted-foreground">
                      <Tag /> {t('labels.edit')}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setRenaming(view.label)}>
                      <Pencil /> {t('labels.rename')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => deleteLabel(view.label)}>
                      <Trash2 /> {t('labels.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {canLayout && (
                <Tooltip label={layout === 'grid' ? t('nb.layoutList') : t('nb.layoutGrid')}>
                  <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={layout === 'grid' ? t('nb.layoutList') : t('nb.layoutGrid')} onClick={() => setLayout(layout === 'grid' ? 'list' : 'grid')}>
                    {layout === 'grid' ? <Rows3 /> : <LayoutGrid />}
                  </Button>
                </Tooltip>
              )}
              {canSelect && (
                <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setSelected(new Set())}>
                  <SquareCheckBig /> {t('nb.select')}
                </Button>
              )}
            </div>
            )
          })()}
        </div>
        {/* Wide screens: write from here, not from a floating button over the notes (FAB-01, BM-01). */}
        {!readOnly && !selecting && !store.loading && (view.kind === 'notes' || view.kind === 'label' || view.kind === 'bookmarks') && (
          <div className="mb-6 hidden lg:block">
            <div className={cn('mx-auto flex max-w-2xl items-center gap-1 rounded-surface border bg-surface p-1.5 shadow-card', view.kind === 'bookmarks' ? 'max-w-3xl' : layout === 'list' && LIST_WIDTH)}>
              <button type="button" aria-keyshortcuts="c" className="min-w-0 flex-1 rounded-lg px-3 py-2 text-left text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => newNote()}>
                {view.kind === 'bookmarks' ? t('bm.addLinkBar') : t('nb.takeNote')}
              </button>
              {view.kind !== 'bookmarks' && (
                <>
                  <Tooltip label={t('nb.newChecklist')}>
                    <Button variant="ghost" size="icon" aria-label={t('nb.newChecklist')} onClick={() => newNote(undefined, 'checklist')}>
                      <SquareCheckBig />
                    </Button>
                  </Tooltip>
                  {attachments && (
                    <Tooltip label={t('nb.newWithImage')}>
                      <Button variant="ghost" size="icon" aria-label={t('nb.newWithImage')} onClick={() => newNote(undefined, 'attach')}>
                        <ImagePlus />
                      </Button>
                    </Tooltip>
                  )}
                  <Tooltip label={t('tpl.fromTemplate')}>
                    <Button variant="ghost" size="icon" aria-label={t('tpl.fromTemplate')} aria-haspopup="dialog" onClick={() => setTemplatesOpen(true)}>
                      <LayoutTemplate />
                    </Button>
                  </Tooltip>
                </>
              )}
            </div>
          </div>
        )}
        {/* Labels filter Notes, under the page title; they scroll sideways. Places, notebooks and folders are in the sidebar. */}
        {showLabelRow && !wide && (
          <nav aria-label={t('nb.filters')} className="mb-5 flex">
            <div
              ref={navRef}
              className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
              style={{
                maskImage: `linear-gradient(to right, ${edges.start ? 'transparent, black 2.5rem' : 'black, black'}, ${edges.end ? 'black calc(100% - 2.5rem), transparent' : 'black, black'})`,
              }}
            >
              <ul className="flex w-max gap-2">
                {scopedLabels.map((l) => {
                  const on = view.kind === 'label' && view.label === l
                  return (
                    <Chip key={l} active={on} onClick={() => pickLabel(on ? null : l)} title={on ? t('nav.clearLabel', { l }) : l}>
                      <span className="flex max-w-[14rem] items-center gap-1">
                        <span className="truncate">#{l}</span>
                        {on && <X aria-hidden className="size-3.5 shrink-0" />}
                      </span>
                    </Chip>
                  )
                })}
              </ul>
            </div>
          </nav>
        )}
        {filtersOn && !selecting && <FilterChips filters={filters} onFilters={setFilters} />}
        {showPasskeyPrompt && <PasskeyPrompt onSetUp={() => setPkOpen(true)} onNotNow={() => closePasskeyPrompt()} />}
        {!readOnly && (view.kind === 'notes' || view.kind === 'reminders') && (
          <OverdueReminders
            notes={reminderNotes}
            onOpen={openReminder}
            canChange={(n) => own.byId.has(n.id) || (!readOnly && store.byId.has(n.id))}
            onReschedule={(n, at) => (own.byId.has(n.id) ? own : store).update(n.id, reminderPatch(at, n))}
          />
        )}
        {showStart && <GettingStarted steps={onboarding.steps!} onStep={startStep} onDismiss={onboarding.dismiss} />}
        {view.kind === 'trash' && visible.length > 0 && !readOnly && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p className="text-sm text-muted-foreground">{t('nb.trashNotice')}</p>
            <Button variant="outline" size="sm" onClick={() => void emptyTrash()}>
              <Trash2 /> {t('nb.emptyTrashButton')}
            </Button>
          </div>
        )}
        {/* The first notes show at once; the rest are still being decrypted. */}
        {store.decrypting && (
          <p role="status" className="mb-4 px-1 text-sm text-muted-foreground tabular-nums">
            {t('nb.decryptingProgress', { done: store.decrypting.done, total: store.decrypting.total })}
          </p>
        )}
        {appliedQuery.trim() && visible.length > 0 && (
          <p key={visible.length} role="status" className="mb-5 px-1 text-sm text-muted-foreground animate-in fade-in-0 duration-200">
            {visible.length === 1 ? t('nb.resultOne') : t('nb.results', { n: visible.length })}
          </p>
        )}
        {narrowedBy.length > 0 && view.kind !== 'bookmarks' && view.kind !== 'images' && (
          <p className="-mt-3 mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-sm text-muted-foreground">
            <span>{t('search.onlyIn', { scope: narrowedBy.join(' › '), book: notebookName(notebookId) })}</span>
            <button
              type="button"
              className="font-medium text-link underline-offset-4 hover:underline"
              onClick={() => {
                setScope({ kind: 'all' })
                if (view.kind === 'label') go({ kind: 'notes' })
              }}
            >
              {t('search.everywhere', { book: notebookName(notebookId), n: widerHits })}
            </button>
          </p>
        )}
        </div>

        {/* A title sort can't be known until every note is decrypted: the board waits for all of them. */}
        {store.loading ||
        (store.decrypting &&
          (view.kind === 'bookmarks' ? sortFor('bookmarks') === 'title' : view.kind !== 'images' && (!visible.length || sort === 'title'))) ? (
          <Skeleton label={t('nb.decryptingNotes')} />
        ) : view.kind === 'bookmarks' ? (
          <Bookmarks
            bookmarks={scopedBookmarks}
            categories={cats}
            scopeId={activeScope.kind === 'category' ? activeScope.id : undefined}
            query={appliedQuery}
            onAdd={() => setBmDialog({ kind: 'new' })}
            onEdit={(id) => setBmDialog({ kind: 'edit', id })}
            onChange={(id, patch) => update(id, patch, { immediate: true })}
            onTrash={(id) => moveWithUndo(id, { trashedAt: Date.now() }, t('bm.trashed'), { trashedAt: null })}
            onCapture={() => setCaptureOpen(true)}
            onShown={setBookmarksShown}
            onClearSearch={() => setQuery('')}
            filter={bmFilter}
            onFilter={setBmFilter}
            sort={sortFor('bookmarks')}
            onSort={(next) => setSort('bookmarks', next)}
            onReorder={readOnly ? undefined : sortFor('bookmarks') !== 'manual' ? () => sortedHint.current('bookmarks') : reorderBookmark}
            onMove={readOnly ? undefined : (id, delta) => {
              if (sortFor('bookmarks') !== 'manual') return sortedHint.current('bookmarks')
              const target = neighbourId(bookmarksShown, id, delta)
              if (target) reorderBookmark(id, target)
            }}
            selection={selecting ? { selected: selected!, onSelect: toggleSelected } : undefined}
            onPick={readOnly ? undefined : toggleSelected}
          />
        ) : view.kind === 'images' ? (
          <ImageLibrary library={library} query={appliedQuery} onOpenNote={openFromLibrary} tab={mediaTab} onTab={setMediaTab} />
        ) : hiddenByFilters ? (
          <FilteredEmpty filters={filters} onClear={() => setFilters(NO_FILTERS)} />
        ) : !visible.length ? (
          <Empty
            view={view}
            query={appliedQuery}
            onNew={() => newNote()}
            onCreateTitled={view.kind === 'trash' || view.kind === 'reminders' ? undefined : () => newNote(appliedQuery.trim())}
            onClearSearch={() => setQuery('')}
            space={inProtected ? t('pr.empty') : activeName && t('sp.emptyNotes', { name: activeName })}
            readOnly={readOnly}
            archiveHits={archiveHits}
            onShowArchive={() => showGroup('archive')}
          />
        ) : (
          // "Skip to notes" lands here, so the next Tab is the first card.
          <div id="board" tabIndex={-1} className="outline-none" {...boardDrop}>
            {/* The sections and labels follow the notes as they are; the cards, a note being dragged (`shown`). */}
            {layout === 'grid' && pinned.length > 0 && pinned.length <= MERGE_PINNED ? (
              // A short pinned row doesn't take a row of its own: one masonry, the labels inside it.
              <section className="mb-8" aria-label={`${t('nb.pinned')}, ${t('nb.others')}`}>
                <Masonry data-reorder="pinned">
                  <h2 data-section="pinned" className="board-label px-1 text-sm font-medium text-muted-foreground">{t('nb.pinned')}</h2>
                  {shown.pinned.map((n, i) => (
                    <NoteCard key={n.id} {...cardProps(n, i, board, cardHandlers)} />
                  ))}
                  {others.length > 0 && <h2 data-section="others" className="board-label px-1 pt-2 text-sm font-medium text-muted-foreground">{t('nb.others')}</h2>}
                  {shown.others.map((n, i) => (
                    <NoteCard key={n.id} {...cardProps(n, shown.pinned.length + i, board, cardHandlers)} />
                  ))}
                </Masonry>
              </section>
            ) : (
              <>
                {pinned.length > 0 && (
                  <Section label={t('nb.pinned')} layout={layout} count={shown.pinned.length} reorder="pinned" header={listHeader}>
                    {shown.pinned.map((n, i) => (
                      <NoteCard key={n.id} {...cardProps(n, i, board, cardHandlers)} />
                    ))}
                  </Section>
                )}
                {others.length > 0 && (
                  <Section label={pinned.length ? t('nb.others') : undefined} hidden={t('nb.notes')} layout={layout} count={shown.others.length} reorder="others" header={pinned.length ? undefined : listHeader}>
                    {shown.others.map((n, i) => (
                      <NoteCard key={n.id} {...cardProps(n, shown.pinned.length + i, board, cardHandlers)} />
                    ))}
                  </Section>
                )}
              </>
            )}
          </div>
        )}
        {!store.loading &&
          searchGroups.map((g) => (
            <section key={g.place} className={cn('mb-8', layout === 'list' && cn('@container mx-auto', LIST_WIDTH))} aria-label={t(GROUP_LABEL[g.place], { n: g.items.length })}>
              <h2 className="mb-3 px-1">
                <button type="button" className="text-sm font-medium text-link underline-offset-4 hover:underline" onClick={() => showGroup(g.place)}>
                  {t(GROUP_LABEL[g.place], { n: g.items.length })} →
                </button>
              </h2>
              {g.place === 'bookmarks' ? (
                <ul className="grid gap-1">
                  {g.items.slice(0, GROUP_MAX).map((b) => (
                    <li key={b.id}>
                      <button type="button" className="flex w-full min-w-0 items-baseline gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent" onClick={() => setBmDialog({ kind: 'edit', id: b.id })}>
                        <span className="truncate text-sm font-medium">{b.title || b.bookmark?.url}</span>
                        <span className="shrink-0 truncate text-xs text-muted-foreground">{b.bookmark?.siteName || (b.bookmark?.url ? hostOf(b.bookmark.url) : '')}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <Board layout={layout}>
                  {g.items.slice(0, GROUP_MAX).map((n, i) => (
                    <NoteCard key={n.id} {...cardProps(n, MAX_REVEAL + i, board, cardHandlers)} />
                  ))}
                </Board>
              )}
            </section>
          ))}
        {!store.loading && otherHits.length > 0 && (
          <section className="mb-8" aria-labelledby="all-books">
            <h2 id="all-books" className="mb-3 px-1">
              <button type="button" aria-expanded={allBooks} className="text-sm font-medium text-link underline-offset-4 hover:underline" onClick={() => setAllBooks((v) => !v)}>
                {t('search.allNotebooks', { n: otherHits.length })} {allBooks ? '↑' : '→'}
              </button>
            </h2>
            {allBooks && (
              <ul className="grid gap-1">
                {otherHits.slice(0, 50).map(({ note: n, book }) => (
                  <li key={n.id}>
                    <button type="button" className="flex w-full min-w-0 items-baseline gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent" onClick={() => {
                        findSeed.current = query.trim() ? { id: n.id, query: query.trim() } : null
                        openReminder(n.id)
                      }}
                    >
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{book}</span>
                      <span className="truncate text-sm font-medium">{cardName(n, t('card.untitled'))}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>
      </div>

      {selecting && (
        <div
          role="toolbar"
          aria-label={t('nb.selectionBar')}
          data-toast-clear
          // Phones: two rows, the count and Select all above five labelled buttons (M-08), from 360px up.
          className="fixed right-[env(safe-area-inset-right)] bottom-[calc(1.25rem+env(safe-area-inset-bottom))] left-[env(safe-area-inset-left)] z-30 mx-auto flex w-fit max-w-[calc(100%-1.5rem-env(safe-area-inset-left)-env(safe-area-inset-right))] flex-wrap items-center gap-1 rounded-surface border bg-surface/95 p-1.5 shadow-raised backdrop-blur-md animate-in fade-in-0 slide-in-from-bottom-2 duration-200 phone:w-[calc(100%-1.5rem)]"
        >
          <div className="flex min-w-0 items-center gap-1 phone:w-full">
            <Tooltip label={t('nb.selectCancel')}>
              <Button variant="ghost" size="icon-sm" aria-label={t('nb.selectCancel')} onClick={() => setSelected(null)}>
                <X />
              </Button>
            </Tooltip>
            <span role="status" className="px-1 text-sm tabular-nums whitespace-nowrap phone:flex-1">{t('nb.selectedCount', { n: picked.length })}</span>
            <Button variant="ghost" size="sm" onClick={selectAll}>
              {allPicked ? t('nb.selectNone') : t('nb.selectAll')}
            </Button>
          </div>
          {phone ? (
            <div className="flex w-full items-stretch border-t pt-1.5">
              <LabelMenu value={commonLabels(picked)} allLabels={allLabels} onToggle={labelSelected} disabled={!picked.length} text="below" />
              <CategoryMenu value={pickedCategory} categories={cats} onChange={moveSelected} onCreate={createCategory} disabled={!picked.length} text="below" />
              <Button variant="ghost" size="tab" disabled={!picked.length} onClick={archiveSelected}>
                {pickedAllArchived ? <ArchiveRestore /> : <Archive />}
                <span>{pickedAllArchived ? t('sel.unarchive') : t('sel.archive')}</span>
              </Button>
              <Button variant="ghost" size="tab" disabled={!picked.length} onClick={trashSelected}>
                <Trash2 />
                <span>{t('sel.trash')}</span>
              </Button>
              <SelectionMore
                disabled={!picked.length}
                pin={view.kind === 'bookmarks' ? undefined : { all: pickedAllPinned, onToggle: pinSelected }}
                read={view.kind === 'bookmarks' ? { all: pickedAllRead, onToggle: readSelected } : undefined}
                color={view.kind !== 'bookmarks' && !readOnly ? { value: pickedColor, onChange: colorSelected } : undefined}
                moveItems={view.kind !== 'bookmarks' && targetList.length > 0 ? moveTargetItems : undefined}
                download={view.kind !== 'bookmarks' ? { busy: downloading, enabled: picked.some(isNote), onClick: () => void downloadSelected() } : undefined}
                share={view.kind !== 'bookmarks' && canShareNotes() ? { enabled: picked.some(isNote), onClick: shareSelected } : undefined}
                merge={view.kind !== 'bookmarks' && !readOnly ? { enabled: canMerge(picked), onClick: () => setMergeOpen(true) } : undefined}
              />
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <LabelMenu value={commonLabels(picked)} allLabels={allLabels} onToggle={labelSelected} disabled={!picked.length} />
              <CategoryMenu value={pickedCategory} categories={cats} onChange={moveSelected} onCreate={createCategory} disabled={!picked.length} />
              {view.kind === 'bookmarks' ? (
                <Tooltip label={pickedAllRead ? t('bm.markUnread') : t('bm.markRead')}>
                  <Button variant="ghost" size="icon-sm" aria-label={pickedAllRead ? t('bm.markUnread') : t('bm.markRead')} disabled={!picked.length} onClick={readSelected}>
                    {pickedAllRead ? <Circle /> : <CircleCheck />}
                  </Button>
                </Tooltip>
              ) : (
                <Tooltip label={pickedAllPinned ? t('act.unpin') : t('act.pin')}>
                  <Button variant="ghost" size="icon-sm" aria-label={pickedAllPinned ? t('act.unpin') : t('act.pin')} disabled={!picked.length} onClick={pinSelected}>
                    {pickedAllPinned ? <PinOff /> : <Pin />}
                  </Button>
                </Tooltip>
              )}
              {view.kind !== 'bookmarks' && !readOnly && <ColorPicker value={pickedColor} onChange={colorSelected} disabled={!picked.length} />}
              <Tooltip label={pickedAllArchived ? t('act.unarchive') : t('act.archive')}>
                <Button variant="ghost" size="icon-sm" aria-label={pickedAllArchived ? t('act.unarchive') : t('act.archive')} disabled={!picked.length} onClick={archiveSelected}>
                  {pickedAllArchived ? <ArchiveRestore /> : <Archive />}
                </Button>
              </Tooltip>
              {view.kind !== 'bookmarks' && targetList.length > 0 && (
                <DropdownMenu>
                  <Tooltip label={t('act.moveNotebook')}>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={t('act.moveNotebook')} disabled={!picked.length}>
                        <BookCopy />
                      </Button>
                    </DropdownMenuTrigger>
                  </Tooltip>
                  <DropdownMenuContent align="end" side="top" className="w-56">
                    <DropdownMenuLabel>{t('sp.moveTo')}</DropdownMenuLabel>
                    {moveTargetItems}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {view.kind !== 'bookmarks' && <span>{downloadButton}</span>}
              {view.kind !== 'bookmarks' && !readOnly && <span>{mergeButton}</span>}
              <Button variant="outline" size="sm" disabled={!picked.length} onClick={trashSelected}>
                <Trash2 /> <span>{t('nb.trashSelected')}</span>
              </Button>
            </div>
          )}
        </div>
      )}

      {view.kind !== 'trash' && !selecting && !readOnly && (
        <button
          type="button"
          onClick={() => newNote()}
          aria-keyshortcuts="c"
          data-toast-clear
          style={{ viewTransitionName: isNewDraft ? 'none' : 'composer', viewTransitionClass: VT_CLASS.fab }}
          className={cn(
            'group fixed right-[calc(1.25rem+env(safe-area-inset-right))] bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-30 flex h-14 items-center gap-2 rounded-surface bg-primary pr-5 pl-4 font-medium text-primary-foreground outline-none desk:right-[calc(2rem+env(safe-area-inset-right))] desk:bottom-[calc(2rem+env(safe-area-inset-bottom))]',
            'shadow-raised transition-[transform,box-shadow] duration-200 ease-[var(--ease-out)]',
            'hover:-translate-y-0.5 hover:shadow-overlay active:translate-y-0 active:scale-[0.97]',
            'focus-visible:ring-2 focus-visible:ring-ring',
            isNewDraft && 'opacity-0',
            fabCompact && 'phone:w-14 phone:justify-center phone:px-0',
            // Above the tab bar (57 px and the home indicator), 12 px clear of it (M-09).
            tabBar && 'bottom-[calc(4.3125rem+env(safe-area-inset-bottom))]',
            // Wide screens write from the "Take a note…" bar at the top instead (FAB-01).
            'lg:hidden',
            // Out of the way while typing on a phone (search box, dialogs).
            '[html[data-keyboard=open]_&]:pointer-events-none [html[data-keyboard=open]_&]:opacity-0',
          )}
        >
          <Plus className="size-5 shrink-0 transition-transform duration-300 ease-[var(--ease-spring)] group-hover:rotate-90" />
          <span className={cn(fabCompact && 'phone:sr-only')}>{view.kind === 'bookmarks' ? t('bm.new') : t('nb.newNote')}</span>
        </button>
      )}

      {tabBar && (
        <TabBar
          place={place}
          drawerOpen={drawerOpen}
          onPlace={goPlace}
          onSearch={() => {
            // Straight from the tap, so iOS opens the keyboard.
            setDrawerOpen(false)
            searchRef.current?.focus()
          }}
        />
      )}

      <ImportDropzone
        ref={importer}
        enabled={!editing && !readOnly && !unlockOpen && !drawerOpen && !settingsOpen && !pwOpen && !rcOpen && !totpOpen && !browsersOpen && !pkOpen && !intOpen && !backupOpen && !aboutOpen && !keysOpen && !switcherOpen && !storageOpen && !linksOpen && !shareFile && !keyOpen && !spaceDialog && !membersOf && !moveInto}
        // Imports go to the notebook that's open: yours, Protected, or a shared one you can edit (its images
        // stored as the notebook's). From a notebook you can only read, they go to your own notes.
        images={{ enabled: attachments, upload: (file) => uploadAttachment(dek, file, { maxBytes: maxUploadBytes, space: importsHere ? spaceTarget : undefined }) }}
        onImport={importsHere ? store.importMany : own.importMany}
        onDone={() => {
          completeStep('import')
          setQuery('')
          if (!importsHere) pickNotebook(null)
          go({ kind: 'notes' })
        }}
      />

      <RevisionsContext.Provider value={revisions}>
      <EditorBoundary resetKey={editing?.id ?? null} onError={editorCrashed}>
      <NoteEditor
        note={editing}
        draftSink={editorDraft}
        links={editorLinks}
        transitionName={editing ? (isNewDraft ? 'composer' : vtName(editing.id)) : undefined}
        allLabels={allLabels}
        categories={cats}
        onCreateCategory={createCategory}
        saveState={saveState}
        onSave={(n) => upsert(n)}
        onClose={closeEditor}
        onDeleteForever={deleteForever}
        onCopy={copy}
        startWith={startWith}
        findQuery={editing && findSeed.current?.id === editing.id ? findSeed.current.query : undefined}
        templates={readOnly ? undefined : templates}
        onAllTemplates={readOnly ? undefined : () => setTemplatesOpen(true)}
        onSaveTemplate={readOnly ? undefined : saveAsTemplate}
        caretAt={editing && caretSeed.current?.id === editing.id ? caretSeed.current.at : undefined}
        current={editing ? store.byId.get(editing.id) : undefined}
        conflictCopy={(title, body) => editing && upsert({ ...copyNote(store.byId.get(editing.id) ?? editing), title: t('store.conflictCopy', { title }), body })}
        live={
          editing && import.meta.env.VITE_DEMO !== '1' && ((activeSpace && shared.manager) || isOwn)
            ? {
                space: activeSpace?.id ?? null,
                keys: activeSpace ? () => shared.manager?.liveKeys(activeSpace.id) ?? null : () => ownLiveKeys,
                readOnly,
              }
            : null
        }
      />
      </EditorBoundary>
      </RevisionsContext.Provider>
      <BookmarkDialog
        mode={bmDialog}
        items={store.items}
        byId={store.byId}
        categories={cats}
        allLabels={allLabels}
        defaultCategory={activeScope.kind === 'category' ? activeScope.id : undefined}
        onCreateCategory={createCategory}
        onClose={() => setBmDialog(null)}
        onCreate={(b, { popup }) => {
          upsert(b, { immediate: true })
          toast.success(t('bm.saved'))
          // Opened by the bookmarklet: close once the server has it (it stays queued on the device if not).
          if (popup) void Promise.race([store.sync(), new Promise((r) => setTimeout(r, 4000))]).finally(() => window.close())
        }}
        onUpdate={(id, patch) => update(id, patch, { immediate: true })}
        onEditExisting={(id) => setBmDialog({ kind: 'edit', id })}
      />
      <CaptureDialog open={captureOpen} onOpenChange={setCaptureOpen} />
      <MergeNotesDialog
        open={mergeOpen && selecting && canMerge(picked)}
        onOpenChange={setMergeOpen}
        notes={picked}
        checkLinks={!demo && !inProtected}
        onMerge={mergeSelected}
      />
      <TemplatesDialog
        open={templatesOpen}
        onOpenChange={setTemplatesOpen}
        templates={templates}
        readOnly={readOnly}
        onUse={startFromTemplate}
        onEdit={editTemplate}
        onRename={(id, title) => update(id, { title }, { immediate: true })}
        onDelete={deleteTemplate}
        onAddStarter={addStarter}
        onCopyToMine={readOnly ? copyTemplateToMine : undefined}
      />
      <CategoryDialog mode={catDialog} categories={cats} onClose={() => setCatDialog(null)} onSave={saveCategory} />
      <RenameLabelDialog label={renaming} labels={labels} onClose={() => setRenaming(null)} onRename={renameLabel} />
      <ChangePassphraseDialog open={pwOpen} onOpenChange={setPwOpen} />
      <NewRecoveryCodeDialog open={rcOpen} onOpenChange={setRcOpen} />
      <AuthenticatorDialog open={totpOpen} onOpenChange={setTotpOpen} />
      <BrowsersDialog open={browsersOpen} onOpenChange={setBrowsersOpen} />
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        section={settingsSection}
        onSection={setSettingsSection}
        actions={settingsActions}
        importItems={importItems}
        autoLock={autoLock}
        onAutoLock={setAutoLock}
        theme={theme}
        onTheme={setTheme}
        updateReady={updates.updateAvailable}
        // Administrators manage who may use NoteFlare; with none, everyone sees why there's nothing to manage.
        people={demo ? undefined : admin ? { managed: true } : !peopleManaged ? { managed: false } : undefined}
      />
      <PasskeysDialog open={pkOpen} onOpenChange={setPkOpen} />
      <StorageDialog open={storageOpen} onOpenChange={setStorageOpen} maxUploadBytes={maxUploadBytes} />
      <FileShareDialog file={shareFile} onOpenChange={(o) => !o && setShareFile(null)} />
      <YourKeyDialog open={keyOpen} onOpenChange={setKeyOpen} email={email} />
      <SharedLinksDialog open={linksOpen} onOpenChange={setLinksOpen} notes={own.byId} fileNames={fileNames} />
      <SpaceDialog
        mode={spaceDialog}
        onClose={() => setSpaceDialog(null)}
        onSave={async (meta) => {
          const m = shared.manager
          if (!m) return
          if (spaceDialog?.kind === 'edit') return m.rename(spaceDialog.id, meta)
          const id = await m.create(meta)
          pickNotebook(id)
          // Next: who to share it with.
          setMembersOf(id)
        }}
      />
      <SpaceMembersDialog
        space={shared.spaces.find((v) => v.id === membersOf) ?? null}
        manager={shared.manager}
        me={email ?? ''}
        onClose={() => setMembersOf(null)}
        onRename={(v) => v.meta && setSpaceDialog({ kind: 'edit', id: v.id, meta: v.meta })}
        onDeparting={(id) => (departing.current = id)}
        onOpenPeople={admin ? () => (setMembersOf(null), openSettings('people')) : undefined}
        onMoveNotes={(v) => setMoveInto(v.id)}
      />
      <MoveNotesPicker
        open={moveInto !== null}
        onOpenChange={(o) => !o && setMoveInto(null)}
        name={moveInto ? notebookName(moveInto) : ''}
        items={own.items}
        onMove={(ids) => (moveInto ? moveOwnInto(ids, moveInto) : undefined)}
      />
      <IntegrationsDialog open={intOpen} onOpenChange={setIntOpen} />
      <BackupDialog
        open={backupOpen}
        onOpenChange={setBackupOpen}
        dek={dek}
        items={own.items}
        onImport={(found) => own.importMany(found)}
        protectedRows={protectedAvailable ? protectedBackupRows : null}
        onImportProtected={prot.isOpen ? (found) => prot.store.importMany(found) : null}
        spacesBackup={import.meta.env.VITE_DEMO !== '1' ? api.backupSpaces : null}
        onImportSpace={import.meta.env.VITE_DEMO !== '1' ? restoreSpace : null}
        onBackedUp={() => completeStep('backup')}
      />
      <AboutDialog
        open={aboutOpen}
        onOpenChange={setAboutOpen}
        tab={aboutTab}
        onTabChange={setAboutTab}
        updates={updates.state}
        onCheck={() => void updates.check(true)}
      />
      <ShortcutsDialog open={keysOpen} onOpenChange={setKeysOpen} />
      <QuickSwitcher
        open={switcherOpen}
        onOpenChange={setSwitcherOpen}
        books={switcherBooks}
        recent={inProtected ? protectedRecent : recent}
        notebooks={switcherNotebooks}
        places={switcherPlaces}
        commands={switcherCommandList}
        name={switcherName}
        onPick={pickSwitcher}
      />
      <InstallHelpDialog open={iosHelpOpen} onOpenChange={setIosHelpOpen} />
      <ProtectedUnlockDialog open={unlockOpen} onOpenChange={setUnlockOpen} onOpened={openProtected} />
    </div>
    </TooltipProvider>
    </ProtectedBoardContext.Provider>
    </NoteMoveContext.Provider>
    </SpaceBoardContext.Provider>
    </FileShareContext.Provider>
    </IdentityContext.Provider>
    </NoteLinksContext.Provider>
    </AttachmentsContext.Provider>
  )
}

interface ChipProps {
  active: boolean
  /** "All": when it's the active one it's marked lightly, not filled: it's the default, not a filter you chose. */
  quiet?: boolean
  onClick: () => void
  count?: number
  title?: string
  children?: ReactNode
  /** With an icon, the label is hidden on narrow screens (it stays the accessible name). */
  icon?: ReactNode
  label?: string
}

function Chip({ active, quiet, onClick, count, title, children, icon, label }: ChipProps) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        title={title ?? label}
        aria-label={label}
        // A label filters Notes: the sidebar's place row is the page.
        aria-current={active ? 'true' : undefined}
        style={active && !quiet ? { viewTransitionName: 'chip-active' } : undefined}
        className={cn(
          'relative flex h-9 items-center gap-2 rounded-full px-4 text-sm outline-none phone:px-3 focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11',
          active ? (quiet ? 'bg-foreground/[0.07] font-medium text-foreground' : 'font-medium text-primary-foreground') : 'text-foreground/75 hover:bg-accent hover:text-foreground',
        )}
      >
        {active && !quiet && <span aria-hidden className="absolute inset-0 rounded-full bg-primary" />}
        {icon && <span className="relative [&_svg]:size-4">{icon}</span>}
        <span className={cn('relative', icon && 'phone:hidden')}>{children ?? label}</span>
        {!!count && <span className={cn('relative text-xs tabular-nums', active ? 'opacity-75' : 'text-muted-foreground')}>{count}</span>}
      </button>
    </li>
  )
}

function Section({ label, hidden, layout, count, reorder, header, children }: { label?: string; hidden?: string; layout: Layout; count: number; reorder?: 'pinned' | 'others'; header?: ReactNode; children: ReactNode }) {
  return (
    // The list is a container: its columns follow its own width, which the sidebar changes too (NoteCard.tsx).
    <section className={cn('mb-8', layout === 'list' && cn('@container mx-auto', LIST_WIDTH))}>
      {header}
      {label ? <h2 className="mb-3 px-1 text-sm font-medium text-muted-foreground">{label}</h2> : hidden && <h2 className="sr-only">{hidden}</h2>}
      {/* At most one column per card: two pinned notes share the row instead of leaving half of it empty. */}
      <Board layout={layout} max={count} reorder={reorder}>
        {children}
      </Board>
    </section>
  )
}

/**
 * Cards as a list, or in columns. `reorder` marks a section a dragged note can land in
 * (src/lib/dragPreview.ts); while its last note is dragged elsewhere it keeps some height, so the note can come back.
 */
function Board({ layout, max, reorder, children }: { layout: Layout; max?: number; reorder?: 'pinned' | 'others'; children: ReactNode }) {
  const room = reorder && max === 0 ? 'min-h-24' : undefined
  return layout === 'list' ? (
    <div data-reorder={reorder} className={cn('grid gap-1.5', room)}>
      {children}
    </div>
  ) : (
    <Masonry max={max} data-reorder={reorder} className={room}>
      {children}
    </Masonry>
  )
}

/** Placeholder cards while notes decrypt, so the page doesn't jump when they arrive. */
function Skeleton({ label }: { label: string }) {
  const heights = [168, 112, 220, 136, 184, 120, 152, 200]
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <Masonry aria-hidden>
        {heights.map((h, i) => (
          <div key={i} className="skeleton rounded-surface border" style={{ height: h, animationDelay: `${i * 90}ms` }} />
        ))}
      </Masonry>
    </div>
  )
}

/** An empty board. `space` is what an empty other notebook (shared, or Protected) says instead of the welcome. */
/** Every note here is hidden by the filters: say which, and offer to clear them. */
function FilteredEmpty({ filters, onClear }: { filters: NoteFilters; onClear: () => void }) {
  const { t } = useI18n()
  const names = useFilterNames()(filters).map((f) => f.name)
  return (
    <EmptyState icon={<FunnelX />} title={t('filter.emptyTitle')} body={t('filter.emptyBody', { filters: names.join(', ') })}>
      <Button variant="outline" onClick={onClear}>
        <X /> {t('filter.clear')}
      </Button>
    </EmptyState>
  )
}

function Empty({
  view,
  query,
  onNew,
  onCreateTitled,
  onClearSearch,
  space,
  readOnly,
  archiveHits = 0,
  onShowArchive,
}: {
  view: View
  query: string
  /** Notes in the Archive that match the search. */
  archiveHits?: number
  onShowArchive?: () => void
  onNew: () => void
  /** Where a note can be written: make one titled with the search. */
  onCreateTitled?: () => void
  onClearSearch: () => void
  space: string | null
  readOnly: boolean
}) {
  const { t } = useI18n()
  if (query)
    return (
      <EmptyState
        icon={<SearchX />}
        title={t('nb.emptySearch', { q: query.trim() })}
        body={archiveHits && view.kind !== 'archive' ? (archiveHits === 1 ? t('nb.emptySearchArchiveOne') : t('nb.emptySearchArchive', { n: archiveHits })) : t('nb.emptySearchBody')}
      >
        {archiveHits > 0 && view.kind !== 'archive' && onShowArchive && (
          <Button onClick={onShowArchive}>
            <Archive /> {t('nb.showArchive')}
          </Button>
        )}
        {onCreateTitled && !readOnly && (
          <Button onClick={onCreateTitled} className="max-w-full">
            <Plus /> <span className="truncate">{t('nb.createTitled', { q: query.trim() })}</span>
          </Button>
        )}
        <Button variant="outline" onClick={onClearSearch}>
          <X /> {t('nb.clearSearch')}
        </Button>
      </EmptyState>
    )
  if (view.kind === 'trash') return <EmptyState icon={<Trash2 />} title={t('nb.emptyTrash')} body={t('nb.emptyTrashBody')} />
  if (view.kind === 'archive') return <EmptyState icon={<Archive />} title={t('nb.emptyArchiveTitle')} body={t('nb.emptyArchive')} />
  if (view.kind === 'reminders')
    return (
      <EmptyState icon={<Bell />} title={t('rem.emptyTitle')} body={t('rem.empty')}>
        <NotifyPrompt />
      </EmptyState>
    )
  if (view.kind === 'label')
    return (
      <EmptyState icon={<Tag />} title={t('nb.emptyLabel')} body={readOnly ? undefined : t('nb.emptyLabelBody')}>
        {!readOnly && (
          <Button variant="outline" onClick={onNew}>
            <Plus /> {t('nb.newNote')}
          </Button>
        )}
      </EmptyState>
    )
  return (
    <div className="mt-24 flex flex-col items-center gap-4 text-center">
      <p className="max-w-sm text-muted-foreground">{space || t('nb.emptyNotes')}</p>
      {!readOnly && (
        <>
          <Button variant="outline" onClick={onNew}>
            <Plus /> {t('nb.writeFirst')}
          </Button>
          {!space && <p className="text-sm text-muted-foreground">{t('nb.orDrop')}</p>}
        </>
      )}
    </div>
  )
}

/** The top of the board in a shared notebook: its name, who's in it, your part, its people, and its ⋯ menu. */
function SpaceBanner({ space, me, onPeople, onRename, onExit }: { space: SpaceView; me: string; onPeople: () => void; onRename?: () => void; onExit: () => void }) {
  const { t } = useI18n()
  const others = space.info.members.filter((m) => m.email !== me).map((m) => personName(m.email))
  const who = others.length ? t('sp.sharedWith', { names: others.slice(0, 3).join(', ') + (others.length > 3 ? ` +${others.length - 3}` : '') }) : t('sp.justYou')
  const role = t(space.info.role === 'owner' ? 'sp.youOwn' : space.info.role === 'editor' ? 'sp.youEdit' : 'sp.youView')
  return (
    <div className="mb-6 flex items-center gap-3 rounded-surface border bg-surface px-4 py-3 shadow-card animate-in fade-in-0 duration-200">
      <SpaceIcon color={space.meta?.color} className="size-9 [&_svg]:size-4.5" />
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-semibold">{spaceName(space)}</h1>
        <p className="truncate text-sm text-muted-foreground">
          {who} · {role}
        </p>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button variant="outline" size="sm" onClick={onPeople}>
          <Users /> <span className="phone:sr-only">{t('sp.peopleButton')}</span>
        </Button>
        <SpaceMenu space={space} variant="outline" onRename={onRename} onExit={onExit} />
      </div>
    </div>
  )
}

/** Where you are, as a breadcrumb ("Notes › Work › #dev"). Each part but the last leaves what's narrower than it. */
function PageTitle({ as: Tag, crumbs }: { as: 'h1' | 'h2'; crumbs: { label: string; onClick?: () => void }[] }) {
  return (
    <Tag className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 px-1 text-xl font-semibold tracking-tight">
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1
        return (
          <span key={i} className={cn('flex min-w-0 items-baseline gap-1.5', !last && 'font-normal')}>
            {c.onClick && !last ? (
              <button type="button" onClick={c.onClick} className="min-w-0 truncate rounded text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:-my-2 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:py-2">
                {c.label}
              </button>
            ) : (
              <span className={cn('min-w-0 truncate', !last && 'text-muted-foreground')}>{c.label}</span>
            )}
            {!last && (
              <span aria-hidden className="text-muted-foreground/60">
                ›
              </span>
            )}
          </span>
        )
      })}
    </Tag>
  )
}
