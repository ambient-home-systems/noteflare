import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useI18n, type MessageKey } from '@/i18n'
import { isMac } from '@/lib/platform'

const MOD = isMac ? '⌘' : 'Ctrl'

/** A key is shown as written, or (`kb.click`, `kb.rightClick`) is the name of a mouse action in the reader's language. */
const GROUPS: { title: MessageKey; rows: [string[], MessageKey][] }[] = [
  {
    title: 'kb.anywhere',
    rows: [
      [['C'], 'kb.new'],
      [['Alt', 'N'], 'kb.newAnywhere'],
      [['/'], 'kb.search'],
      [[MOD, 'K'], 'kb.switcher'],
      [['Alt', '↑ ↓'], 'kb.move'],
      [['?'], 'kb.help'],
    ],
  },
  {
    title: 'kb.board',
    rows: [
      [['← ↑ ↓ →'], 'kb.arrows'],
      [['J / K'], 'kb.nextPrev'],
      [['kb.rightClick'], 'kb.menu'],
      [[MOD, 'kb.click'], 'kb.pick'],
      [['Shift', 'kb.click'], 'kb.range'],
      [[MOD, 'A'], 'kb.selectAll'],
      [isMac ? ['⌘', '⌫'] : ['Delete'], 'kb.trash'],
    ],
  },
  {
    title: 'kb.inNote',
    rows: [
      [[MOD, 'Enter'], 'kb.close'],
      [[MOD, 'Shift', 'Enter'], 'kb.expand'],
      [['Esc'], 'kb.esc'],
      [[MOD, 'F'], 'kb.find'],
      [[MOD, 'P'], 'kb.print'],
      [isMac ? ['⌘', '⌥', 'F'] : ['Ctrl', 'H'], 'kb.replace'],
      [['Enter'], 'kb.continue'],
      [['Tab'], 'kb.indent'],
      [['Tab'], 'kb.table'],
      [[MOD, 'Shift', 'L'], 'kb.checklist'],
      [[MOD, 'B'], 'fmt.bold'],
      [[MOD, 'I'], 'fmt.italic'],
      [[MOD, 'K'], 'fmt.link'],
      [['[', '['], 'kb.linkNote'],
      [[MOD, 'E'], 'fmt.code'],
      [[MOD, 'Shift', '7'], 'fmt.numbered'],
      [[MOD, 'Shift', '8'], 'fmt.bullet'],
    ],
  },
]

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useI18n()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The list is taller than many screens: it scrolls inside the dialog. */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto overscroll-contain">
        <DialogHeader>
          <DialogTitle>{t('kb.title')}</DialogTitle>
          <DialogDescription>{t('kb.body')}</DialogDescription>
        </DialogHeader>
        <ShortcutsList />
      </DialogContent>
    </Dialog>
  )
}

/** The keyboard shortcuts, grouped: in the ? dialog and in Settings › General. */
export function ShortcutsList() {
  const { t } = useI18n()
  return (
    <>
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h3 className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">{t(g.title)}</h3>
            <dl className="divide-y">
              {g.rows.map(([keys, label]) => (
                <div key={label} className="flex items-center justify-between gap-4 py-2 text-sm">
                  <dt>{t(label)}</dt>
                  <dd className="flex shrink-0 gap-1">
                    {keys.map((k, i) => (
                      // By place: a key can show twice ([ [).
                      <kbd key={i} className="min-w-6 rounded-md border border-b-2 bg-surface px-1.5 py-0.5 text-center font-mono text-xs">
                        {k.startsWith('kb.') ? t(k as MessageKey) : k}
                      </kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
    </>
  )
}
