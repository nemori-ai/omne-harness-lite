import type { Dispatch } from './values.ts'

/** Whether what a session dispatches is an inner step of a workflow, told by the dispatch that created that session; null when none did. */
export function dispatchesInnerSteps(
  origin: Pick<Dispatch, 'mode' | 'isInnerStep'> | null,
): boolean {
  if (origin === null || origin.mode === 'handoff') return false
  return origin.mode === 'workflow' || origin.isInnerStep
}
