import type { DeclarationChange, WorkSnapshot } from './values.ts'

type LoopChange = Extract<DeclarationChange, { kind: 'loop' }>

/** The loop definition a session has selected: its last selection, a cleared one included; before any, the loop it was created with; null when none. */
export function loopSelection(snapshot: Pick<WorkSnapshot, 'changes' | 'creation'>): string | null {
  const last = snapshot.changes?.findLast((change): change is LoopChange => change.kind === 'loop')
  return last === undefined ? (snapshot.creation.initialLoop?.name ?? null) : last.name
}
