import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronRight, Download, Type, Fingerprint, HardDrive, HardDriveDownload, Import, Info, KeyRound, Languages, LifeBuoy, Link2, Lock, Keyboard, MonitorSmartphone, Palette, Sparkles, Plug, RotateCw, ShieldCheck, Smartphone } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Segmented } from '@/components/ui/segmented'
import { LANGS, useI18n, type Lang } from '@/i18n'
import { AUTO_LOCK_CHOICES, PROTECTED_LOCK_CHOICES, readProtectedLock, saveProtectedLock, type AutoLockMinutes } from '@/lib/autoLock'
import { readAnimations, saveAnimations, type Animations } from '@/lib/motion'
import { readEditFont, saveEditFont, type EditFont } from '@/lib/desktopPrefs'
import { cn } from '@/lib/utils'
import type { SettingsTab } from '@/lib/router'
import { ShortcutsList } from './ShortcutsDialog'
import { PeopleSettings } from './PeopleSettings'
import { useVault } from '@/lib/vault'

/** Settings' tabs, by the name the address uses (/settings/<tab>, src/lib/router.ts). */
export type SettingsSection = SettingsTab
type Theme = 'light' | 'dark' | 'system'

/** What Settings can open. A missing one isn't offered (the demo, a browser without passkeys, no attachments). */
export interface SettingsActions {
  passkeys?: () => void
  changePassphrase?: () => void
  recoveryCode?: () => void
  /** Settings → Security → Authenticator app (built-in sign-in's second proof). */
  authenticator?: () => void
  /** Settings → Security → Browsers: where you're signed in, and the trusted ones. */
  browsers?: () => void
  identity?: () => void
  backup: () => void
  storage?: () => void
  sharedLinks?: () => void
  apiTokens?: () => void
  install?: () => void
  about: () => void
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  section: SettingsSection
  onSection: (section: SettingsSection) => void
  actions: SettingsActions
  /** The import choices, as menu items (they open a file picker). */
  importItems: ReactNode
  autoLock: AutoLockMinutes
  onAutoLock: (minutes: AutoLockMinutes) => void
  theme: Theme
  onTheme: (theme: Theme) => void
  updateReady: boolean
  /** Settings → People: shown to administrators, and (read-only) when nobody manages the list. */
  people?: { managed: boolean }
}

/**
 * Everything that isn't everyday use, at /settings/<tab>: General, Security, People (administrators),
 * Your data and Advanced. Simple settings are set right here; a row that needs more opens the dialog
 * it always did, on top of Settings, so closing it comes back here. Wide screens list the tabs down
 * the side; phones get the whole screen, with the tabs across the top.
 */
export function SettingsDialog({ open, onOpenChange, section, onSection, actions, importItems, autoLock, onAutoLock, theme, onTheme, updateReady, people }: Props) {
  const { t, lang, setLang } = useI18n()
  const { signInStatus, stayUnlocked, setStayUnlocked } = useVault()
  const [animations, setAnimations] = useState<Animations>(readAnimations)
  const [editFont, setEditFont] = useState<EditFont>(readEditFont)
  const sections: { id: SettingsSection; label: string; badge?: boolean }[] = [
    { id: 'general', label: t('menu.general') },
    { id: 'security', label: t('menu.security') },
    ...(people ? [{ id: 'people' as const, label: t('people.title') }] : []),
    { id: 'data', label: t('menu.data') },
    { id: 'advanced', label: t('menu.advanced'), badge: updateReady },
  ]
  const tabsId = useId()
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const onTabKey = (e: KeyboardEvent, i: number) => {
    const delta = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
    if (!delta && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? sections.length - 1 : (i + delta + sections.length) % sections.length
    onSection(sections[next].id)
    tabRefs.current[next]?.focus()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Phones: the whole screen, like a page of its own. Wider screens: a fixed size with room to read,
        // the tabs down the side and only the panel scrolling.
        className="max-h-[min(40rem,calc(var(--vvh,100dvh)-2rem))] gap-0 overflow-hidden p-0 desk:h-[min(46rem,calc(100dvh-4rem))] desk:max-h-none desk:max-w-4xl desk:grid-rows-[auto_minmax(0,1fr)] phone:inset-0 phone:top-0 phone:left-0 phone:h-[var(--vvh,100dvh)] phone:max-h-none phone:w-full phone:max-w-none phone:translate-x-0 phone:translate-y-0 phone:grid-rows-[auto_auto_minmax(0,1fr)] phone:rounded-none phone:p-0 phone:pt-[env(safe-area-inset-top)] phone:pr-[env(safe-area-inset-right)] phone:pl-[env(safe-area-inset-left)]"
        // Focus the dialog itself (its title is read out); Tab goes on to the sections, then the rows.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement | null)?.focus()
        }}
      >
        <DialogHeader className="border-b px-6 py-4 phone:px-5">
          <DialogTitle>{t('set.title')}</DialogTitle>
          <DialogDescription className="sr-only">{t('set.description')}</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] desk:grid-cols-[11rem_minmax(0,1fr)]">
          <div
            role="tablist"
            aria-orientation="vertical"
            aria-label={t('set.title')}
            // Phones: one row that scrolls sideways if the tabs don't fit.
            className="flex min-w-0 gap-1 overflow-x-auto border-b p-2 [scrollbar-width:none] desk:flex-col desk:border-r desk:border-b-0 desk:p-3"
          >
            {sections.map((s, i) => (
              <button
                key={s.id}
                ref={(el) => {
                  tabRefs.current[i] = el
                }}
                type="button"
                role="tab"
                id={`${tabsId}-${s.id}`}
                aria-selected={section === s.id}
                aria-controls={`${tabsId}-${s.id}-panel`}
                tabIndex={section === s.id ? 0 : -1}
                onClick={() => onSection(s.id)}
                onKeyDown={(e) => onTabKey(e, i)}
                className={cn(
                  'flex h-9 shrink-0 items-center rounded-lg px-3 text-left text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring phone:justify-center [@media(pointer:coarse)]:h-11',
                  section === s.id ? 'bg-primary/15 font-medium text-foreground' : 'text-foreground/80 hover:bg-accent hover:text-foreground',
                )}
              >
                {s.label}
                {s.badge && <span aria-label={t('nb.updateReady')} className="ml-auto size-2 shrink-0 rounded-full bg-link phone:ml-1.5" />}
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            id={`${tabsId}-${section}-panel`}
            aria-labelledby={`${tabsId}-${section}`}
            className="max-h-[min(32rem,calc(var(--vvh,100dvh)-10rem))] overflow-y-auto overscroll-contain p-3 phone:max-h-none phone:pb-[calc(1rem+env(safe-area-inset-bottom))] desk:max-h-none desk:p-4"
          >
            <ul className="grid gap-1">
              {section === 'general' && (
                <>
                  <Row icon={<Languages />} title={t('nb.language')}>
                    {(id) => (
                      <Select id={id} value={lang} onChange={(v) => setLang(v as Lang)}>
                        {LANGS.map((l) => (
                          <option key={l.code} value={l.code} lang={l.code}>
                            {l.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Row>
                  <Row icon={<Palette />} title={t('set.theme')}>
                    {() => (
                      <Segmented
                        label={t('set.theme')}
                        value={theme}
                        onChange={onTheme}
                        options={[
                          { value: 'light', label: t('set.themeLight') },
                          { value: 'dark', label: t('set.themeDark') },
                          { value: 'system', label: t('set.themeSystem') },
                        ]}
                      />
                    )}
                  </Row>
                  <Row icon={<Sparkles />} title={t('set.animations')} body={t('set.animationsBody')}>
                    {() => (
                      <Segmented
                        label={t('set.animations')}
                        value={animations}
                        onChange={(v) => setAnimations(saveAnimations(v))}
                        options={[
                          { value: 'system', label: t('set.animSystem') },
                          { value: 'on', label: t('set.animOn') },
                          { value: 'off', label: t('set.animOff') },
                        ]}
                      />
                    )}
                  </Row>
                  {/* Touch screens always edit in the UI font, so there's nothing to choose there. */}
                  <Row icon={<Type />} title={t('set.editFont')} body={t('set.editFontBody')} className="[@media(pointer:coarse)]:hidden">
                    {() => (
                      <Segmented
                        label={t('set.editFont')}
                        value={editFont}
                        onChange={(v) => setEditFont(saveEditFont(v))}
                        options={[
                          { value: 'sans', label: t('set.fontSans') },
                          { value: 'mono', label: t('set.fontMono') },
                        ]}
                      />
                    )}
                  </Row>
                  {actions.install && <Row icon={<Download />} title={t('nb.install')} body={t('set.installBody')} onClick={actions.install} />}
                  <li className="flex items-center gap-2 px-3 pt-1 pb-2 text-xs text-muted-foreground">
                    <MonitorSmartphone className="size-4 shrink-0" aria-hidden /> {t('set.perDevice')}
                  </li>
                  <li className="mt-2 grid gap-3 border-t px-3 pt-4 [@media(pointer:coarse)]:hidden">
                    <p className="flex items-center gap-3 text-sm font-medium">
                      <Keyboard aria-hidden className="size-4.5 text-muted-foreground" /> {t('set.shortcuts')}
                      <span className="text-xs font-normal text-muted-foreground">{t('set.shortcutsBody')}</span>
                    </p>
                    <ShortcutsList />
                  </li>
                </>
              )}
              {section === 'security' && (
                <>
                  {actions.passkeys && <Row icon={<Fingerprint />} title={t('nb.passkeys')} body={t('set.passkeysBody')} onClick={actions.passkeys} />}
                  {actions.changePassphrase && <Row icon={<KeyRound />} title={t('nb.changePassphrase')} body={t('set.passphraseBody')} onClick={actions.changePassphrase} />}
                  <Row icon={<Lock />} title={t('set.autoLock')} body={t('set.autoLockBody')}>
                    {(id) => (
                      <Select id={id} value={String(autoLock)} onChange={(v) => onAutoLock(Number(v) as AutoLockMinutes)}>
                        {AUTO_LOCK_CHOICES.map((m) => (
                          <option key={m} value={m}>
                            {m === 0 ? t('set.lockOnClose') : m === 240 ? t('set.hours', { n: 4 }) : m === 60 ? t('set.hour') : m === 1 ? t('set.minute') : t('set.minutes', { n: m })}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Row>
                  <Row icon={<RotateCw />} title={t('set.stayUnlocked')} body={t('set.stayUnlockedBody')}>
                    {(id) => (
                      <Select id={id} value={stayUnlocked ? 'on' : 'off'} onChange={(v) => setStayUnlocked(v === 'on')}>
                        <option value="off">{t('set.stayUnlockedOff')}</option>
                        <option value="on">{t('set.stayUnlockedOn')}</option>
                      </Select>
                    )}
                  </Row>
                  <Row icon={<Lock />} title={t('set.protectedLock')} body={t('set.protectedLockBody')}>
                    {(id) => <ProtectedLockSelect id={id} />}
                  </Row>
                  {actions.identity && <Row icon={<ShieldCheck />} title={t('nb.yourKey')} body={t('set.identityBody')} onClick={actions.identity} />}
                  {actions.recoveryCode && <Row icon={<LifeBuoy />} title={t('rc.title')} body={t('set.recoveryBody')} onClick={actions.recoveryCode} />}
                  {actions.authenticator && <Row icon={<Smartphone />} title={t('totp.title')} body={t('set.totpBody')} onClick={actions.authenticator} />}
                  {actions.browsers && <Row icon={<MonitorSmartphone />} title={t('br.title')} body={t('set.browsersBody')} onClick={actions.browsers} />}
                  <li className="max-w-[40rem] px-3 pt-2 text-xs text-pretty text-muted-foreground">{t('set.recoveryNote')}</li>
                  {/* Accounts made before built-in sign-in: the recovery code signs in only once a new one is made. */}
                  {signInStatus && !signInStatus.recovery && <li className="max-w-[40rem] px-3 pt-1 text-xs text-pretty text-muted-foreground">{t('set.recoveryNoSignIn')}</li>}
                </>
              )}
              {section === 'people' && people && (
                // Its sentences and form read at a line length, not the panel's whole width.
                <li className="px-1 desk:max-w-[40rem] desk:px-2">
                  <PeopleSettings managed={people.managed} />
                </li>
              )}
              {section === 'data' && (
                <>
                  <li>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <RowButton icon={<Import />} title={t('nb.import')} body={t('set.importBody')} />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-72">
                        {importItems}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                  <Row icon={<HardDriveDownload />} title={t('nb.backup')} body={t('set.backupBody')} onClick={actions.backup} />
                  {actions.sharedLinks && <Row icon={<Link2 />} title={t('links.title')} body={t('set.linksBody')} onClick={actions.sharedLinks} />}
                  {actions.storage && <Row icon={<HardDrive />} title={t('st.title')} body={t('set.storageBody')} onClick={actions.storage} />}
                </>
              )}
              {section === 'advanced' && (
                <>
                  {actions.apiTokens && <Row icon={<Plug />} title={t('nb.integrations')} body={t('set.tokensBody')} onClick={actions.apiTokens} />}
                  <Row
                    icon={<Info />}
                    title={t('nb.about')}
                    body={t('set.aboutBody')}
                    onClick={actions.about}
                    badge={updateReady ? t('nb.updateReady') : undefined}
                  />
                </>
              )}
            </ul>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const rowClass = 'flex w-full min-w-0 items-center gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:py-3'

/** One setting: opens its dialog (onClick), or holds its control on the right (children). */
function Row({
  icon,
  title,
  body,
  onClick,
  badge,
  className,
  children,
}: {
  icon: ReactNode
  title: string
  body?: string
  onClick?: () => void
  badge?: string
  className?: string
  children?: (id: string) => ReactNode
}) {
  const id = useId()
  if (children)
    return (
      // The control goes under the text when both don't fit side by side.
      <li className={cn(rowClass, 'flex-wrap gap-y-2', className)}>
        <span className="flex min-w-48 flex-1">
          <RowText icon={icon} title={title} body={body} labelFor={id} />
        </span>
        <div className="ml-auto shrink-0 phone:w-full phone:pl-9">{children(id)}</div>
      </li>
    )
  return (
    <li>
      <RowButton icon={icon} title={title} body={body} badge={badge} onClick={onClick} />
    </li>
  )
}

function RowButton({ icon, title, body, badge, ...props }: { icon: ReactNode; title: string; body?: string; badge?: string } & React.ComponentProps<'button'>) {
  return (
    <button type="button" className={cn(rowClass, 'hover:bg-accent')} {...props}>
      <RowText icon={icon} title={title} body={body} />
      {badge && <span className="ml-auto shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-link">{badge}</span>}
      <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground', !badge && 'ml-auto')} aria-hidden />
    </button>
  )
}

function RowText({ icon, title, body, labelFor }: { icon: ReactNode; title: string; body?: string; labelFor?: string }) {
  const Title = labelFor ? 'label' : 'span'
  return (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      <span aria-hidden className="mt-0.5 grid size-6 shrink-0 place-items-center text-muted-foreground [&_svg]:size-4.5">
        {icon}
      </span>
      <span className="grid min-w-0 gap-0.5">
        <Title htmlFor={labelFor} className="text-sm font-medium">
          {title}
        </Title>
        {body && <span className="text-xs text-pretty text-muted-foreground">{body}</span>}
      </span>
    </span>
  )
}

function Select({ id, value, onChange, children }: { id: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 min-w-36 rounded-lg border border-input bg-surface px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring phone:w-full [@media(pointer:coarse)]:h-11"
    >
      {children}
    </select>
  )
}

/** Protected's own auto-lock, kept on this device; it applies the next time Protected opens. */
function ProtectedLockSelect({ id }: { id: string }) {
  const { t } = useI18n()
  const [value, setValue] = useState(readProtectedLock)
  return (
    <Select id={id} value={String(value)} onChange={(v) => setValue(saveProtectedLock(Number(v)))}>
      {PROTECTED_LOCK_CHOICES.map((m) => (
        <option key={m} value={m}>
          {m === 1 ? t('set.minute') : t('set.minutes', { n: m })}
        </option>
      ))}
    </Select>
  )
}
