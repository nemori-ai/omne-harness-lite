import type { DeclarationChange, WorkSnapshot } from './values.ts'

type LoopChange = Extract<DeclarationChange, { kind: 'loop' }>

/** The loop definition a session has selected: the name of its last selection; null when none is. */
export function loopSelection(snapshot: Pick<WorkSnapshot, 'changes'>): string | null {
  return (
    snapshot.changes?.findLast((change): change is LoopChange => change.kind === 'loop')?.name ??
    null
  )
}
