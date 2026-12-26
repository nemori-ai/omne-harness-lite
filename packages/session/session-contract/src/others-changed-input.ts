import type { InputId } from './identity.ts'
import { digestOf } from './operations.ts'
import type { OthersChanges } from './others-changes.ts'

const PREFIX = 'oc_'

/** One that a Run left behind waits for the next one; it is no work of its own. */
export const isOthersChangedInput = (input: string): boolean => input.startsWith(PREFIX)

/** One telling is named by the session, the places it starts and ends at, and what it tells of. */
export function othersChangedInput(
  session: string,
  { from, heard, changes }: Pick<OthersChanges, 'from' | 'heard' | 'changes'>,
): InputId {
  const told = changes.map(({ id }) => id)
  return `${PREFIX}${digestOf({ kind: 'others-changed', session, from, heard, told })}` as InputId
}
