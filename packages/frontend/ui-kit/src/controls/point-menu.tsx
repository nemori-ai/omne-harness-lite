import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './dropdown-menu.tsx'

export type MenuPoint = Readonly<{ x: number; y: number }>

export function menuPointOf(
  event: Readonly<{ clientX: number; clientY: number; currentTarget: Element }>,
): MenuPoint {
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
  const { clientX: x, clientY: y } = event
  return x >= left && x <= right && y >= top && y <= bottom ? { x, y } : { x: left, y: bottom }
}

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
