import type {
  DurableEvidence,
  Failure,
  HandoffDecision,
  HandoffOutcome,
  LoopJournalCommit,
  ModelReplyAdmission,
  PendingHandoff,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { blobOf, refOf, type Blob, type FactBody } from '../journal/index.ts'
import { copy, handoffRecord, invalid, sameValue, undetermined } from './journal-handoff-checks.ts'
import type { HandoffRecord, MemoryExecution } from './journal.ts'
import { completeEvidence, revisionOf } from './journal-values.ts'
import { admit, knownAdmission, type AdmissionScope } from './reply-admissions.ts'

// A message a loop execution writes is handed off: prepared in a commit of its own, judged by message admission,
// resolved in the commit that applies it; a model reply's admission is recorded with it.

type HandoffLanding = Readonly<{
  facts: readonly FactBody[]
  blobs: readonly Blob[]
  /** Whether the message events publish themselves; a judged reply publishes its message with its admission. */
  publishes: boolean
  apply(revision: number): void
}>
export type Landing = (
  revision: number,
  evidence: DurableEvidence,
  scope: AdmissionScope,
) => HandoffLanding

const NONE: Landing = () => ({ facts: [], blobs: [], publishes: true, apply: () => {} })

/** The handoff of this execution prepared and not yet resolved. */
export function pendingHandoff(execution: MemoryExecution): PendingHandoff | null {
  const open = execution.handoffs.find(
    record => record.request.kind === 'execution' && undetermined(record),
  )
  return open?.request.kind === 'execution' ? copy(open.request) : null
}

export function checkedHandoff<P>(
  execution: MemoryExecution,
  input: LoopJournalCommit<P>,
): Outcome<Landing, Failure> {
  const change = input.handoff
  if (change === undefined)
    return input.replyAdmission === undefined
      ? succeed(NONE)
      : fail(invalid('replyAdmission', 'a reply admission comes with the handoff it judges'))
  return change.kind === 'prepare'
    ? prepared(execution, input, change.request)
    : resolved(execution, input, change.outcome)
}

function prepared<P>(
  execution: MemoryExecution,
  input: LoopJournalCommit<P>,
  request: PendingHandoff,
): Outcome<Landing, Failure> {
  const { reference } = request
  if (reference.execution !== execution.id)
    return fail(invalid('handoff', 'the request is not of this execution'))
  if (pendingHandoff(execution) !== null)
    return fail(invalid('handoff', 'another handoff is not resolved yet'))
  if (request.predecessor !== input.expected)
    return fail(invalid('handoff', 'the predecessor of P is the expected revision'))
  if (request.predecessorHandoff !== null)
    return fail(invalid('handoff', 'a loop execution prepares each handoff on its own'))
  if (handoffRecord(execution, reference) !== undefined)
    return fail(invalid('handoff', 'the H is already prepared'))
  const alone =
    input.append.length === 0 &&
    input.events.length === 0 &&
    input.effects.length === 0 &&
    input.caller.kind === 'none' &&
    input.replyAdmission === undefined
  if (!alone) return fail(invalid('handoff', 'a handoff is prepared in a commit of its own'))
  return succeed((_revision, evidence) => ({
    facts: [
      {
        kind: 'handoff.prepared',
        handoff: copy(reference),
        step: request.position.step,
        request: refOf(request),
        prepared: evidence,
      },
    ],
    blobs: [blobOf(request)],
    publishes: true,
    apply: () => {
      execution.handoffs.push({
        handoff: copy(reference),
        request: copy(request),
        prepared: evidence,
        resolution: null,
        history: { kind: 'pending' },
      })
    },
  }))
}

function resolved<P>(
  execution: MemoryExecution,
  input: LoopJournalCommit<P>,
  outcome: HandoffOutcome,
): Outcome<Landing, Failure> {
  const { request, decision } = outcome
  if (request.kind !== 'execution')
    return fail(invalid('handoff', 'a loop execution applies its own requests only'))
  const record = handoffRecord(execution, request.reference)
  if (record === undefined || !sameValue(record.request, request))
    return fail(invalid('handoff', 'the outcome does not name the prepared request'))
  if (!undetermined(record))
    return fail(invalid('handoff', 'the H already has its history disposition'))
  const applied = appliedMessage(input, outcome, request)
  if (applied !== null) return fail(applied)
  const reply = replyOf(execution, input, outcome)
  if ('failure' in reply) return reply
  return succeed((revision, evidence, scope) => {
    const admitted =
      reply.ok === null
        ? null
        : admit(scope, execution.admissionLedger, reply.ok, revision, evidence)
    const judged = admitted === null ? null : judgedReply(execution, outcome, admitted, evidence)
    return {
      facts: [
        {
          kind: 'handoff.resolved',
          handoff: copy(request.reference),
          resolution: 'recorded',
          outcome: refOf(outcome),
          history: adopted(request, decision) ? evidence : null,
        },
        ...(judged?.facts ?? []),
      ],
      blobs: [blobOf(outcome), ...(judged?.blobs ?? [])],
      publishes: admitted === null,
      apply: at => {
        settle(record, outcome, adopted(request, decision), input.operation, at)
        if (admitted === null) return
        execution.admissions = [...execution.admissions, admitted.record]
        execution.admissionLedger = admitted.ledger
      },
    }
  })
}

function judgedReply(
  execution: MemoryExecution,
  outcome: HandoffOutcome,
  admitted: ReturnType<typeof admit>,
  evidence: DurableEvidence,
): Pick<HandoffLanding, 'facts' | 'blobs'> {
  const { decision } = outcome
  if (admitted.record.basis === null) throw new TypeError('a new reply admission has no basis')
  const message = decision.kind === 'prepared' ? decision.message : null
  return {
    facts: [
      {
        kind: 'reply.judged',
        sequence: execution.admissionLedger.projection.sequence + 1,
        fact: copy(admitted.record.fact),
        basis: admitted.record.basis,
        publication: evidence,
        message: message === null ? null : refOf(message),
        source: decision.kind === 'prepared' ? copy(decision.admission) : null,
        history: copy(outcome.record),
      },
    ],
    blobs: message === null ? [] : [blobOf(message)],
  }
}

// An admitted message enters history once; a rejected one does not, nor a transition admission rewrote (SPEC 217).
function adopted(request: PendingHandoff, decision: HandoffDecision): boolean {
  if (decision.kind === 'rejected') return false
  return (
    request.source.kind !== 'context-transition' || sameValue(decision.message, request.candidate)
  )
}

function appliedMessage<P>(
  input: LoopJournalCommit<P>,
  outcome: HandoffOutcome,
  request: PendingHandoff,
): Failure | null {
  const { decision } = outcome
  const { caller } = input
  const published = (message: unknown) =>
    input.events.filter(event => event.kind === 'message' && sameValue(event.message, message))
  if (decision.kind === 'rejected' || !adopted(request, decision))
    return published(request.candidate).length > 0 ||
      (decision.kind === 'prepared' && published(decision.message).length > 0) ||
      caller.kind === 'message' ||
      caller.kind === 'context-transition'
      ? invalid('events', 'a candidate the history does not adopt does not enter it')
      : null
  const [event, ...more] = published(decision.message)
  if (more.length > 0 || event?.kind !== 'message' || !sameValue(event.source, decision.admission))
    return invalid('events', 'an admitted message is published once, under its admission')
  if (request.source.kind === 'context-transition')
    return caller.kind === 'context-transition' &&
      sameValue(caller.value, request.source.transition) &&
      sameValue(caller.admission, decision.admission)
      ? null
      : invalid('caller', 'the history adopts the transition the H prepared')
  return caller.kind === 'message' &&
    sameValue(caller.message, decision.message) &&
    sameValue(caller.source, outcome.record) &&
    sameValue(caller.admission, decision.admission)
    ? null
    : invalid('caller', 'the message commit does not match the outcome of the H')
}

// A model reply's outcome comes with its admission fact; the same fact again is recognized, not counted twice.
function replyOf<P>(
  execution: MemoryExecution,
  input: LoopJournalCommit<P>,
  outcome: HandoffOutcome,
): Outcome<ModelReplyAdmission | null, Failure> {
  const { request } = outcome
  const fact = input.replyAdmission
  if (request.kind !== 'execution' || request.source.kind !== 'model-reply')
    return fact === undefined
      ? succeed(null)
      : fail(invalid('replyAdmission', 'only a model reply has an admission fact'))
  if (fact === undefined || !judges(fact, outcome, request.source))
    return fail(
      invalid('replyAdmission', 'the admission fact is incomplete or does not match the H'),
    )
  const known = knownAdmission(execution.admissions, fact)
  if (known !== undefined && known.fact.decision !== fact.decision)
    return fail({ kind: 'conflict', operation: input.operation })
  return succeed(known === undefined ? copy(fact) : null)
}

function judges(
  fact: ModelReplyAdmission,
  { decision }: HandoffOutcome,
  source: Extract<PendingHandoff['source'], { kind: 'model-reply' }>,
): boolean {
  const prepared = decision.kind === 'prepared'
  return (
    Boolean(fact.step && fact.action) &&
    completeEvidence(fact.source) &&
    fact.call === source.call &&
    fact.resultVersion === source.result.version &&
    fact.decision === (prepared ? 'admitted' : 'rejected') &&
    sameValue(fact.source, prepared ? decision.admission : decision.evidence)
  )
}

function settle(
  record: HandoffRecord,
  outcome: HandoffOutcome,
  entered: boolean,
  operation: LoopJournalCommit<unknown>['operation'],
  revision: number,
): void {
  record.resolution = { kind: 'recorded', outcome: copy(outcome) }
  record.history = entered
    ? { kind: 'committed', operation, revision: revisionOf(revision) }
    : { kind: 'not-applicable' }
}
