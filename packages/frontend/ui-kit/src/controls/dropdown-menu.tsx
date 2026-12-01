/* SPDX-License-Identifier: MIT -- adapted from shadcn/ui new-york-v4, notice in LICENSE.shadcn */
'use client'

import { usePresenceInert } from '../motion/motion.ts'
import { GlideMenu } from '../patterns/ai/glide-menu.tsx'

import * as React from 'react'
import { cn } from '../lib/utils.ts'
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui'
import { DoneIcon } from '../icons/index.ts'
import { DisclosureIcon } from '../icons/kit-only.ts'

type Opener = 'pointer' | 'keys' | 'last'

const MenuOpening = React.createContext<{
  readonly opener: React.RefObject<Opener>
  readonly open: () => void
} | null>(null)

function DropdownMenu({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const [held, setHeld] = React.useState(defaultOpen ?? false)
  const opener = React.useRef<Opener>('pointer')
  const change = React.useCallback(
    (next: boolean) => {
      if (open === undefined) setHeld(next)
      onOpenChange?.(next)
    },
    [open, onOpenChange],
  )
  const opening = React.useMemo(() => ({ opener, open: () => change(true) }), [change])
  return (
    <MenuOpening.Provider value={opening}>
      <DropdownMenuPrimitive.Root
        data-slot="dropdown-menu"
        open={open ?? held}
        onOpenChange={change}
        {...props}
      />
    </MenuOpening.Provider>
  )
}

function DropdownMenuPortal({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
}

const OPENING_KEYS: readonly string[] = ['Enter', ' ', 'ArrowDown']

function DropdownMenuTrigger({
  onPointerDown,
  onKeyDown,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  const opening = React.useContext(MenuOpening)
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
      onPointerDown={event => {
        if (opening !== null) opening.opener.current = 'pointer'
        onPointerDown?.(event)
      }}
      onKeyDown={event => {
        onKeyDown?.(event)
        if (opening === null || event.defaultPrevented) return
        if (OPENING_KEYS.includes(event.key)) opening.opener.current = 'keys'
        if (event.key !== 'ArrowUp' || props.disabled === true) return
        event.preventDefault()
        opening.opener.current = 'last'
        opening.open()
      }}
    />
  )
}

const ITEMS = '[role^="menuitem"]:not([data-disabled])'

function keyedItem(content: HTMLElement, opener: Opener): HTMLElement | null {
  if (opener === 'last')
    return Array.from(content.querySelectorAll<HTMLElement>(ITEMS)).at(-1) ?? null
  return content.querySelector<HTMLElement>(`${ITEMS}[aria-checked="true"]`)
}

function DropdownMenuContent({
  ref,
  className,
  sideOffset = 4,
  children,
  onFocus,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  const presenceRef = usePresenceInert(ref)
  const opening = React.useContext(MenuOpening)
  const focusKeyed = (event: React.FocusEvent<HTMLDivElement>): void => {
    onFocus?.(event)
    if (opening === null || event.target !== event.currentTarget) return
    const opener = opening.opener.current
    opening.opener.current = 'pointer'
    if (event.defaultPrevented || opener === 'pointer') return
    const item = keyedItem(event.currentTarget, opener)
    if (item === null) return
    event.preventDefault()
    item.focus({ preventScroll: true })
  }
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        ref={presenceRef}
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        onFocus={focusKeyed}
        className={cn(
          'z-(--omne-layer-menu) max-h-(--radix-dropdown-menu-content-available-height) min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto bg-surface-overlay p-1 text-ink-primary',
          className,
        )}
        {...props}
      >
        <GlideMenu>{children}</GlideMenu>
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
}

function DropdownMenuItem({
  className,
  inset,
  variant = 'default',
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: 'default' | 'destructive'
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      data-glide-row=""
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-control min-h-(--omne-control-height) px-2 py-1.5 text-sm outline-hidden select-none focus:text-ink-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-8 data-[variant=destructive]:text-danger-ink data-[variant=destructive]:focus:text-danger-ink [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-ink-muted data-[variant=destructive]:*:[svg]:text-danger-ink!",
        className,
      )}
      {...props}
      data-control="row"
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-glide-row=""
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-control min-h-(--omne-control-height) py-1.5 pr-2 pl-8 text-sm outline-hidden select-none focus:text-ink-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...(checked === undefined ? {} : { checked })}
      {...props}
      data-control="row"
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <DoneIcon className="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return <DropdownMenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />
}

function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      data-glide-row=""
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-control min-h-(--omne-control-height) py-1.5 pr-2 pl-8 text-sm outline-hidden select-none focus:text-ink-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
      data-control="row"
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <DoneIcon className="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn('px-2 py-1.5 text-sm font-medium data-[inset]:pl-8', className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn('-mx-1 my-1 h-px bg-line-subtle', className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn('ml-auto text-xs tracking-widest text-ink-muted', className)}
      {...props}
    />
  )
}

function DropdownMenuSub({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      data-glide-row=""
      className={cn(
        "flex cursor-default items-center gap-2 rounded-control min-h-(--omne-control-height) px-2 py-1.5 text-sm outline-hidden select-none focus:text-ink-primary data-[inset]:pl-8 data-[state=open]:bg-hover data-[state=open]:text-ink-primary [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-ink-muted",
        className,
      )}
      {...props}
      data-control="row"
    >
      {children}
      <DisclosureIcon className="ml-auto size-4" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

function DropdownMenuSubContent({
  ref,
  className,
  children,
  onFocus,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  const presenceRef = usePresenceInert(ref)
  const focusChecked = (event: React.FocusEvent<HTMLDivElement>): void => {
    onFocus?.(event)
    if (event.defaultPrevented || event.target !== event.currentTarget) return
    const item = keyedItem(event.currentTarget, 'keys')
    if (item === null) return
    event.preventDefault()
    item.focus({ preventScroll: true })
  }
  return (
    <DropdownMenuPrimitive.SubContent
      ref={presenceRef}
      data-slot="dropdown-menu-sub-content"
      onFocus={focusChecked}
      className={cn(
        'z-(--omne-layer-menu) min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden bg-surface-overlay p-1 text-ink-primary',
        className,
      )}
      {...props}
    >
      <GlideMenu>{children}</GlideMenu>
    </DropdownMenuPrimitive.SubContent>
  )
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
