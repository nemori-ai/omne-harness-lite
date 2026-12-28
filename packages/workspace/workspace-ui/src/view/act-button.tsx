import { IconButton, LoadingIndicator } from '@omne-harness/ui-kit'
import { useRef, type ComponentProps } from 'react'

const SAME_PRESS_MS = 600

/** Does one thing to a row, and once that is done another in the same place: the second of two quick presses, or a
 *  key held down, was meant for the first and does nothing. */
export function ActButton({
  isBusy,
  onAct,
  children,
  ...look
}: Omit<ComponentProps<typeof IconButton>, 'onClick'> &
  Readonly<{ isBusy: boolean; onAct: () => void }>) {
  const pressedMs = useRef(Number.NEGATIVE_INFINITY)
  return (
    <IconButton
      {...look}
      aria-busy={isBusy || undefined}
      onClick={() => {
        const isAgain = performance.now() - pressedMs.current < SAME_PRESS_MS
        pressedMs.current = performance.now()
        if (!isBusy && !isAgain) onAct()
      }}
    >
      {isBusy ? <LoadingIndicator size="sm" /> : children}
    </IconButton>
  )
}
