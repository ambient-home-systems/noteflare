import { useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react'
import { ArrowBigUpDash, Check, Eye, EyeOff, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { repeatState } from '@/lib/passphrase'
import { cn } from '@/lib/utils'

type Props = Omit<ComponentProps<typeof Input>, 'type'> & {
  /** This field repeats a new passphrase: say under it, as it's typed, whether the two match. */
  repeatOf?: string
}

/**
 * A passphrase field with a button to show what's typed. The button doesn't submit or take focus
 * from the field, and its name says what it will do. The field is hidden again when its form is
 * submitted, so password managers see a password field (its autoComplete is passed through as given).
 * Under the field it says when Caps Lock is on and, for a repeated passphrase, whether the two match.
 */
export function PassphraseInput({ className, repeatOf, ...props }: Props) {
  const { t } = useI18n()
  const [shown, setShown] = useState(false)
  const [caps, setCaps] = useState(false)
  const [left, setLeft] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  const noteId = useId()
  useEffect(() => {
    const form = ref.current?.form
    if (!form) return
    const hide = () => setShown(false)
    form.addEventListener('submit', hide)
    return () => form.removeEventListener('submit', hide)
  }, [])
  const label = shown ? t('unlock.hidePassphrase') : t('unlock.showPassphrase')
  const repeat = repeatOf === undefined ? null : repeatState(repeatOf, String(props.value ?? ''), left)
  const readCaps = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.('CapsLock') ?? false)
  const describedBy = [props['aria-describedby'], (caps || repeat) && noteId].filter(Boolean).join(' ') || undefined
  return (
    <div>
      <div className="relative">
        <Input
          ref={ref}
          type={shown ? 'text' : 'password'}
          spellCheck={false}
          autoCapitalize="off"
          className={cn('pr-11', className)}
          {...props}
          aria-describedby={describedBy}
          aria-invalid={repeat === 'mismatch' || props['aria-invalid'] || undefined}
          onKeyDown={(e) => {
            readCaps(e)
            props.onKeyDown?.(e)
          }}
          onKeyUp={(e) => {
            readCaps(e)
            props.onKeyUp?.(e)
          }}
          onFocus={(e) => {
            setLeft(false)
            props.onFocus?.(e)
          }}
          onBlur={(e) => {
            setCaps(false)
            setLeft(true)
            props.onBlur?.(e)
          }}
        />
        <button
          type="button"
          aria-label={label}
          aria-pressed={shown}
          title={label}
          aria-controls={props.id}
          // Keep the caret in the field.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setShown((s) => !s)}
          className="absolute top-1/2 right-1 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [@media(pointer:coarse)]:size-11 [@media(pointer:coarse)]:right-0"
        >
          {shown ? <EyeOff /> : <Eye />}
        </button>
      </div>
      {/* Read out politely as it changes; nothing is reserved for it while there's nothing to say. */}
      <div id={noteId} aria-live="polite" className="empty:hidden mt-1.5 grid gap-1 text-sm">
        {repeat === 'mismatch' && (
          <p className="flex items-center gap-1.5 text-destructive">
            <X className="size-4 shrink-0" aria-hidden /> {t('unlock.repeatDiffers')}
          </p>
        )}
        {repeat === 'match' && (
          <p className="flex items-center gap-1.5 text-success">
            <Check className="size-4 shrink-0" aria-hidden /> {t('unlock.repeatMatches')}
          </p>
        )}
        {caps && (
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <ArrowBigUpDash className="size-4 shrink-0" aria-hidden /> {t('unlock.capsLock')}
          </p>
        )}
      </div>
    </div>
  )
}
