import type {
  AgentEventBody,
  AgentOperationId,
  DurableEvidence,
  EffectIntent,
  Failure,
  InputBatch,
  ProducedResult,
  StepId,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { blobOf, type Blob } from '../journal/decide.ts'
import { refOf, type FactBody, type ProducerCall } from '../journal/facts.ts'
import { controlStageOf } from './journal-controls.ts'
import { copy, invalid, sameValue } from './journal-handoff-checks.ts'
import { stepBegun } from './journal-open.ts'
import type { Attempt, JointCommitKind, MemoryExecution, ParticipantResponse } from './journal.ts'
import { JOURNAL_OWNER, semanticKey } from './journal-values.ts'

// The steps a checkpoint commit and a loop commit share: what they bring and what they consume.

type Results = MemoryExecution['results']
type Consumed = Readonly<{
  result: Results[number]['result']
  consumption: Results[number]['consumption']
}>
export type Responsibility = Readonly<{ index: number; held: Results[number] }>

/** The effects the execution does not know yet; a known action with another body conflicts. */
export function newEffectsOf(
  execution: Pick<MemoryExecution, 'effects'>,
  effects: readonly EffectIntent[],
  operation: AgentOperationId,
): Outcome<readonly EffectIntent[], Failure> {
  const added: EffectIntent[] = []
  for (const effect of effects) {
    const known = execution.effects.find(existing => existing.action === effect.action)
    if (known === undefined) added.push(effect)
    else if (semanticKey('effect', known) !== semanticKey('effect', effect))
      return fail({ kind: 'conflict', operation })
  }
  return succeed(added)
}

/** Where the execution keeps the consumer responsibility for the result a commit consumes. */
export function responsibilityOf(
  execution: Pick<MemoryExecution, 'results'>,
  consumed: Consumed,
): Outcome<Responsibility, Failure> {
  const index = execution.results.findIndex(
    item => sameValue(item.result, consumed.result) && item.consumption === consumed.consumption,
  )
  const held = execution.results[index]
  return held === undefined
    ? fail(invalid('caller', 'the result has no durable consumer responsibility'))
    : succeed({ index, held })
}

/** The responsibility is completed by the commit at this revision. */
export function completeResponsibility(
  execution: MemoryExecution,
  consumed: Consumed,
  { index, held }: Responsibility,
  completion: DurableEvidence,
  revision: number,
): void {
  execution.results[index] = { ...held, completion: copy(completion) }
  execution.resultRevisions.set(
    semanticKey('responsibility', [
      consumed.result.producer,
      consumed.result.version,
      consumed.consumption,
    ]),
    revision,
  )
}

export function producerCallOf(result: ProducedResult): ProducerCall {
  return {
    ...(result.producer.kind === 'compaction'
      ? { producer: 'compaction' as const, task: result.producer.task }
      : { producer: result.producer.kind, call: String(result.producer.call) }),
    version: result.version,
    delivery: result.delivery,
    source: copy(result.source),
  }
}

export const handledFact = (
  consumed: Consumed,
  evidence: DurableEvidence,
  step: StepId | null,
): FactBody => ({
  kind: 'result.handled',
  consumption: consumed.consumption,
  result: producerCallOf(consumed.result),
  stage: 'processed',
  evidence: copy(evidence),
  step,
})

/** The facts of the events a commit brings; a judged reply publishes its message itself. */
export function eventFacts(
  execution: Pick<MemoryExecution, 'controls'>,
  events: readonly AgentEventBody[],
  at: Readonly<{
    step: StepId
    evidence: DurableEvidence
    taken: (batch: InputBatch) => StepId
    publishes: boolean
  }>,
): Readonly<{ facts: FactBody[]; blobs: Blob[] }> {
  const facts: FactBody[] = []
  const blobs: Blob[] = []
  const { step } = at
  for (const body of events) {
    if (body.kind === 'input-taken') facts.push(stepBegun(at.taken(body.batch), body.batch))
    if (body.kind === 'waiting') {
      blobs.push(blobOf(body.waits))
      facts.push({ kind: 'wait.entered', step, waits: refOf(body.waits) })
    }
    if (body.kind === 'message' && at.publishes) {
      blobs.push(blobOf(body.message))
      facts.push({
        kind: 'message.published',
        step,
        message: refOf(body.message),
        source: copy(body.source),
      })
    }
    if (body.kind === 'producer') facts.push(handledFact(body, at.evidence, step))
    if (body.kind === 'control') {
      const record = execution.controls.find(item => item.operation === body.operation)
      if (record !== undefined)
        facts.push(controlStageOf(record, body.stage, body.state, copy(body.source), step))
    }
  }
  return { facts, blobs }
}

/** How a joint participant answers the commit, as the test queued it; undefined when it joins. */
export function participation<R>(
  responses: Map<JointCommitKind, ParticipantResponse[]>,
  kind: JointCommitKind,
): Attempt<R> | undefined {
  const response = responses.get(kind)?.shift() ?? 'participate'
  const refuse = (failure: Failure): Attempt<R> => ({ kind: 'answer', value: fail(failure) })
  switch (response) {
    case 'participate':
      return undefined
    case 'fail':
      return refuse({
        kind: 'unavailable',
        owner: JOURNAL_OWNER,
        diagnostic: `${kind} participant failed`,
      })
    case 'fail-unknown':
      return { kind: 'unknown' }
    case 'conflict':
      return refuse({ kind: 'changed' })
    case 'unsupported':
      return refuse({ kind: 'unsupported' })
    default: {
      const _exhaustive: never = response
      return _exhaustive
    }
  }
}

export const intendedFacts = (effects: readonly EffectIntent[], step: StepId): FactBody[] =>
  effects.map(effect => ({
    kind: 'call.intended',
    action: effect.action,
    step,
    pending: copy(effect.pending),
    authority: copy(effect.authority),
    request: null,
  }))
