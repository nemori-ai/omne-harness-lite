import type {
  Access,
  AgentEventBody,
  AgentExecutionId,
  AgentJournal,
  AgentOperationId,
  CommandReceipt,
  DurableEvidence,
  ExecutionMutation,
  Failure,
} from '@omne-harness/agent-contract'
import { fail, type Outcome } from '@omne-harness/operation-result'
import { copy, invalid, semanticKey, sequenceOf } from './journal-values.ts'
import type { Attempt, JournalWrite, MemoryExecution } from './journal.ts'

const answer = <R>(value: Outcome<R, Failure>): Attempt<R> => ({ kind: 'answer', value })

type EndingHooks<P> = Readonly<{
  write<R>(
    method: JournalWrite,
    input: ExecutionMutation<P>,
    key: string,
    prepare: () => Attempt<R>,
  ): Promise<Outcome<R, Failure>>
  owned(
    input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
    action: string,
  ): Outcome<MemoryExecution, Failure>
  recognized<R>(input: ExecutionMutation<P>, key: string): Outcome<R, Failure> | undefined
  recognition(
    execution: MemoryExecution,
    operation: AgentOperationId,
    revision: number,
    state: CommandReceipt['state'],
  ): CommandReceipt
  nextEvidence(execution: MemoryExecution, what: string, revision: number): DurableEvidence
  receiptOf(
    execution: MemoryExecution,
    operation: AgentOperationId,
    revision: number,
    evidence: DurableEvidence,
    state: CommandReceipt['state'],
  ): CommandReceipt
  appendEvents(
    execution: MemoryExecution,
    bodies: readonly AgentEventBody[],
    cause: DurableEvidence,
  ): void
}>

/** The two writes after which an execution can settle: the acknowledgement of its events, and its abandonment. */
export function endingWrites<P>(
  hooks: EndingHooks<P>,
): Pick<AgentJournal<P>, 'acknowledge' | 'abandon'> {
  return {
    abandon(input) {
      const key = semanticKey('abandon', input)
      return hooks.write('abandon', input, key, () => {
        const found = hooks.owned(input, 'abandon')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = hooks.recognized<CommandReceipt>(input, key)
        if (original !== undefined) return answer(original)
        if (execution.state.kind === 'ended') return answer(fail({ kind: 'terminal' }))
        const revision = execution.revision + 1
        const disposition = hooks.nextEvidence(execution, 'abandon', revision)
        const receipt = hooks.receiptOf(
          execution,
          input.operation,
          revision,
          disposition,
          'applied',
        )
        const conclusion = { kind: 'fail' as const, cause: copy(input.cause) }
        return {
          kind: 'write',
          value: receipt,
          receipt,
          apply: () => {
            execution.state = { kind: 'ended', conclusion, disposition }
            execution.revision = revision
            hooks.appendEvents(execution, [{ kind: 'ended', conclusion, disposition }], disposition)
          },
        }
      })
    },

    acknowledge(input) {
      const key = semanticKey('acknowledge', input)
      return hooks.write('acknowledge', input, key, () => {
        const found = hooks.owned(input, 'acknowledge')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = hooks.recognized<CommandReceipt>(input, key)
        if (original !== undefined) return answer(original)
        const through = sequenceOf(input.through)
        if (through === undefined || through < 1 || through > execution.events.length) {
          return answer(fail(invalid('through', 'beyond the emitted events')))
        }
        if (through <= execution.acknowledged) {
          const receipt = hooks.recognition(
            execution,
            input.operation,
            execution.acknowledgedAt,
            'applied',
          )
          return { kind: 'recognize', value: receipt, receipt }
        }
        const revision = execution.revision + 1
        const evidence = hooks.nextEvidence(execution, 'acknowledge', revision)
        const receipt = hooks.receiptOf(execution, input.operation, revision, evidence, 'applied')
        return {
          kind: 'write',
          value: receipt,
          receipt,
          apply: () => {
            execution.acknowledged = through
            execution.acknowledgedAt = revision
            execution.revision = revision
          },
        }
      })
    },
  }
}
