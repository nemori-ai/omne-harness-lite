import { useId } from 'react'
import { useRedrawn } from '../redraw/redraw.ts'
import { STATE_LABELS } from './ai/state-labels.ts'
import { RESTING, WRITING } from './loading-ink.ts'
import { InkDrop, useLoopPause } from './loading-state.tsx'

export type WorkKind = 'working' | 'awaitingBackground'

const STROKES = { working: WRITING, awaitingBackground: RESTING } as const

/** What an agent out of sight is doing, by the way its ink moves: at work a line is written over and over; with only
 *  background work left, a drop slowly wets and dries. An agent at rest has no mark. */
export function WorkMark({ kind }: { readonly kind: WorkKind }): React.JSX.Element {
  const element = useLoopPause<HTMLSpanElement>(true)
  const id = useId()
  return useRedrawn('piece', 'work-mark', { kind }, () => (
    <span className="omne-work" data-work={kind}>
      <span ref={element} aria-hidden="true" className="omne-work-ink">
        <svg viewBox="0 0 24 24" fill="currentColor" focusable="false">
          <InkDrop drop={STROKES[kind]} turn={0} mask={`omne-work-${id}`} />
        </svg>
      </span>
      {STATE_LABELS[kind]}
    </span>
  ))
}
