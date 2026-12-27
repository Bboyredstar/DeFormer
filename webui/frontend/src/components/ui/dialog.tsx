import * as React from "react"
import { Dialog as DialogPrimitive } from "radix-ui"

/** A modal window with a title; the page behind it stays where it was. */
export function Dialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <DialogPrimitive.Root open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55" />
        <DialogPrimitive.Content
          {...(props.description ? {} : { "aria-describedby": undefined })}
          className="fixed top-1/2 left-1/2 z-50 grid max-h-[92dvh] w-[min(32rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-xl bg-bar p-5 shadow-2xl outline-none"
        >
          <div className="grid gap-1.5">
            <DialogPrimitive.Title className="text-xl leading-tight font-semibold">{props.title}</DialogPrimitive.Title>
            {props.description && (
              <DialogPrimitive.Description className="text-sm text-muted-foreground">{props.description}</DialogPrimitive.Description>
            )}
          </div>
          {props.children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
