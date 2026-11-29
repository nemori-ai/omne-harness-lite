import type {
  AgentJournal,
  ExecutionMutation,
  Failure,
  LoopJournalOpen,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SessionCheck } from '@omne-harness/session-storage-sql/participants'
import { askedEnd } from '../testing/execution-progress.ts'
import type { JournalWrite, MemoryExecution } from '../testing/journal.ts'
import { admittedInput, openedInputs } from './admitted-inputs.ts'

type CheckScope = Omit<Extract<SessionCheck, { kind: 'attach' }>, 'kind' | 'grant'>
type OpenInput<P> = Parameters<AgentJournal<P>['open']>[0] | LoopJournalOpen<P>

/** The writes whose whole part in a Session commit is the check they ask. */
export const CHECK_ONLY: ReadonlySet<JournalWrite> = new Set([
  'open',
  'openLoop',
  'attach',
  'submit',
  'tryFinish',
])

/** What Session checks in the commit of an Agent write; null when the write asks no check. */
export function sessionCheckOf<P>(
  method: JournalWrite,
  input: ExecutionMutation<P>,
  scope: CheckScope,
  executions: Iterable<MemoryExecution>,
): Outcome<SessionCheck | null, Failure> {
  switch (method) {
    case 'openLoop':
    case 'open': {
      const value = input as OpenInput<P>
      const initial = openedInputs(value.originals)
      if (value.runtime.grant === null || initial === null)
        return fail({ kind: 'denied', action: 'open' })
      return succeed({ ...scope, kind: 'open', grant: value.runtime.grant, initial })
    }
    case 'attach': {
      const { grant } = input as Parameters<AgentJournal<P>['attach']>[0]
      if (grant === null) return fail({ kind: 'denied', action: 'attach' })
      return succeed({ ...scope, kind: 'attach', grant })
    }
    case 'submit': {
      const value = admittedInput((input as Parameters<AgentJournal<P>['submit']>[0]).value)
      if (value === null) return fail({ kind: 'denied', action: 'submit' })
      return succeed({ ...scope, kind: 'submit', value })
    }
    case 'tryFinish':
    case 'appendLoop': {
      const ended = askedEnd(method, input, executions)
      return succeed(ended === null ? null : { ...scope, kind: 'finish', ...ended })
    }
    default:
      return succeed(null)
  }
}
