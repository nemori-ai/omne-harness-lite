import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './dropdown-menu.tsx'

export type MenuPoint = Readonly<{ x: number; y: number }>

/** Where a menu a person asked an element for opens: at the pointer, or under the element when a key asked. */
export function menuPointOf(
  event: Readonly<{ clientX: number; clientY: number; currentTarget: Element }>,
): MenuPoint {
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
  const { clientX: x, clientY: y } = event
  return x >= left && x <= right && y >= top && y <= bottom ? { x, y } : { x: left, y: bottom }
}

/** The menu of a thing on the page, opened at a point: the same menu, items and keys as one under a button. */
export function PointMenu({
  open,
  at,
  label,
  onClose,
  onClosed,
  children,
}: {
  readonly open: boolean
  readonly at: MenuPoint
  readonly label: string
  readonly onClose: () => void
  /** The menu has shut and holds the focus no more: whoever opened it says where the focus goes. */
  readonly onClosed: () => void
  readonly children: ReactNode
}) {
  return (
    <DropdownMenu open={open} onOpenChange={next => (next ? undefined : onClose())}>
      {createPortal(
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            tabIndex={-1}
            style={{ position: 'fixed', left: at.x, top: at.y, width: 0, height: 0 }}
          />
        </DropdownMenuTrigger>,
        document.body,
      )}
      <DropdownMenuContent
        align="start"
        sideOffset={0}
        aria-label={label}
        onCloseAutoFocus={event => {
          event.preventDefault()
          onClosed()
        }}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
