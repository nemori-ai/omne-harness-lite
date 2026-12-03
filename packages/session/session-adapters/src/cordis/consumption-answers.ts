import type { Failure } from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { RunId, SessionFailure, WorkSnapshot } from '@omne-harness/session-contract'

// An execution Session no longer tracks, or one the Agent records answer settled, owes nothing more:
// its settlement proved every delivery is in the session log.
export const NOTHING_LEFT = Object.freeze({ progress: null, committed: false, waiting: 0 })

export function runOf(work: WorkSnapshot, execution: string): RunId | null {
  if (work.run.kind === 'active' && work.run.execution.execution === execution) return work.run.run
  return work.executions?.find(item => item.execution.execution === execution)?.run ?? null
}

// What a read of the Agent records answered, for a consumption: what may pass is unavailable, what
// will not pass is said once and not tried again.
export function agentFailure(read: string, failure: Failure): Outcome<never, SessionFailure> {
  switch (failure.kind) {
    case 'denied':
      return fail({ kind: 'denied', action: failure.action })
    case 'unavailable':
      return fail({ kind: 'unavailable', owner: failure.owner, diagnostic: failure.diagnostic })
    case 'not-ready':
    case 'busy':
    case 'changed':
    case 'commit-unknown':
      return fail({
        kind: 'unavailable',
        owner: 'agent-journal',
        diagnostic: `${read} answered ${failure.kind}`,
      })
    default:
      return fail({ kind: 'invalid', field: read, reason: failure.kind })
  }
}

export const settledOr = <T>(
  read: string,
  failure: Failure,
): Outcome<T | typeof NOTHING_LEFT, SessionFailure> =>
  failure.kind === 'terminal' ? succeed(NOTHING_LEFT) : agentFailure(read, failure)
