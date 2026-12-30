/* SPDX-License-Identifier: MIT -- adapted from shadcn/ui new-york-v4, notice in LICENSE.shadcn */
'use client'

import { usePresenceInert } from '../motion/motion.ts'

import * as React from 'react'
import { cn } from '../lib/utils.ts'
import { Dialog as SheetPrimitive } from 'radix-ui'
import { focusSurface } from '../lib/focus.ts'
import { CloseIcon } from '../icons/index.ts'

function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({ ...props }: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({ ...props }: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({ ...props }: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn('fixed inset-0 z-50 bg-overlay', className)}
      {...props}
    />
  )
}

function SheetContent({
  ref,
  className,
  children,
  side = 'right',
  showCloseButton = true,
  closeLabel,
  onOpenAutoFocus,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: 'top' | 'right' | 'bottom' | 'left'
  showCloseButton?: boolean
  closeLabel?: string
}) {
  const presenceRef = usePresenceInert(ref)
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        ref={presenceRef}
        data-slot="sheet-content"
        data-side={side}
        data-focus-surface=""
        data-keyboard-modal=""
        className={cn(
          'fixed z-50 flex flex-col gap-4 bg-surface-overlay shadow-overlay',
          side === 'right' && 'inset-y-0 right-0 h-full w-3/4 rounded-l-window sm:max-w-sm',
          side === 'left' && 'inset-y-0 left-0 h-full w-3/4 rounded-r-window sm:max-w-sm',
          side === 'top' && 'inset-x-0 top-0 h-auto max-h-full border-b',
          side === 'bottom' && 'inset-x-0 bottom-0 h-auto max-h-full border-t',
          className,
        )}
        onOpenAutoFocus={event => {
          onOpenAutoFocus?.(event)
          if (!event.defaultPrevented) {
            event.preventDefault()
            focusSurface(event.target as HTMLElement)
          }
        }}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            data-control="button"
            className="absolute top-3 right-3 grid size-7 place-items-center rounded-control text-ink-muted hover:text-ink-primary disabled:pointer-events-none"
          >
            <CloseIcon className="size-4" />
            <span className="sr-only">{closeLabel ?? '关闭'}</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-header"
      className={cn('flex flex-col gap-1.5 p-4', className)}
      {...props}
    />
  )
}

/** What is long: it takes the height that is left and scrolls in it, while the title, the foot and the close control stay. */
function SheetBody({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-body"
      className={cn('min-h-0 flex-1 overflow-y-auto px-4 py-(--omne-ring-room)', className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn('mt-auto flex flex-col gap-2 p-4', className)}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn('font-semibold text-ink-primary', className)}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn('text-sm text-ink-muted', className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
