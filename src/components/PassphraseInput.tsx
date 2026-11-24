import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'

/**
 * A passphrase field with a button to show what's typed. The button doesn't submit or take focus
 * from the field, and its name says what it will do. The field is hidden again when its form is
 * submitted, so password managers see a password field (its autoComplete is passed through as given).
 */
export function PassphraseInput({ className, ...props }: Omit<ComponentProps<typeof Input>, 'type'>) {
  const { t } = useI18n()
  const [shown, setShown] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const form = ref.current?.form
    if (!form) return
    const hide = () => setShown(false)
    form.addEventListener('submit', hide)
    return () => form.removeEventListener('submit', hide)
  }, [])
  const label = shown ? t('unlock.hidePassphrase') : t('unlock.showPassphrase')
  return (
    <div className="relative">
      <Input ref={ref} type={shown ? 'text' : 'password'} spellCheck={false} autoCapitalize="off" className={cn('pr-11', className)} {...props} />
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-controls={props.id}
        // Keep the caret in the field.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShown((s) => !s)}
        className="absolute top-1/2 right-1 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4 [@media(pointer:coarse)]:size-10"
      >
        {shown ? <EyeOff /> : <Eye />}
      </button>
    </div>
  )
}
