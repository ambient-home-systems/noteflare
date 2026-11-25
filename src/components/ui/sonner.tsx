import { Toaster as Sonner, type ToasterProps } from 'sonner'
import { useMediaQuery } from '@/hooks/useMediaQuery'

export function Toaster(props: ToasterProps) {
  // Phones: at the top, so a toast never covers a form, the editor's bar or the New note button (ONB-01).
  const narrow = useMediaQuery('(max-width: 639px)')
  return (
    <Sonner
      position={narrow ? 'top-center' : 'bottom-left'}
      mobileOffset={{ top: 'calc(0.5rem + env(safe-area-inset-top))' }}
      toastOptions={{
        classNames: {
          toast: '!bg-foreground !text-background !border-0 !rounded-menu !shadow-raised !font-sans',
          actionButton: '!bg-transparent !text-inverse-accent !font-semibold',
        },
      }}
      {...props}
    />
  )
}
