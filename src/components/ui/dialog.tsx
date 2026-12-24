import type * as React from 'react'

import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'

import { comeFrom } from '@/lib/motion'
import { useClosing } from '@/lib/presence'
import { cn } from '@/lib/utils'

/**
 * The app's dialogs (the ⌘N composer, Settings), also ⌘P's box: a light ink veil (12 %), a
 * white sheet in the upper third with a hairline and a long soft shadow, growing out of what was pressed in 160ms
 * and going back in 90ms. No close button: Esc and a click outside close it. ⌘P drops the
 * veil with `overlayClassName="bg-transparent"`.
 */
function Dialog({ open, ...props }: DialogPrimitive.Root.Props) {
  // Inside a leaving `Presence`, it closes for its fade-out instead of vanishing.
  const closing = useClosing()
  return <DialogPrimitive.Root data-slot="dialog" open={closing ? false : open} {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogContent({
  className,
  overlayClassName,
  ...props
}: DialogPrimitive.Popup.Props & { overlayClassName?: string }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        className={cn('pop [--from:1] bg-foreground/12 fixed inset-0 z-50', overlayClassName)}
        data-slot="dialog-overlay"
      />
      <DialogPrimitive.Popup
        ref={comeFrom}
        className={cn(
          'pop [--from:0.96] bg-popover text-popover-foreground border-border shadow-dialog fixed top-[16vh] left-1/2 z-50 flex w-[min(520px,calc(100%-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border text-sm outline-none',
          className
        )}
        data-slot="dialog-content"
        {...props}
      />
    </DialogPrimitive.Portal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex flex-col gap-1 px-4 pt-4', className)}
      data-slot="dialog-header"
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex items-center justify-end gap-2 px-4 pb-4', className)}
      data-slot="dialog-footer"
      {...props}
    />
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      className={cn('text-base font-semibold', className)}
      data-slot="dialog-title"
      {...props}
    />
  )
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      className={cn('text-muted-foreground text-xs', className)}
      data-slot="dialog-description"
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
}
