import type { ToolFailure } from '@omne-harness/tool-contract'

/** What a failure says of a run that asked for something: refused, the same question gets the same answer; or nothing yet. */
const SAYS: Readonly<Record<ToolFailure['kind'], 'refused' | 'nothing'>> = {
  denied: 'refused',
  invalid: 'refused',
  unsupported: 'refused',
  conflict: 'refused',
  'not-found': 'refused',
  'invalid-cursor': 'refused',
  unavailable: 'nothing',
  'commit-unknown': 'nothing',
  'stale-revision': 'nothing',
  'stale-instance': 'nothing',
  'not-settled': 'nothing',
}

function wordsOf(failure: ToolFailure): string {
  switch (failure.kind) {
    case 'denied':
      return `denied ${failure.action}`
    case 'conflict':
      return `conflict with operation ${failure.operation}`
    case 'invalid':
    case 'unsupported':
      return failure.reason
    default:
      return failure.kind
  }
}

/** Why what a run asked for is refused for good; null while it is not decided, and then the run asks again. */
export const refusalIn = (failure: ToolFailure): string | null =>
  SAYS[failure.kind] === 'refused' ? wordsOf(failure) : null
