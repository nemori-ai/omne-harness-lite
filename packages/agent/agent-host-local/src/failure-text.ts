import type { Failure } from '@omne-harness/agent-contract'

/** A failure as one line of a host record: what it names, never its free text beyond the diagnostic. */
export function failureText(failure: Failure): string {
  switch (failure.kind) {
    case 'unavailable':
      return `${failure.owner}: ${failure.diagnostic}`
    case 'denied':
      return `action ${failure.action}`
    case 'invalid':
      return `field ${failure.field}: ${failure.reason}`
    case 'commit-unknown':
    case 'conflict':
      return `operation ${failure.operation}`
    default:
      return failure.kind
  }
}
