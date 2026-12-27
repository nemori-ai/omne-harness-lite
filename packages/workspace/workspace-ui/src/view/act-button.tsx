import { IconButton, LoadingIndicator } from '@omne-harness/ui-kit'
import { useRef, type ComponentProps } from 'react'

const SAME_PRESS_MS = 600

/** Does one thing to a row. Once that is done it does another in the same place, which it takes no press for at
 *  first: the second of two quick ones was meant for the first. */
export function ActButton({
  act,
  isBusy,
  onAct,
  children,
  ...look
}: Omit<ComponentProps<typeof IconButton>, 'onClick'> &
  Readonly<{ act: string; isBusy: boolean; onAct: () => void }>) {
  const now = useRef({ act, sinceMs: Number.NEGATIVE_INFINITY })
  if (now.current.act !== act) now.current = { act, sinceMs: performance.now() }
  return (
    <IconButton
      {...look}
      aria-busy={isBusy || undefined}
      onClick={() => {
        if (!isBusy && performance.now() - now.current.sinceMs >= SAME_PRESS_MS) onAct()
      }}
    >
      {isBusy ? <LoadingIndicator size="sm" /> : children}
    </IconButton>
  )
}
