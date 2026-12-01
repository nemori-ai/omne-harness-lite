import { useRef } from 'react'

import { useArrival, useSettleCue } from '../motion/motion.ts'
import { STATE_LABELS } from './ai/state-labels.ts'
import { cn } from '../lib/utils.ts'
import { DoneIcon } from '../icons/index.ts'

export function SaveReceipt({
  at,
  className,
}: {
  readonly at: number | string | undefined
  readonly className?: string
}): React.JSX.Element | null {
  return at === undefined ? null : <SavedWord at={at} className={className} />
}

function SavedWord({
  at,
  className,
}: {
  readonly at: number | string
  readonly className?: string | undefined
}): React.JSX.Element {
  const node = useRef<HTMLSpanElement>(null)
  useArrival(node)
  useSettleCue(node, at)
  return (
    <span
      ref={node}
      role="status"
      className={cn('omne-save-receipt', className)}
      data-testid="save-receipt"
    >
      <DoneIcon aria-hidden="true" />
      <span className="sr-only">{STATE_LABELS.saved}</span>
    </span>
  )
}
