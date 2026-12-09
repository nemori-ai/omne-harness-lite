import type {
  Access,
  AgentConclusion,
  AgentExecutionId,
  AgentJournal,
  CommandReceipt,
  Failure,
} from '@omne-harness/agent-contract'
import { fail, type Outcome } from '@omne-harness/operation-result'
import { completeEvidence, semanticKey, sequenceOf } from './journal-values.ts'
import { copy, invalid } from './journal-handoff-checks.ts'
import type { Attempt, MemoryExecution } from './journal.ts'
import { endExecution, type LoopHooks } from './journal-loop.ts'
import { receiptIn, recognitionBatch, type reachedStamp } from './operation-answers.ts'

const answer = <R>(value: Outcome<R, Failure>): Attempt<R> => ({ kind: 'answer', value })

type EndingHooks<P> = Pick<
  LoopHooks<P>,
  'write' | 'recognized' | 'plannedReceipt' | 'appendEvents' | 'viewOf'
> &
  Readonly<{
    owned(
      input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
      action: string,
    ): Outcome<MemoryExecution, Failure>
    reached(execution: MemoryExecution, revision: number): ReturnType<typeof reachedStamp>
  }>

/** The two writes after which an execution can settle: the acknowledgement of its events, and its abandonment. */
export function endingWrites<P>(
  hooks: EndingHooks<P>,
): Pick<AgentJournal<P>, 'acknowledge' | 'abandon'> {
  return {
    acknowledge(input) {
      const key = semanticKey('acknowledge', input)
      return hooks.write('acknowledge', input, key, () => {
        const found = hooks.owned(input, 'acknowledge')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = hooks.recognized<CommandReceipt>(input, key)
        if (original !== undefined) return answer(original)
        const through = sequenceOf(input.through)
        if (through === undefined || through < 1 || through > execution.events.length)
          return answer(fail(invalid('through', 'beyond the emitted events')))
        if (through <= execution.acknowledged)
          return recognitionBatch(
            hooks.reached(execution, execution.acknowledgedAt),
            execution.acknowledgedAt,
            'applied',
          )
        return {
          kind: 'batch',
          facts: [{ kind: 'ack.through', sequence: through }],
          blobs: [],
          kinds: [],
          derive: receiptIn,
          project: (_batch, view) => {
            execution.acknowledged = through
            execution.acknowledgedAt = view.revision
            execution.revision = view.revision
          },
        }
      })
    },

    abandon(input) {
      const key = semanticKey('abandon', input)
      return hooks.write('abandon', input, key, () => {
        const found = hooks.owned(input, 'abandon')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = hooks.recognized<CommandReceipt>(input, key)
        if (original !== undefined) return answer(original)
        if (!completeEvidence(input.cause))
          return answer(fail(invalid('cause', 'incomplete evidence')))
        if (execution.state.kind === 'ended') {
          const owed = [...hooks.viewOf(execution.id).finish.obligations].filter(
            ([, o]) => !o.settled,
          )
          if (owed.length === 0) return answer(fail({ kind: 'terminal' }))
          return {
            kind: 'batch',
            facts: owed.map(([id, { category, item }]) => ({
              kind: 'finish.obligation',
              id,
              category,
              item,
              settled: true,
            })),
            blobs: [],
            kinds: [],
            derive: receiptIn,
            project: (_batch, view) => {
              execution.revision = view.revision
            },
          }
        }
        const conclusion: AgentConclusion = { kind: 'fail', cause: copy(input.cause) }
        const disposition = hooks.plannedReceipt(execution, input.operation, key).evidence
        return {
          kind: 'batch',
          facts: [{ kind: 'finish.ended', candidate: input.operation, conclusion, disposition }],
          blobs: [],
          kinds: [],
          derive: receiptIn,
          project: (_batch, view) => {
            execution.revision = view.revision
            endExecution(hooks.appendEvents, execution, conclusion, disposition)
          },
        }
      })
    },
  }
}
