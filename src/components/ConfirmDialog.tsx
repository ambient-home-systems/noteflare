import { useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { t as translate, useI18n } from '@/i18n'
import { confirm, confirmStore, type ConfirmRequest } from '@/lib/confirm'

/**
 * The dialog behind `confirm()` (src/lib/confirm.ts), mounted once at the root so any screen can ask.
 * Before a destructive action focus starts on Cancel, so Enter alone never destroys anything.
 */
export function ConfirmHost() {
  const { t } = useI18n()
  const request = useSyncExternalStore(confirmStore.subscribe, confirmStore.current)
  // The last question stays in the dialog while it fades out.
  const [shown, setShown] = useState<ConfirmRequest | null>(request)
  if (request && request !== shown) setShown(request)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const answer = (ok: boolean) => request && confirmStore.answer(request.id, ok)

  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && answer(false)}>
      <DialogContent
        role="alertdialog"
        showClose={false}
        className="desk:max-w-md"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(request?.destructive ? cancelRef : confirmRef).current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{shown?.title}</DialogTitle>
          <DialogDescription className="text-pretty">{shown?.message}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-2">
          <Button ref={cancelRef} variant="outline" onClick={() => answer(false)}>
            {shown?.cancelLabel ?? t('common.cancel')}
          </Button>
          <Button ref={confirmRef} variant={shown?.destructive ? 'destructive' : 'default'} onClick={() => answer(true)}>
            {shown?.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Before revoking a public link (to a note or a file): it stops working for everyone at once, for good. */
export const confirmRevokeLink = () =>
  confirm({ title: translate('share.revokeTitle'), message: translate('share.revokeConfirm'), confirmLabel: translate('share.revoke'), destructive: true })
