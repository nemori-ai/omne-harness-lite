import {
  compactionGeneration,
  type DurableEvidence,
  type Failure,
  type LoopCompaction,
  type LoopJournalCommit,
  type LoopRecordView,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { FactBody } from '../journal/facts.ts'
import { completeResponsibility, handledFact, responsibilityOf } from './commit-steps.ts'
import { invalid, sameValue } from './journal-handoff-checks.ts'
import type { LoopExecution } from './journal.ts'
import type { Stored } from './material-table.ts'

// A loop execution ends a compaction: the history adopts the message of the task its record asked for, or the
// compact call fails on it. Either way the commit processes the compaction result.

export type CompactionClose = Readonly<{
  facts(completion: DurableEvidence): readonly FactBody[]
  /** The joint participants asked: the context transition applies the view change itself. */
  kinds: readonly 'context-transition'[]
  /** The completion is the caller's when it processes the result, the commit's own when the history adopts it. */
  completion: DurableEvidence | null
  apply(revision: number, completion: DurableEvidence): void
}>

type Caller = LoopJournalCommit<unknown>['caller']
type Retained = (received: DurableEvidence) => Stored | undefined

export function compactionClose<P>(
  execution: LoopExecution,
  input: LoopJournalCommit<P>,
  extended: LoopRecordView,
  retained: Retained,
): Outcome<CompactionClose | null, Failure> {
  const { caller } = input
  if (caller.kind === 'context-transition') return adopted(execution, input, extended, retained)
  if (caller.kind !== 'custody' && caller.kind !== 'processed') return succeed(null)
  if (caller.result.producer.kind !== 'compaction') return succeed(null)
  if (caller.kind === 'custody')
    return fail(invalid('caller', 'a compaction result goes into custody by its own record'))
  return failed(execution, input, caller)
}

const inFlight = (view: LoopRecordView): LoopCompaction | undefined =>
  view.compactions.find(item => item.compact !== null && item.transition === null)

function adopted<P>(
  execution: LoopExecution,
  input: LoopJournalCommit<P>,
  extended: LoopRecordView,
  retained: Retained,
): Outcome<CompactionClose, Failure> {
  const { caller, handoff } = input
  if (caller.kind !== 'context-transition')
    throw new TypeError('adopted reads a context transition')
  const { value } = caller
  const consumed = {
    result: {
      producer: { kind: 'compaction' as const, task: value.task },
      version: value.result.version,
      delivery: null,
      source: value.result.evidence,
    },
    consumption: value.consumption,
  }
  const found = responsibilityOf(execution, consumed)
  if (!('ok' in found)) return found
  const current = inFlight(execution.loop.view)
  const adopting = extended.compactions.find(item => item.compact === current?.compact)
  if (
    current?.task == null ||
    !sameValue(current.task.task, value.task) ||
    current.task.consumption !== value.consumption ||
    adopting?.transition == null ||
    handoff?.kind !== 'resolve' ||
    !sameValue(handoff.outcome.record, adopting.transition) ||
    current.preparation.id !== value.preparation ||
    !sameValue(value.history, current.preparation.input.source) ||
    !sameValue(value.message.derivation, compactionGeneration(value.task)) ||
    !sameValue(found.ok.held.custody, value.received) ||
    found.ok.held.completion !== null
  )
    return fail(invalid('caller', 'the compaction result is not the one the record is compacting'))
  const kept = retained(value.received)
  const material = kept?.value
  if (
    kept?.execution !== execution.id ||
    material?.kind !== 'compaction' ||
    !sameValue(material.result, consumed.result) ||
    material.outcome.kind !== 'completed' ||
    !sameValue(material.outcome.message, value.message)
  )
    return fail(invalid('caller', 'the compaction message is not the durably retained result'))
  return succeed({
    facts: completion => [handledFact(consumed, completion, null)],
    kinds: ['context-transition'],
    completion: null,
    apply: (revision, completion) =>
      completeResponsibility(execution, consumed, found.ok, completion, revision),
  })
}

/** The answer a processed compaction result is fed with when it does not go on: a handoff, or a failure. */
export const endingAnswerOf = (caller: Readonly<{ compaction?: Readonly<{ ending: string }> }>) =>
  caller.compaction?.ending === 'handoff-advised' ? 'handed-off' : 'failed'

function failed<P>(
  execution: LoopExecution,
  input: LoopJournalCommit<P>,
  caller: Extract<Caller, { kind: 'processed' }>,
): Outcome<CompactionClose, Failure> {
  const consumed = { result: caller.result, consumption: caller.consumption }
  const found = responsibilityOf(execution, consumed)
  if (!('ok' in found)) return found
  const current = inFlight(execution.loop.view)
  const goesOn = caller.compaction !== undefined
  const ends = endingAnswerOf(caller)
  const answered = input.append.some(
    entry =>
      entry.kind === 'fed' &&
      entry.call === current?.compact &&
      (entry.answer.kind === ends
        ? entry.answer.consumption === caller.consumption
        : goesOn && entry.answer.kind === 'inline'),
  )
  if (current?.task?.consumption !== caller.consumption || !answered)
    return fail(
      invalid('caller', 'a compaction result is processed only with the answer that ends it'),
    )
  const known = found.ok.held.completion
  if (known !== null && !sameValue(known, caller.completion))
    return fail({ kind: 'conflict', operation: input.operation })
  return succeed({
    facts: completion => [handledFact(consumed, completion, null)],
    kinds: [],
    completion: caller.completion,
    apply: (revision, completion) =>
      completeResponsibility(execution, consumed, found.ok, completion, revision),
  })
}
