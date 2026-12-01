import { pendingCalls } from './pending.ts'
import { controlStageOf, controlTarget, type ToolControlRecord } from './journal-controls.ts'
import { canonical, copySharingKept } from './canonical.ts'
import { stepOf } from './execution-progress.ts'
import type { JournalCell, TransactionAnswer } from './root.ts'
import { landOnce } from './closed-items.ts'
import { landEntry } from './closed-rows.ts'
import { eventPage } from './event-pages.ts'
import {
  admissionScopeOf,
  originLedger,
  type AdmissionRecord,
  type AdmissionLedger,
  type AdmissionScope,
} from './reply-admissions.ts'
import { closedBindingOf } from './binding-targets.ts'
import { createInputRanges } from './input-ranges.ts'
import {
  fixAnswer,
  keptAnswer,
  operationAnswer,
  reachedStamp,
  receiptIn,
  recognitionBatch,
  recognitionOf,
  recognizedAnswer,
  restoredAnswer,
  type AnswerKeeping,
} from './operation-answers.ts'
import type {
  AcceptedInput,
  AgentLoopJournal,
  LoopJournalCommit,
  LoopJournalOpen,
  InputBatch,
  LoopRecordEntry,
  LoopRecordView,
  StepId,
  AgentEvent,
  AgentEventBody,
  AgentExecutionId,
  AgentJournal,
  AgentOperationId,
  Authority,
  CallerCommit,
  CommandReceipt,
  Reply,
  ConsumptionId,
  ControlRecord,
  ControlStage,
  EffectIntent,
  ReceivedEntry,
  DurableEvidence,
  ExecutionControl,
  ExecutionHandoff,
  ExecutionMutation,
  ExecutionRevision,
  ExecutionState,
  Failure,
  HandoffReference,
  HandoffRequest,
  HandoffResolution,
  InputId,
  OriginalInputAcceptance,
  ResultResponsibility,
  Adoption,
  Access,
  AgentJournalEntry,
  AgentReceivedProvider,
} from '@omne-harness/agent-contract'
import { decodeAgentExecutionId, decodeAgentOperationId } from '@omne-harness/agent-contract'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import {
  resolveToolInvocationRef,
  resolveToolOperationRef,
  type ToolInvocationParts,
  type ToolInvocationRef,
  type ToolOperationParts,
  type ToolOperationRef,
} from '@omne-harness/tool-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type { ModelReceptionTargets, ToolReceptionTargets } from './reception-targets.ts'
import { createJournalReceiving, type JournalReceivingControls } from './journal-receiving.ts'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  completeEvidence,
  attachmentIdOf,
  batchIdOf,
  frozenSet,
  journalEvidence,
  operationText,
  revisionOf,
  semanticKey,
  sequenceOf,
  JOURNAL_OWNER,
  activeAttachment,
  latestAttachment,
} from './journal-values.ts'
import {
  advances,
  answer as answerOf,
  batchEvidence,
  batchOf as buildBatch,
  blobOf,
  emptyExecutionView,
  receiptOf as batchReceiptOf,
  refOf,
  type Answer,
  type Blob,
  type ExclusionReason,
  type ExecutionView,
  type FactBody,
  type ParticipationKind,
  type PublishedBatch,
  type ResultStage,
} from '../journal/index.ts'
import {
  copy,
  heldHandoff,
  acceptedInput,
  inputAcceptanceOf,
  invalid,
  sameEvidence,
  sameValue,
} from './journal-handoff-checks.ts'
import { initialInputs, inputHandoff, openedExecution, openRefusal } from './journal-open.ts'
import { participation, producerCallOf } from './commit-steps.ts'
import { createLoopJournal } from './journal-loop.ts'

export type JointCommitKind = Exclude<CallerCommit['kind'], 'none'>

export type JournalWrite =
  | 'openLoop'
  | 'appendLoop'
  | 'attach'
  | 'detach'
  | 'submit'
  | 'control'
  | 'acknowledge'
  | 'recordResult'
  | 'recordControl'
  | 'received'
  | 'record'
  | 'preserve'

/** The writes that can join the Session in their own commit, through their caller. */
export type JointWrite = 'appendLoop' | 'recordResult'

export function writeCaller<P>(input: ExecutionMutation<P>, method: JointWrite): CallerCommit {
  return method === 'recordResult'
    ? (input as Parameters<AgentJournal<P>['recordResult']>[0]).transfer
    : (input as LoopJournalCommit<P>).caller
}

export type JournalRead = 'loadLoop' | 'status' | 'inputs' | 'query' | 'read'

type WriteFault =
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'commit-unknown'; outcome: 'applied' | 'dropped' | 'pending' }>

export type ParticipantResponse =
  | 'participate'
  | 'fail'
  | 'fail-unknown'
  | 'conflict'
  | 'unsupported'

type Qualification<P, X> = (input: Access<P> & X) => boolean

export type JointDecision = Readonly<{ evidence: DurableEvidence; digest: string }>

export const outrunParticipation: Failure = {
  kind: 'unavailable',
  owner: 'session-qualification',
  diagnostic:
    'the execution revision advanced after the Session decision; this call committed nothing and can be retried',
}

export type MemoryAgentJournalOptions<P> = Readonly<{
  prepareResult?: (input: ExecutionMutation<P>, method: JointWrite) => Promise<Failure | undefined>

  qualifyParticipation?: (
    input: ExecutionMutation<P>,
    method: JointWrite,
    receipt: CommandReceipt,
  ) => Promise<Outcome<JointDecision, Failure>>

  participates?: (input: ExecutionMutation<P>, method: JointWrite) => boolean

  retainedToolInvocationFaults?: boolean

  participants?: Iterable<JointCommitKind>

  grant?: Qualification<
    P,
    Readonly<{ execution: AgentExecutionId; grant: DurableEvidence; method: 'openLoop' | 'attach' }>
  >

  custodian?: Qualification<P, Readonly<{ execution: AgentExecutionId }>>

  observer?: Qualification<P, Readonly<{ execution: AgentExecutionId }>>

  readLimit?: number

  eventSchema?: Adoption

  replyAdmissionRule?: Adoption
}>

export type MemoryAgentJournal<P> = Readonly<{
  port: AgentJournal<P>
  loopPort: AgentLoopJournal<P>
  status(input: Access<P> & Readonly<{ execution: AgentExecutionId }>): Reply<ExecutionStatus>
  provider: AgentReceivedProvider<P, ContentBlock> & {
    received: NonNullable<AgentReceivedProvider<P, ContentBlock>['received']>
  }
  targets: ModelReceptionTargets<P>
  toolTargets: ToolReceptionTargets<P>
  receiving: JournalReceivingControls<P>
  durability: 'none'

  setRetainedToolInvocationFault(
    input: Readonly<{
      tenant: TenantId
      execution: AgentExecutionId
      control: AgentOperationId
      fault: Readonly<{ kind: 'malformed' }> | null
    }>,
  ):
    | Readonly<{ kind: 'applied' }>
    | Readonly<{ kind: 'cleared' }>
    | Readonly<{
        kind: 'rejected'
        reason: 'disabled' | 'invalid-input' | 'target-unavailable' | 'not-tool-control'
      }>

  failNext(method: JournalWrite, fault: WriteFault): void

  failNextRead(method: JournalRead): void

  respond(kind: JointCommitKind, response: ParticipantResponse): void

  settle(
    execution: AgentExecutionId,
    operation: AgentOperationId,
    outcome: 'applied' | 'dropped',
    tenant?: TenantId,
  ): boolean

  applyRetention(execution: AgentExecutionId, tenant?: TenantId): number
}>

export type Attachment = {
  authority: Authority
  grant: DurableEvidence | null
  status: 'active' | 'detached' | 'superseded'
  handoff: DurableEvidence | null
  handoffRevision: number
}

export const DEFAULT_EVENT_SCHEMA: Adoption = Object.freeze({
  owner: JOURNAL_OWNER,
  name: 'agent-event',
  revision: '1',
  digest: 'memory:agent-event',
})

export const DEFAULT_REPLY_ADMISSION_RULE: Adoption = Object.freeze({
  owner: JOURNAL_OWNER,
  name: 'reply-admission-projection',
  revision: '1',
  digest: 'memory:reply-admission-projection',
})

export type ExecutionCommon = {
  id: AgentExecutionId
  tenant: TenantId
  revision: number
  state: ExecutionState
  attachments: Attachment[]
  inputs: AcceptedInput[]
  inputRevisions: Map<InputId, number>

  events: AgentEvent[]
  retainedFrom: number
  acknowledged: number
  acknowledgedAt: number
  controls: ControlRecord[]
  results: ResultResponsibility[]
  resultRevisions: Map<string, number>
  effects: EffectIntent[]

  stageReceipts: Map<string, CommandReceipt>

  admissions: (AdmissionRecord | undefined)[]
  admissionLedger: AdmissionLedger
  entries: AgentJournalEntry[]
  // Every entry each consumption it still holds received, in order.
  deliveries: Map<ConsumptionId, readonly ReceivedEntry[]>
  handoffs: HandoffRecord[]
  effectOperations: Map<string, AgentOperationId>
  serial: number
}

export type LoopProgress = {
  entries: LoopRecordEntry[]
  view: LoopRecordView
  definition: Adoption
  step: StepId
  inputBatch: InputBatch | null
}
/** An execution recorded before loop records keeps none (`loop` is null): every loop read answers it invalid. */
export type ExecutionProgress = { loop: LoopProgress | null }
export type MemoryExecution = ExecutionCommon & ExecutionProgress
export type LoopExecution = ExecutionCommon & { loop: LoopProgress }
export const keepsLoop = (execution: MemoryExecution): execution is LoopExecution =>
  execution.loop !== null
export type ExecutionStatus = Readonly<{
  revision: ExecutionRevision
  output: Readonly<{ emittedThrough: string | null; acknowledgedThrough: string | null }>
}>

export type HandoffRecord = {
  handoff: HandoffReference
  request: HandoffRequest
  prepared: DurableEvidence | null
  resolution: Extract<HandoffResolution, { kind: 'recorded' | 'excluded' }> | null
  history: ExecutionHandoff['history']
}

type Execution = MemoryExecution

type Committed = Readonly<{
  kind: 'committed'
  key: string
  value: unknown
  receipt: CommandReceipt
  match?: string
}>
type Excluded = Readonly<{
  kind: 'excluded'
  key: string
  execution: AgentExecutionId
  operation: AgentOperationId
  reason: ExclusionReason
  evidence: DurableEvidence
}>
type Rejected = Readonly<{
  kind: 'rejected'
  key: string
  failure: Extract<Failure, { kind: 'conflict' }>
  audit: DurableEvidence
  revision: ExecutionRevision
}>
type Pending = Readonly<{
  kind: 'pending'
  key: string
  tenant: TenantId
  execution: AgentExecutionId
  operation: AgentOperationId
  run: () => void
  drop?: () => void
}>
export type OperationRecord = Committed | Rejected | Excluded | Pending

export type Attempt<R> =
  | Readonly<{ kind: 'answer'; value: Outcome<R, Failure> }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{
      kind: 'batch'
      facts: readonly FactBody[]
      blobs: readonly Blob[]
      kinds: readonly ParticipationKind[]
      derive: (answer: Answer) => R
      project: (batch: PublishedBatch, view: ExecutionView) => void
      receiptState?: CommandReceipt['state']
      // What else a repeat under another key may match to be recognized, kept with the answer.
      match?: string
    }>
  | Readonly<{
      kind: 'reject'
      failure: Extract<Failure, { kind: 'conflict' }>
      audit: DurableEvidence
      facts: readonly FactBody[]
      project: (batch: PublishedBatch, view: ExecutionView) => void
    }>

const CALL_STAGES: ReadonlySet<ControlStage> = new Set([
  'intent-established',
  'producer-confirmed',
  'physically-stopped',
  'duty-released',
])
const STAGES: Readonly<Record<ExecutionControl['kind'], ReadonlySet<ControlStage>>> = {
  'interrupt-model': CALL_STAGES,
  'interrupt-tool': CALL_STAGES,
  'background-tool': CALL_STAGES,
  'release-tool': CALL_STAGES,
  'withdraw-tool': CALL_STAGES,
  cancel: new Set([
    'intent-established',
    'qualification-revoked',
    'producer-confirmed',
    'physically-stopped',
    'duty-released',
  ]),
  suspend: new Set(['intent-established', 'qualification-revoked', 'duty-released']),
}

const answer = <R>(value: Outcome<R, Failure>): Attempt<R> => ({ kind: 'answer', value })
type Opened = Readonly<{ receipt: CommandReceipt; authority: Authority }>
const openedIn = (derived: Answer): Opened => {
  if (derived.kind !== 'authority') throw new TypeError('an open answers its Authority')
  return { receipt: derived.receipt, authority: derived.authority }
}
const denied = (action: string): Failure => ({ kind: 'denied', action })
const conflict = (operation: AgentOperationId): Extract<Failure, { kind: 'conflict' }> => ({
  kind: 'conflict',
  operation,
})

function sameResultKey(
  left: ResultResponsibility['result'],
  right: ResultResponsibility['result'],
) {
  return canonical(left.producer) === canonical(right.producer) && left.version === right.version
}

function isToolControl(record: ControlRecord): record is ToolControlRecord {
  return record.command.kind.endsWith('-tool')
}
const MALFORMED_RETAINED_TOOL_INVOCATION =
  'memory-journal:malformed-retained-tool-invocation' as ToolInvocationRef

function exactDataFields(value: unknown, fields: readonly string[]): boolean {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  const keys = Reflect.ownKeys(value)
  return (
    keys.length === fields.length &&
    fields.every(field => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      return descriptor !== undefined && 'value' in descriptor
    })
  )
}

type RetainedFaultInput = Parameters<
  MemoryAgentJournal<unknown>['setRetainedToolInvocationFault']
>[0]

function retainedFaultKey(input: RetainedFaultInput): string | undefined {
  if (!exactDataFields(input, ['tenant', 'execution', 'control', 'fault'])) return undefined
  const tenant = tenantCodec.encode(input.tenant)
  if (
    !tenant.ok ||
    'failure' in decodeAgentExecutionId(input.execution) ||
    'failure' in decodeAgentOperationId(input.control)
  )
    return undefined
  const key = operationText(tenant.value, input.execution, input.control)
  const fault = input.fault
  if (fault === null) return key
  return exactDataFields(fault, ['kind']) && fault.kind === 'malformed' ? key : undefined
}

type LocalAttachment = Readonly<{
  kind: 'local'
  reference: ToolOperationRef
  parts: ToolOperationParts
}>
type SuppliedAttachment =
  | LocalAttachment
  | Readonly<{ kind: 'malformed'; reference: ToolOperationRef }>

function suppliedAttachment(
  request: Readonly<{ tenant: TenantId; toolOperation?: ToolOperationRef }>,
): SuppliedAttachment | undefined {
  const reference = request.toolOperation
  if (reference === undefined) return undefined
  const resolved = resolveToolOperationRef(reference, request.tenant)
  return 'ok' in resolved
    ? { kind: 'local', reference, parts: resolved.ok }
    : { kind: 'malformed', reference }
}

type Attached =
  | Readonly<{ kind: 'unchanged' }>
  | Readonly<{ kind: 'attached'; record: ToolControlRecord }>

const damaged = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: 'AgentJournal',
  diagnostic,
})

function retainedOperation(
  record: ToolControlRecord,
  invocation: ToolInvocationParts,
  tenant: TenantId,
): Outcome<ToolOperationParts | null, Failure> {
  if (record.toolOperation === null) return succeed(null)
  const diagnostic = 'invalid-retained-tool-operation'
  const retained = resolveToolOperationRef(record.toolOperation, tenant)
  if ('failure' in retained) return fail(damaged(diagnostic))
  return retained.ok.call === invocation.call && retained.ok.admission === invocation.admission
    ? succeed(retained.ok)
    : fail(damaged(diagnostic))
}

function attachToolOperation(
  record: ControlRecord,
  tenant: TenantId,
  recording: AgentOperationId,
  attachment: LocalAttachment | undefined,
): Outcome<Attached, Failure> {
  if (!isToolControl(record)) {
    return attachment === undefined
      ? succeed({ kind: 'unchanged' })
      : fail(invalid('toolOperation', 'not-applicable-to-control'))
  }
  const invocation = resolveToolInvocationRef(record.toolInvocation, tenant)
  if ('failure' in invocation) return fail(damaged('invalid-retained-tool-invocation'))
  const retained = retainedOperation(record, invocation.ok, tenant)
  if ('failure' in retained) return retained
  if (attachment === undefined) return succeed({ kind: 'unchanged' })
  const supplied = attachment.parts
  if (supplied.call !== invocation.ok.call || supplied.admission !== invocation.ok.admission) {
    return fail(conflict(recording))
  }
  if (retained.ok === null) {
    return succeed({
      kind: 'attached',
      record: { ...record, toolOperation: attachment.reference },
    })
  }
  return retained.ok.operation === supplied.operation
    ? succeed({ kind: 'unchanged' })
    : fail(conflict(recording))
}

function attachedRecord(
  record: ControlRecord,
  attached: Attached,
): Readonly<{ updated: ControlRecord; referenceAdded: boolean }> {
  switch (attached.kind) {
    case 'unchanged':
      return { updated: record, referenceAdded: false }
    case 'attached':
      return { updated: attached.record, referenceAdded: true }
  }
}

function acceptanceFailure(
  method: 'openLoop' | 'submit',
  input: ExecutionMutation<unknown>,
  original: OriginalInputAcceptance,
): Failure | undefined {
  const { entry, handoff, outcome } = original
  if (entry.kind !== (method === 'openLoop' ? 'invoke' : 'submit'))
    return invalid(
      'original.entry',
      `not the entry of ${method === 'openLoop' ? 'an invoke' : 'a submit'}`,
    )
  if (entry.operation !== input.operation)
    return invalid('original.entry', 'not the entry of this operation')
  if (entry.execution !== input.execution)
    return invalid('original.entry', 'not an entry of this execution')
  if (
    handoff.execution !== input.execution ||
    handoff.entry !== entry.operation ||
    handoff.input !== (entry.kind === 'invoke' ? entry.initial : entry.value).id
  )
    return invalid('original.handoff', 'not the handoff of this entry')
  if (outcome.request.kind !== 'input' || !sameValue(outcome.request.reference, handoff))
    return invalid('original.outcome', 'not the outcome of this handoff')
  if (!sameValue(outcome.request.entry, entry))
    return invalid('original.outcome', 'the outcome names another entry')
  if (outcome.decision.kind !== 'prepared')
    return invalid('original.outcome', 'the handoff is not prepared')
  if (outcome.origin !== null && outcome.origin.kind !== entry.kind)
    return invalid(
      'original.outcome',
      `the origin is not ${entry.kind === 'invoke' ? 'an invoke' : 'a submit'}`,
    )
  return undefined
}

export function createJournal<P>(
  cell: JournalCell<P>,
  options: MemoryAgentJournalOptions<P> = {},
): MemoryAgentJournal<P> {
  const retainedToolInvocationFaults = options.retainedToolInvocationFaults === true
  const retainedToolInvocationBaselines = new Map<string, ToolInvocationRef>()
  const participants = frozenSet(options.participants ?? [])
  const readLimit = options.readLimit ?? 100
  const eventSchema: Adoption = options.eventSchema ?? DEFAULT_EVENT_SCHEMA
  let admissionRule: Adoption = options.replyAdmissionRule ?? DEFAULT_REPLY_ADMISSION_RULE
  const state = () => cell.state().agent
  const executionKey = (tenant: TenantId, id: AgentExecutionId) => {
    const encoded = tenantCodec.encode(tenant)
    return JSON.stringify([encoded.ok ? encoded.value : null, id])
  }
  const ranges = createInputRanges(cell.namespace, execution =>
    executionKey(execution.tenant, execution.id),
  )

  const writeFaults = new Map<JournalWrite, WriteFault[]>()
  const readFaults = new Map<JournalRead, number>()
  const responses = new Map<JointCommitKind, ParticipantResponse[]>()

  const operationKey = (
    tenant: TenantId,
    execution: AgentExecutionId,
    operation: AgentOperationId,
  ): string | undefined => {
    const text = tenantCodec.encode(tenant)
    return text.ok ? operationText(text.value, execution, operation) : undefined
  }

  const qualificationOf = (action: string) =>
    action === 'preserve' ? 'materials.preserve' : action

  function owned(
    input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
    action: string,
  ): Outcome<Execution, Failure> {
    const rejected = cell.authorize(input, qualificationOf(action))
    if (rejected) return fail(rejected)
    if (cell.gate() !== null)
      return fail({ kind: 'unavailable', owner: 'session-history', diagnostic: cell.gate()! })
    const execution = state().executions.get(executionKey(input.tenant, input.execution))
    if (execution === undefined || !tenantEquals(execution.tenant, input.tenant)) {
      return fail(denied(action))
    }
    return succeed(execution)
  }

  function ownedLoop(
    input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
    action: string,
  ): Outcome<LoopExecution, Failure> {
    const found = owned(input, action)
    if ('failure' in found) return found
    return keepsLoop(found.ok)
      ? succeed(found.ok)
      : fail(invalid('execution', `the execution keeps no loop record for ${action}`))
  }

  function openAdmission(
    action: 'openLoop',
    input: LoopJournalOpen<P>,
    key: string,
  ): Readonly<{ answer: Attempt<Opened> }> | Readonly<{ authority: Authority }> {
    const { originals, runtime } = input
    const existing = state().executions.get(executionKey(input.tenant, input.execution))
    if (existing !== undefined && !tenantEquals(existing.tenant, input.tenant))
      return { answer: answer(fail(denied(action))) }
    const original = recognizedAnswer<Opened>(state(), input, key)
    if (original !== undefined) return { answer: answer(original) }
    if (existing !== undefined) return { answer: answer(fail(conflict(input.operation))) }
    const malformed =
      originals.map(item => acceptanceFailure('openLoop', input, item)).find(Boolean) ??
      openRefusal(originals, runtime)
    if (malformed !== undefined) return { answer: answer(fail(malformed)) }
    if (
      !grantHolds({ ...input, grant: runtime.grant }, 'openLoop') ||
      initialInputs(originals).some(value => value.source === null)
    )
      return { answer: answer(fail(denied(action))) }
    return {
      authority: {
        execution: input.execution,
        executionAttachment: attachmentIdOf(input.execution, 1),
        instance: runtime.instance,
        generation: '1',
        source: attachmentEvidence(input.execution, 'attach', 1, 1),
      },
    }
  }

  function storeOpened(
    input: LoopJournalOpen<P>,
    authority: Authority,
    revision: number,
    serial: number,
    progress: ExecutionProgress,
  ): Execution {
    const scope = admissionScope(input.tenant, input.execution)
    const ledger = originLedger(scope, admissionRule, revision)
    const execution = openedExecution(input, authority, revision, serial, progress, ledger)
    state().executions.set(executionKey(input.tenant, input.execution), execution)
    return execution
  }

  function reservedReceipt(
    method: JointWrite,
    input: ExecutionMutation<P>,
    key: string,
  ): CommandReceipt | undefined {
    const record = operationAnswer(state(), input)
    if (record?.kind === 'committed' && record.key === key) return copy(record.receipt)
    const execution = state().executions.get(executionKey(input.tenant, input.execution))
    if (execution === undefined) return undefined
    const revision = execution.revision + 1
    return receiptOf(
      execution,
      input.operation,
      revision,
      ownEvidence(execution.id, key, revision),
      'applied',
    )
  }

  function receiptOf(
    execution: Execution,
    operation: AgentOperationId,
    revision: number,
    evidence: DurableEvidence,
    state: CommandReceipt['state'],
  ): CommandReceipt {
    return {
      operation,
      execution: execution.id,
      revision: revisionOf(revision),
      evidence,
      state,
    }
  }

  function holds(execution: Execution, authority: Authority): boolean {
    const active = activeAttachment(execution)
    return (
      cell.advances(execution.id, authority) &&
      active !== undefined &&
      active.authority.executionAttachment === authority.executionAttachment &&
      active.authority.generation === authority.generation &&
      active.authority.instance === authority.instance
    )
  }

  function appendEvents(
    execution: Execution,
    bodies: readonly AgentEventBody[],
    cause: DurableEvidence,
  ): void {
    const attachment = latestAttachment(execution)
    if (attachment === undefined) {
      throw new TypeError('the session Journal has an execution without an attachment')
    }
    if (execution.events.at(-1)?.body.kind === 'ended') return
    for (const body of bodies) {
      if (body.kind === 'input-taken') ranges.taken(execution, body.batch)
      execution.events.push({
        execution: execution.id,
        sequence: String(execution.events.length + 1),
        executionAttachment: attachment.authority.executionAttachment,
        schema: eventSchema,
        cause,
        body: copy(body),
      })
    }
    if (bodies.length > 0) {
      cell.notify(execution.id)
    }
  }

  async function write<R>(
    method: JournalWrite,
    input: ExecutionMutation<P>,
    key: string,
    prepare: () => Attempt<R>,
    beforeRecognition?: () => Failure | undefined,
    onDropped?: () => void,
    keeping?: AnswerKeeping<R>,
  ): Promise<Outcome<R, Failure>> {
    const entered = enter(method, input)
    if ('failure' in entered) return entered
    await cell.wait(input, method)
    let decision: JointDecision | null = null
    const { fault } = entered.ok
    const transacted = () =>
      cell.transact(input, method, () =>
        run(method, fault, input, key, prepare, beforeRecognition, decision, onDropped, keeping),
      )
    if (method === 'appendLoop' || method === 'recordResult') {
      const caller = writeCaller(input, method)
      const participates = options.participates?.(input, method) ?? caller.kind !== 'none'
      if (participates && options.qualifyParticipation) {
        const receipt = reservedReceipt(method, input, key)
        if (receipt === undefined) return fail(denied(method))
        const qualified = await options.qualifyParticipation(input, method, receipt)
        if ('failure' in qualified) return qualified
        const current = reservedReceipt(method, input, key)
        if (
          current === undefined ||
          current.revision !== receipt.revision ||
          !sameEvidence(current.evidence, receipt.evidence)
        )
          return fail(outrunParticipation)
        decision = qualified.ok
      }
      if (
        options.prepareResult &&
        (caller.kind === 'custody' || caller.kind === 'processed') &&
        caller.result.producer.kind !== 'compaction'
      ) {
        const refused = beforeRecognition?.()
        if (refused) return fail(refused)
        const preview = prepare()
        if (preview.kind === 'answer') return transacted()
        if (preview.kind === 'unknown')
          return fail({ kind: 'commit-unknown', operation: input.operation })
        const failure = await options.prepareResult(input, method)
        if (failure) return fail(failure)
      }
    }
    return transacted()
  }

  function enter(
    method: JournalWrite,
    input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
  ): Outcome<Readonly<{ fault: WriteFault | undefined }>, Failure> {
    const fault = writeFaults.get(method)?.shift()
    const target = state().executions.get(executionKey(input.tenant, input.execution))
    const foreign =
      target === undefined ? method !== 'openLoop' : !tenantEquals(target.tenant, input.tenant)
    if (foreign) return fail(denied(method))
    const refused = cell.authorize(input, qualificationOf(method))
    if (refused) return fail(refused)
    return succeed({ fault })
  }

  function run<R>(
    method: JournalWrite,
    fault: WriteFault | undefined,
    input: ExecutionMutation<P>,
    key: string,
    prepare: () => Attempt<R>,
    beforeRecognition?: () => Failure | undefined,
    decision: JointDecision | null = null,
    onDropped?: () => void,
    keeping?: AnswerKeeping<R>,
  ): TransactionAnswer<R> {
    const answered = (outcome: Outcome<R, Failure>): TransactionAnswer<R> => ({
      kind: 'answered',
      outcome,
    })
    const at = operationKey(input.tenant, input.execution, input.operation)
    if (at === undefined) return answered(fail(denied(method)))
    const commitUnknown = fail<Failure>({ kind: 'commit-unknown', operation: input.operation })
    const scriptedUnavailable = fail<Failure>({
      kind: 'unavailable',
      owner: JOURNAL_OWNER,
      diagnostic: `${method} is scripted unavailable`,
    })
    const check = (): Failure | undefined => {
      if (beforeRecognition === undefined) return undefined
      const found = owned(input, method)
      return 'failure' in found ? found.failure : beforeRecognition()
    }
    const pending = state().operations.get(at)
    if (pending?.kind === 'pending') {
      if (fault !== undefined)
        return answered(fault.kind === 'unavailable' ? scriptedUnavailable : commitUnknown)
      const rejected = check()
      if (rejected !== undefined) return answered(fail(rejected))
      return answered(pending.key === key ? commitUnknown : fail(conflict(input.operation)))
    }
    const exclude = (reason: 'dropped' | 'no-write') => {
      if (operationAnswer(state(), input) !== undefined) return
      cell.touch()
      state().operations.set(at, {
        kind: 'excluded',
        key,
        execution: input.execution,
        operation: input.operation,
        reason,
        evidence: journalEvidence(
          `${cell.namespace}/${input.execution}/excluded/${input.operation}/${reason}`,
          0,
        ),
      })
    }
    type Run =
      | Readonly<{ kind: 'wrote'; value: R }>
      | Readonly<{ kind: 'answered'; value: Outcome<R, Failure> }>
      | Readonly<{ kind: 'rejected'; failure: Extract<Failure, { kind: 'conflict' }> }>
      | Readonly<{ kind: 'unknown' }>
    const attempt = (): Run => {
      const rejected = check()
      if (rejected !== undefined) return { kind: 'answered', value: fail(rejected) }
      const prepared = prepare()
      if (prepared.kind === 'answer') {
        // A refusal may be an exact repeat whose answer this core has not read: that answer holds.
        if ('failure' in prepared.value) {
          const original = operationAnswer(state(), input, true)
          if (original?.key === key)
            return {
              kind: 'answered',
              value:
                original.kind === 'committed'
                  ? succeed(restoredAnswer(original.value, keeping))
                  : fail(copy(original.failure)),
            }
        }
        return { kind: 'answered', value: prepared.value }
      }
      if (prepared.kind === 'unknown') return prepared
      if (prepared.kind === 'reject') {
        const appended = append(input, key, {
          kind: 'batch',
          facts: prepared.facts,
          blobs: [],
          kinds: [],
          derive: receiptIn,
          project: prepared.project,
        })
        if ('failure' in appended) return { kind: 'answered', value: appended }
        cell.touch()
        fixAnswer(state(), at, input, {
          kind: 'rejected',
          key,
          failure: prepared.failure,
          audit: prepared.audit,
          revision: appended.ok.receipt.revision,
        })
        return { kind: 'rejected', failure: prepared.failure }
      }
      if (prepared.kind === 'batch') {
        const appended = append(input, key, prepared)
        if ('failure' in appended) return { kind: 'answered', value: appended }
        const { value, receipt, advanced } = appended.ok
        if (advanced) {
          const captured = cell.committed(input, method, receipt)
          if (captured) return { kind: 'answered', value: fail(captured) }
          const participation = cell.participate(input, method, receipt, decision)
          if (participation !== undefined) return { kind: 'answered', value: fail(participation) }
        }
        cell.touch()
        fixAnswer(state(), at, input, {
          kind: 'committed',
          key,
          value: keptAnswer(value, keeping),
          receipt,
          ...(prepared.match === undefined ? {} : { match: prepared.match }),
        })
        return { kind: 'wrote', value }
      }
      const _exhaustive: never = prepared
      return _exhaustive
    }

    const decide = (run: Run) => {
      if (run.kind === 'answered') exclude('no-write')
      if (run.kind === 'unknown') hold()
    }
    const hold = () => {
      if (operationAnswer(state(), input) !== undefined) return
      cell.touch()
      state().operations.set(at, {
        kind: 'pending',
        key,
        tenant: input.tenant,
        execution: input.execution,
        operation: input.operation,
        run: () => {
          state().operations.delete(at)
          decide(attempt())
        },
        ...(onDropped === undefined ? {} : { drop: onDropped }),
      })
    }
    if (fault === undefined) {
      const run = attempt()
      if (run.kind === 'wrote') return answered(succeed(run.value))
      if (run.kind === 'answered') return answered(run.value)
      if (run.kind === 'rejected') return run
      hold()
      return answered(commitUnknown)
    }
    if (fault.kind === 'unavailable') return answered(scriptedUnavailable)
    switch (fault.outcome) {
      case 'applied':
        decide(attempt())
        return answered(commitUnknown)
      case 'dropped':
        onDropped?.()
        exclude('dropped')
        return answered(commitUnknown)
      case 'pending':
        hold()
        return answered(commitUnknown)
      default: {
        const _exhaustive: never = fault.outcome
        return _exhaustive
      }
    }
  }

  const mint = { owner: JOURNAL_OWNER, session: cell.namespace }

  function viewOf(execution: AgentExecutionId): ExecutionView {
    return state().view.executions.get(execution) ?? emptyExecutionView(execution)
  }

  function append<R>(
    input: ExecutionMutation<P>,
    key: string,
    prepared: Extract<Attempt<R>, { kind: 'batch' }>,
  ): Outcome<Readonly<{ value: R; receipt: CommandReceipt; advanced: boolean }>, Failure> {
    const before = viewOf(input.execution)
    const attached = prepared.facts.find(fact => fact.kind === 'exec.attached')
    const gen =
      attached?.kind === 'exec.attached'
        ? attached.authority.generation
        : (before.attachments.findLast(item => item.status === 'active')?.authority.generation ??
          before.gen)
    const envelope = { op: input.operation, digest: key, rev: 0, gen, kinds: prepared.kinds }
    const facts = [...unpublishedExclusions(input, before, prepared.facts), ...prepared.facts]
    const built = buildBatch(before, envelope, facts)
    if ('kind' in built) {
      if (built.kind === 'incomplete') return fail(invalid('facts', built.reason))
      return fail(conflict(input.operation))
    }
    const agent = state()
    const pub = agent.view.head + 1
    const current =
      agent.executions.get(executionKey(input.tenant, input.execution))?.revision ?? before.revision
    const advanced = advances({ ...built, pub })
    const rev = advanced ? current + 1 : current
    const batch: PublishedBatch = { ...built, envelope: { ...envelope, rev }, pub }
    const prior = agent.view
    const landed = landOnce(agent, prior, batch)
    if (landed === null) return fail(conflict(input.operation))
    for (const [digest, value] of prepared.blobs)
      if (!agent.blobs.has(digest)) agent.blobs.set(digest, copySharingKept(value))
    agent.log = [...agent.log, batch]
    agent.view = landed
    const folded = agent.view.executions.get(input.execution)
    if (folded === undefined || folded.revision !== rev)
      throw new TypeError('the fold did not reach the revision the envelope names')
    const derived = answerOf(mint, agent.view, batch)
    const minted = batchReceiptOf(mint, agent.view, batch)
    const receipt: CommandReceipt = {
      ...minted,
      evidence: cell.issueEvidence(minted.evidence),
      state: prepared.receiptState ?? minted.state,
    }
    const value = prepared.derive(
      'receipt' in derived ? ({ ...derived, receipt } as Answer) : derived,
    )
    prepared.project(batch, folded)
    return succeed({ value, receipt, advanced })
  }

  function ownEvidence(
    execution: AgentExecutionId,
    key: string,
    revision: number,
  ): DurableEvidence {
    const coordinates = { execution, pub: state().view.head + 1, envelope: { digest: key } }
    return cell.issueEvidence(batchEvidence(mint, coordinates as PublishedBatch, revision))
  }

  function attachmentEvidence(
    execution: AgentExecutionId,
    what: 'attach' | 'handoff',
    ordinal: number,
    revision: number,
  ): DurableEvidence {
    return cell.issueEvidence(
      journalEvidence(`${cell.namespace}/${execution}/${what}/${ordinal}`, revision),
    )
  }

  function plannedReceipt(
    execution: Execution,
    operation: AgentOperationId,
    key: string,
  ): CommandReceipt {
    const pub = state().view.head + 1
    const revision = execution.revision + 1
    const coordinates = { execution: execution.id, pub, envelope: { digest: key } }
    const evidence = cell.issueEvidence(
      batchEvidence(mint, coordinates as PublishedBatch, revision),
    )
    return receiptOf(execution, operation, revision, evidence, 'applied')
  }

  function unpublishedExclusions(
    input: Pick<ExecutionMutation<P>, 'tenant' | 'execution'>,
    before: ExecutionView,
    facts: readonly FactBody[],
  ): FactBody[] {
    const carried = new Set(
      facts.flatMap(fact => (fact.kind === 'op.excluded' ? [fact.operation] : [])),
    )
    const out: FactBody[] = []
    for (const [at, record] of state().operations.excludedOf(input.execution)) {
      if (at !== operationKey(input.tenant, input.execution, record.operation)) continue
      if (carried.has(record.operation) || before.excluded.has(record.operation)) continue
      // An operation the store answered is not excluded: the answer is read back before deciding.
      if (operationAnswer(state(), { ...input, operation: record.operation }, true) !== undefined)
        continue
      out.push({
        kind: 'op.excluded',
        operation: record.operation,
        reason: record.reason,
        evidence: copy(record.evidence),
        predecessor: null,
      })
    }
    return out
  }

  function fencedOperations(execution: Execution): FactBody[] {
    const out: FactBody[] = []
    for (const [, record] of state().operations.pendingOf(execution.id)) {
      if (!pendingOf(record, execution) || record.key.startsWith('received:')) continue
      if (operationAnswer(state(), record, true) !== undefined) continue
      out.push({
        kind: 'op.excluded',
        operation: record.operation,
        reason: 'fence',
        evidence: journalEvidence(
          `${cell.namespace}/${execution.id}/excluded/${record.operation}/fenced`,
          0,
        ),
        predecessor: null,
      })
    }
    return out
  }

  function readFault(method: JournalRead): Outcome<never, Failure> | undefined {
    const count = readFaults.get(method) ?? 0
    if (count === 0) return undefined
    readFaults.set(method, count - 1)
    return fail({
      kind: 'unavailable',
      owner: JOURNAL_OWNER,
      diagnostic: `${method} is scripted unavailable`,
    })
  }

  function pendingOf(record: OperationRecord, execution: Execution): record is Pending {
    return (
      record.kind === 'pending' &&
      record.execution === execution.id &&
      tenantEquals(record.tenant, execution.tenant)
    )
  }

  function fence(execution: Execution): void {
    for (const [key, record] of state().operations.pendingOf(execution.id)) {
      if (!pendingOf(record, execution) || record.key.startsWith('received:')) continue
      state().operations.set(key, {
        kind: 'excluded',
        key: record.key,
        execution: execution.id,
        operation: record.operation,
        reason: 'fence',
        evidence: journalEvidence(
          `${cell.namespace}/${execution.id}/excluded/${record.operation}/fenced`,
          0,
        ),
      })
    }
  }

  function grantHolds(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; grant: DurableEvidence | null }>,
    method: 'openLoop' | 'attach',
  ): boolean {
    if (input.grant === null || options.grant === undefined) return false
    return options.grant({
      principal: input.principal,
      tenant: input.tenant,
      execution: input.execution,
      grant: input.grant,
      method,
    })
  }

  const admissionScope = (tenant: TenantId, id: AgentExecutionId): AdmissionScope =>
    admissionScopeOf(cell.session, tenant, id)

  const readPage = (execution: Execution, after: string | null, limit: number) =>
    eventPage(
      { table: state(), namespace: cell.namespace, readLimit, mint, eventSchema },
      execution,
      after,
      limit,
      () => cell.quarantine('confirmed original event gap'),
    )

  const port: AgentJournal<P> = {
    capabilities: Object.freeze({ coordination: 'coordinated' as const, participants }),

    attach(input) {
      const key = semanticKey('attach', input)
      return write('attach', input, key, () => {
        const found = ownedLoop(input, 'attach')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognizedAnswer<{ receipt: CommandReceipt; authority: Authority }>(
          state(),
          input,
          key,
        )
        if (original !== undefined) return answer(original)
        if (execution.state.kind === 'ended') return answer(fail({ kind: 'terminal' }))
        if (!grantHolds(input, 'attach')) return answer(fail(denied('attach')))
        const old = activeAttachment(execution)
        if (old !== undefined && input.takeover === null) {
          return answer(fail({ kind: 'changed' }))
        }
        if (old === undefined && execution.state.kind !== 'suspended') {
          return answer(fail({ kind: 'changed' }))
        }
        const revision = execution.revision + 1
        const ordinal = execution.attachments.length + 1
        const authority: Authority = {
          execution: execution.id,
          executionAttachment: attachmentIdOf(execution.id, ordinal),
          instance: input.instance,
          generation: String(ordinal),
          source: attachmentEvidence(execution.id, 'attach', ordinal, revision),
        }
        const fenced = fencedOperations(execution)
        return {
          kind: 'batch',
          facts: [
            {
              kind: 'exec.attached',
              authority,
              grant: input.grant,
              basis: { kind: 'recovery', recovery: input.recovery, takeover: input.takeover },
            },
            ...fenced,
            {
              kind: 'cursor.moved',
              step: stepOf(execution),
              members: { state: 'reconciling' },
            },
          ],
          blobs: [],
          kinds: [],
          derive: derived => {
            if (derived.kind !== 'authority') throw new TypeError('an attach answers its Authority')
            return { receipt: derived.receipt, authority: derived.authority }
          },
          project: (_batch, view) => {
            fence(execution)
            if (old !== undefined) old.status = 'superseded'
            execution.attachments.push({
              authority,
              grant: input.grant,
              status: 'active',
              handoff: null,
              handoffRevision: 0,
            })
            execution.state = { kind: 'reconciling' }
            execution.revision = view.revision
          },
        }
      })
    },

    detach(input) {
      const key = semanticKey('detach', input)
      return write('detach', input, key, () => {
        const found = ownedLoop(input, 'detach')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognizedAnswer<DurableEvidence>(state(), input, key)
        if (original !== undefined) return answer(original)
        const target = execution.attachments.find(
          attachment =>
            attachment.authority.executionAttachment === input.authority.executionAttachment,
        )
        if (target === undefined) return answer(fail(denied('detach')))
        if (target.status === 'superseded') return answer(fail({ kind: 'stale-advance' }))
        if (target.handoff !== null) {
          const handoff = target.handoff
          return recognitionOf(
            reachedStamp(state(), execution.id, target.handoffRevision),
            target.handoffRevision,
            () => copy(handoff),
          )
        }
        if (execution.state.kind === 'ended') return answer(fail({ kind: 'terminal' }))
        if (!holds(execution, input.authority)) return answer(fail({ kind: 'stale-advance' }))
        const revision = execution.revision + 1
        const ordinal = execution.attachments.indexOf(target) + 1
        const handoff = attachmentEvidence(execution.id, 'handoff', ordinal, revision)
        return {
          kind: 'batch',
          facts: [
            {
              kind: 'exec.detached',
              attachment: target.authority.executionAttachment,
              handoff,
            },
            {
              kind: 'cursor.moved',
              step: stepOf(execution),
              members: { state: 'suspended' },
            },
          ],
          blobs: [],
          kinds: [],
          derive: derived => {
            if (derived.kind !== 'detached') throw new TypeError('a detach answers its handoff')
            return derived.handoff
          },
          project: (_batch, view) => {
            target.status = 'detached'
            target.handoff = handoff
            target.handoffRevision = view.revision
            execution.state = { kind: 'suspended', handoff }
            execution.revision = view.revision
          },
        }
      })
    },

    submit(input) {
      const key = semanticKey('submit', input)
      return write('submit', input, key, () => {
        const found = owned(input, 'submit')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognizedAnswer<CommandReceipt>(state(), input, key)
        if (original !== undefined) return answer(original)
        const lineage = input.lineage
        if (lineage.kind === 'new-input') {
          const malformed = acceptanceFailure('submit', input, lineage.original)
          if (malformed !== undefined) return answer(fail(malformed))
          const entry = lineage.original.entry
          if (entry.kind !== 'submit' || !sameValue(entry.value, input.value))
            return answer(fail(invalid('lineage', 'the entry does not carry this value')))
        } else if (lineage.original.entry.operation === input.operation) {
          return answer(fail(invalid('lineage', 'a recognizing operation is not the original one')))
        }
        if (execution.state.kind === 'ended') return answer(fail({ kind: 'terminal' }))
        const accepted = acceptedInput(state(), execution, input.value.id, lineage.kind)
        const known = accepted?.value
        if (lineage.kind === 'recognize-input') {
          const entry = lineage.original.entry
          const record = operationAnswer(state(), { ...input, operation: entry.operation }, true)
          const acceptedValue = entry.kind === 'invoke' ? entry.initial : entry.value
          if (record?.kind !== 'committed' || known === undefined || known.id !== acceptedValue.id)
            return answer(
              fail({
                kind: 'unavailable',
                owner: JOURNAL_OWNER,
                diagnostic: 'the original acceptance of the recognized input is not on record',
              }),
            )
          if (semanticKey('input', known) !== semanticKey('input', input.value))
            return answer(fail(conflict(input.operation)))
          const stored = heldHandoff(state(), execution, lineage.original.handoff)
          if (
            stored === undefined ||
            !sameValue(stored.request, lineage.original.outcome.request) ||
            stored.resolution?.kind !== 'recorded' ||
            !sameValue(stored.resolution.outcome.origin, lineage.original.outcome.origin)
          )
            return answer(fail(invalid('lineage', 'the original lineage is not the one on record')))
          const at = accepted!.revision
          const reached = reachedStamp(state(), execution.id, at)
          return recognitionBatch(
            reached?.op === entry.operation ? reached : undefined,
            at,
            'accepted',
          )
        }
        if (known !== undefined) return answer(fail(conflict(input.operation)))
        if (input.value.source === null) return answer(fail(denied('submit')))
        const acceptance = lineage.original
        const outcome = acceptance.outcome
        return {
          kind: 'batch',
          facts: [
            {
              kind: 'input.accepted',
              input: input.value.id,
              entry: acceptance.handoff.entry,
              message: refOf(input.value.content),
              source: copy(input.value.source),
              priority: input.value.priority,
              watermark: copy(outcome.record),
            },
            {
              kind: 'handoff.resolved',
              handoff: copy(acceptance.handoff),
              resolution: 'recorded',
              outcome: refOf(outcome),
              history: copy(outcome.record),
            },
          ],
          blobs: [blobOf(input.value.content), blobOf(outcome)],
          kinds: [],
          derive: receiptIn,
          receiptState: 'accepted',
          project: (_batch, view) => {
            execution.inputs.push(copy(input.value))
            execution.inputRevisions.set(input.value.id, view.revision)
            execution.handoffs.push(inputHandoff(acceptance, input.operation, view.revision))
            execution.revision = view.revision
          },
        }
      })
    },

    control(request) {
      const input = {
        principal: request.principal,
        tenant: request.tenant,
        execution: request.execution,
        operation: request.operation,
        command: copy(request.command),
      }
      const key = semanticKey('control', input)
      return write('control', input, key, () => {
        const found = owned(input, 'control')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognizedAnswer<CommandReceipt>(state(), input, key)
        if (original !== undefined) return answer(original)
        if (execution.state.kind === 'ended') return answer(fail({ kind: 'terminal' }))
        const target = controlTarget(input.command, pendingCalls(execution), execution.tenant)
        if ('failure' in target) return answer(target)
        const evidence = ownEvidence(execution.id, key, execution.revision + 1)
        const record: ControlRecord = {
          operation: input.operation,
          ...copy(target.ok),
          stages: { accepted: { state: 'reached', source: evidence } },
        }
        return {
          kind: 'batch',
          facts: [controlStageOf(record, 'accepted', 'reached', evidence)],
          blobs: [],
          kinds: [],
          derive: receiptIn,
          receiptState: 'accepted',
          project: (_batch, view) => {
            execution.controls.push(record)
            execution.revision = view.revision
            appendEvents(
              execution,
              [
                {
                  kind: 'control',
                  operation: input.operation,
                  stage: 'accepted',
                  state: 'reached',
                  source: evidence,
                },
              ],
              evidence,
            )
          },
        }
      })
    },

    acknowledge(input) {
      const key = semanticKey('acknowledge', input)
      return write('acknowledge', input, key, () => {
        const found = owned(input, 'acknowledge')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognizedAnswer<CommandReceipt>(state(), input, key)
        if (original !== undefined) return answer(original)
        const through = sequenceOf(input.through)
        if (through === undefined || through < 1 || through > execution.events.length)
          return answer(fail(invalid('through', 'beyond the emitted events')))
        if (through <= execution.acknowledged)
          return recognitionBatch(
            reachedStamp(state(), execution.id, execution.acknowledgedAt),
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

    recordResult(input) {
      const key = semanticKey('recordResult', input)
      const prepare = (): Attempt<CommandReceipt> => {
        const found = owned(input, 'recordResult')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognizedAnswer<CommandReceipt>(state(), input, key)
        if (original !== undefined) return answer(original)
        if (
          !input.result.version ||
          !completeEvidence(input.result.source) ||
          (input.release.kind === 'confirmed' && !completeEvidence(input.release.receipt))
        )
          return answer(fail(invalid('result', 'incomplete original result or release evidence')))
        const rejected = answer<CommandReceipt>(fail(conflict(input.operation)))
        const transfer = input.transfer
        if (
          transfer.kind !== 'none' &&
          (semanticKey('result', transfer.result) !== semanticKey('result', input.result) ||
            transfer.consumption !== input.consumption)
        ) {
          return rejected
        }
        const known = execution.results.find(
          item =>
            sameResultKey(item.result, input.result) && item.consumption === input.consumption,
        )
        if (
          known !== undefined &&
          semanticKey('result', known.result) !== semanticKey('result', input.result)
        ) {
          return rejected
        }
        let custody = known?.custody ?? null
        let completion = known?.completion ?? null
        if (transfer.kind === 'custody') {
          if (custody !== null && !sameEvidence(custody, transfer.retained)) return rejected
          custody = transfer.retained
        }
        if (transfer.kind === 'processed') {
          if (completion !== null && !sameEvidence(completion, transfer.completion)) return rejected
          completion = transfer.completion
        }
        const previous = known?.release ?? { kind: 'pending' as const }
        if (previous.kind === 'confirmed') {
          if (
            input.release.kind !== 'confirmed' ||
            !sameEvidence(previous.receipt, input.release.receipt)
          ) {
            return rejected
          }
        }
        if (input.release.kind === 'confirmed' && custody === null && completion === null) {
          return rejected
        }
        const responsibility: ResultResponsibility = {
          result: copy(input.result),
          consumption: input.consumption,
          custody,
          completion,
          release: copy(input.release),
        }
        const resultKey = semanticKey('responsibility', [
          input.result.producer,
          input.result.version,
          input.consumption,
        ])
        if (
          known !== undefined &&
          semanticKey('responsibility', known) === semanticKey('responsibility', responsibility)
        ) {
          const at = execution.resultRevisions.get(resultKey) ?? execution.revision
          return recognitionBatch(reachedStamp(state(), execution.id, at), at, 'applied')
        }
        const evidence = ownEvidence(execution.id, key, execution.revision + 1)
        const call = producerCallOf(input.result)
        const handled = (stage: ResultStage, basis: DurableEvidence): FactBody => ({
          kind: 'result.handled',
          consumption: input.consumption,
          result: call,
          stage,
          evidence: copy(basis),
          step: null,
        })
        const facts: FactBody[] = []
        if (known === undefined) facts.push(handled('recorded', evidence))
        if (custody !== null && (known?.custody ?? null) === null)
          facts.push(handled('custody', custody))
        if (completion !== null && (known?.completion ?? null) === null)
          facts.push(handled('processed', completion))
        if (input.release.kind === 'confirmed' && previous.kind !== 'confirmed')
          facts.push(handled('released', input.release.receipt))
        return {
          kind: 'batch',
          facts,
          blobs: [],
          kinds:
            transfer.kind === 'none' || input.result.producer.kind === 'compaction'
              ? []
              : [transfer.kind],
          derive: receiptIn,
          project: (_batch, view) => {
            const index = execution.results.indexOf(known ?? responsibility)
            if (index === -1) execution.results.push(responsibility)
            else execution.results[index] = responsibility
            execution.resultRevisions.set(resultKey, view.revision)
            execution.revision = view.revision
          },
        }
      }
      const beforeRecognition = (): Failure | undefined =>
        options.custodian !== undefined &&
        !options.custodian({
          principal: input.principal,
          tenant: input.tenant,
          execution: input.execution,
        })
          ? denied('recordResult')
          : undefined
      return write('recordResult', input, key, prepare, beforeRecognition)
    },

    async recordControl(request) {
      const method = 'recordControl'
      const entered = enter(method, request)
      if ('failure' in entered) return entered
      const attachment = suppliedAttachment(request)
      const input = {
        principal: request.principal,
        tenant: request.tenant,
        execution: request.execution,
        operation: request.operation,
        target: request.target,
        stage: request.stage,
        state: request.state,
        source: copy(request.source),
      }
      const key = semanticKey(
        method,
        attachment === undefined
          ? input
          : {
              ...input,
              toolOperation: attachment.kind === 'local' ? attachment.parts : attachment.reference,
            },
      )
      await cell.wait(input, method)
      return cell.transact(input, method, () =>
        run(method, entered.ok.fault, input, key, () => {
          const found = owned(input, method)
          if ('failure' in found) return answer(found)
          const execution = found.ok
          const original = recognizedAnswer<CommandReceipt>(state(), input, key)
          if (original !== undefined) return answer(original)
          if (attachment?.kind === 'malformed') {
            return answer(fail(invalid('toolOperation', 'malformed-tool-operation-reference')))
          }
          const index = execution.controls.findIndex(record => record.operation === input.target)
          const record = execution.controls[index]
          if (record === undefined)
            return answer(fail(invalid('target', 'not a control of this execution')))
          const attached = attachToolOperation(record, input.tenant, input.operation, attachment)
          if ('failure' in attached) return answer(attached)
          const { updated, referenceAdded } = attachedRecord(record, attached.ok)
          if (!STAGES[record.command.kind].has(input.stage)) {
            return answer(fail(invalid('stage', `not a stage of ${record.command.kind}`)))
          }
          const fact = record.stages[input.stage]
          const stageKey = JSON.stringify([input.target, input.stage])
          const sameFact =
            fact !== undefined &&
            fact.state === input.state &&
            sameEvidence(fact.source, input.source)
          if (sameFact && !referenceAdded) {
            const first = execution.stageReceipts.get(stageKey)
            if (first !== undefined) {
              const at = Number(first.revision)
              return recognitionBatch(reachedStamp(state(), execution.id, at), at, 'applied')
            }
          }
          const ended = execution.state.kind === 'ended'
          if (
            ended &&
            !sameFact &&
            fact?.state !== 'reached' &&
            (input.stage === 'intent-established' || input.stage === 'qualification-revoked')
          ) {
            return answer(fail({ kind: 'terminal' }))
          }
          if (!sameFact && fact !== undefined && fact.state === 'reached') {
            const audit = ownEvidence(execution.id, key, execution.revision + 1)
            return {
              kind: 'reject',
              failure: conflict(input.operation),
              audit,
              facts: [{ kind: 'control.rejected', control: input.target, audit }],
              project: (_batch, view) => {
                execution.revision = view.revision
              },
            }
          }
          const evidence = ownEvidence(execution.id, key, execution.revision + 1)
          const changed: ControlRecord = {
            ...updated,
            stages: {
              ...record.stages,
              [input.stage]: { state: input.state, source: copy(input.source) },
            },
          }
          let written: CommandReceipt | undefined
          return {
            kind: 'batch',
            facts: [controlStageOf(changed, input.stage, input.state, copy(input.source))],
            blobs: [],
            kinds: [],
            derive: derived => (written = receiptIn(derived)),
            project: (_batch, view) => {
              execution.controls[index] = changed
              if (!sameFact) {
                if (written === undefined)
                  throw new TypeError('append derives the receipt before it projects the batch')
                execution.stageReceipts.set(stageKey, written)
              }
              execution.revision = view.revision
              if (ended || sameFact) return
              appendEvents(
                execution,
                [
                  {
                    kind: 'control',
                    operation: input.target,
                    stage: input.stage,
                    state: input.state,
                    source: input.source,
                  },
                ],
                evidence,
              )
            },
          }
        }),
      )
    },

    async inputAcceptance(input) {
      const found = owned(input, 'inputAcceptance')
      if ('failure' in found) return found
      return succeed(copy(inputAcceptanceOf(state(), found.ok, viewOf(found.ok.id), input.input)))
    },

    async inputs(input) {
      const fault = readFault('inputs')
      if (fault !== undefined) return fault
      const found = owned(input, 'inputs')
      if ('failure' in found) return found
      const execution = found.ok
      const range = ranges.watermarkRange(execution, input.watermark.record)
      if (
        range === undefined ||
        !sameEvidence(
          input.watermark,
          journalEvidence(
            `${cell.namespace}/${execution.id}/inputs/${range.from}-${range.to}`,
            range.to,
          ),
        )
      )
        return fail(invalid('watermark', 'not a watermark of this execution'))
      const id = batchIdOf(execution.id, range.from, range.to)
      ranges.minted(execution, id, range)
      const taken = execution.inputs.slice(range.from, range.to)
      return succeed({
        batch: {
          id,
          watermark: copy(input.watermark),
          ordered: taken.map(accepted => accepted.id),
        },
        messages: copy(taken.map(accepted => accepted.content)),
      })
    },

    async query(input) {
      const qualification = cell.authorize(input, 'query')
      if (qualification) return fail(qualification)
      const rejected = receiving.queryQualification(input)
      if (rejected) return fail(rejected)
      const fault = readFault('query')
      if (fault !== undefined) return fault
      const execution = state().executions.get(executionKey(input.tenant, input.execution))
      if (execution !== undefined && !tenantEquals(execution.tenant, input.tenant)) {
        return fail(denied('query'))
      }
      const at = operationKey(input.tenant, input.execution, input.operation)
      const held = at === undefined ? undefined : state().operations.get(at)
      const record =
        held ?? (execution === undefined ? undefined : operationAnswer(state(), input, true))
      if (execution === undefined && record === undefined) return fail(denied('query'))
      if (record === undefined || record.kind === 'pending') return succeed({ kind: 'unknown' })
      if (record.kind === 'excluded') {
        return succeed({ kind: 'excluded', evidence: copy(record.evidence) })
      }
      if (record.kind === 'rejected') {
        return succeed({
          kind: 'rejected',
          failure: copy(record.failure),
          audit: copy(record.audit),
          revision: record.revision,
        })
      }
      return succeed({ kind: 'committed', receipt: copy(record.receipt) })
    },

    output: {
      async read(input) {
        const fault = readFault('read')
        if (fault !== undefined) return fault
        const found = owned(input, 'read')
        if ('failure' in found) return found
        return readPage(found.ok, input.after, input.limit)
      },

      async *events(input) {
        let after = input.after
        while (!input.signal.aborted) {
          const fault = readFault('read')
          if (fault !== undefined) {
            yield fault
            return
          }
          const found = owned(input, 'events')
          if ('failure' in found) {
            yield found
            return
          }
          const execution = found.ok
          const page = readPage(execution, after, readLimit)
          if ('failure' in page || page.ok.kind === 'gap') {
            yield page
            return
          }
          if (page.ok.events.length > 0) {
            yield page
            after = page.ok.next
            if (page.ok.events.some(event => event.body.kind === 'ended')) return
            continue
          }
          if (execution.state.kind === 'ended') return
          await new Promise<void>(resolve => {
            const wake = () => {
              input.signal.removeEventListener('abort', wake)
              cell.waiters(execution.id).delete(wake)
              resolve()
            }
            cell.waiters(execution.id).add(wake)
            input.signal.addEventListener('abort', wake, { once: true })
          })
        }
      },
    },
  }

  const receiving = createJournalReceiving<P>({
    owned,
    operations: () => state().operations,
    answered: (input, need) => operationAnswer(state(), input, need),
    closedBinding: (input, reference) => closedBindingOf(state(), input.execution, reference),
    closed: state,
    viewOf,
    authorize: cell.authorize,
    gate: cell.gate,
    state: () => cell.state().receiving,
    mutate: action => cell.mutate(action),
    touch: () => cell.touch(),
    namespace: cell.namespace,
    operationKey,
    write,
    holds,
    receiptOf,
    ownEvidence,
    projectEntry: (execution, entry, cause) => {
      appendEvents(execution, [{ kind: 'entry', entry }], cause)
      landEntry(state(), execution, entry)
    },
    ...(options.custodian === undefined ? {} : { custodian: options.custodian }),
  })
  function outputOf(execution: Execution): ExecutionStatus['output'] {
    const emitted = execution.events.length
    return {
      emittedThrough: emitted === 0 ? null : String(emitted),
      acknowledgedThrough: execution.acknowledged === 0 ? null : String(execution.acknowledged),
    }
  }

  async function status(
    input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
  ): Reply<ExecutionStatus> {
    const fault = readFault('status')
    if (fault !== undefined) return fault
    const found = owned(input, 'status')
    if ('failure' in found) return found
    return succeed({ revision: revisionOf(found.ok.revision), output: outputOf(found.ok) })
  }

  const loops = createLoopJournal<P>({
    write,
    admit: (input, key) => openAdmission('openLoop', input, key),
    derive: openedIn,
    store: (input, authority, revision, serial, loop) =>
      storeOpened(input, authority, revision, serial, { loop }),
    owned: ownedLoop,
    recognized: (input, key) => recognizedAnswer(state(), input, key),
    holds,
    readFault,
    ownEvidence,
    plannedReceipt,
    appendEvents,
    watermarkOf: execution => ranges.watermarkOf(execution),
    admissionScope: execution => admissionScope(execution.tenant, execution.id),
    standingOf: execution => ({
      history: journalEvidence(`${cell.namespace}/${execution.id}/history`, execution.revision),
      executionAttachment: activeAttachment(execution)?.authority ?? null,
    }),
    participation: kind => participation(responses, kind),
    participates: kind => participants.has(kind),
    receiving,
    retained: received => cell.state().receiving.materials.get(canonical(received)),
    viewOf,
    damaged,
  })

  return {
    port,
    loopPort: loops.port,
    status,
    provider: { journal: port, ...receiving.ports },
    targets: receiving.targets,
    toolTargets: receiving.toolTargets,
    receiving: receiving.controls,
    durability: 'none',
    setRetainedToolInvocationFault(input) {
      return cell.mutateExecution(input.execution, () => {
        if (!retainedToolInvocationFaults) return { kind: 'rejected', reason: 'disabled' }
        const key = retainedFaultKey(input)
        if (key === undefined) return { kind: 'rejected', reason: 'invalid-input' }
        const execution = state().executions.get(executionKey(input.tenant, input.execution))
        if (
          execution === undefined ||
          execution.loop !== null ||
          !tenantEquals(execution.tenant, input.tenant)
        ) {
          return { kind: 'rejected', reason: 'target-unavailable' }
        }
        const index = execution.controls.findIndex(record => record.operation === input.control)
        const record = execution.controls[index]
        if (record === undefined) return { kind: 'rejected', reason: 'target-unavailable' }
        if (!isToolControl(record)) return { kind: 'rejected', reason: 'not-tool-control' }
        const original = retainedToolInvocationBaselines.get(key)
        if (input.fault === null) {
          if (original !== undefined) {
            execution.controls[index] = { ...record, toolInvocation: original }
            retainedToolInvocationBaselines.delete(key)
          }
          return { kind: 'cleared' }
        }
        if (original === undefined) retainedToolInvocationBaselines.set(key, record.toolInvocation)
        execution.controls[index] = {
          ...record,
          toolInvocation: MALFORMED_RETAINED_TOOL_INVOCATION,
        }
        return { kind: 'applied' }
      })
    },
    failNext(method, fault) {
      const queue = writeFaults.get(method) ?? []
      queue.push(fault)
      writeFaults.set(method, queue)
    },
    failNextRead(method) {
      readFaults.set(method, (readFaults.get(method) ?? 0) + 1)
    },
    respond(kind, response) {
      const queue = responses.get(kind) ?? []
      queue.push(response)
      responses.set(kind, queue)
    },
    settle(execution, operation, outcome, tenant) {
      return cell.mutateExecution(execution, () => {
        const matches = [...state().executions.values()].filter(value => value.id === execution)
        const owner = tenant ?? (matches.length === 1 ? matches[0]?.tenant : undefined)
        if (owner === undefined && matches.length > 1) return false
        for (const [key, record] of state().operations.pendingOf(execution)) {
          if (
            record.operation !== operation ||
            (owner !== undefined && !tenantEquals(record.tenant, owner))
          ) {
            continue
          }
          if (outcome === 'applied') record.run()
          else {
            record.drop?.()
            state().operations.set(key, {
              kind: 'excluded',
              key: record.key,
              execution,
              operation,
              reason: 'dropped',
              evidence: journalEvidence(
                `${cell.namespace}/${execution}/excluded/${operation}/dropped`,
                0,
              ),
            })
          }
          return true
        }
        return false
      })
    },
    applyRetention(id, tenant) {
      return cell.mutateExecution(id, () => {
        const matches = [...state().executions.values()].filter(
          value => value.id === id && (tenant === undefined || tenantEquals(tenant, value.tenant)),
        )
        const execution = matches.length === 1 ? matches[0] : undefined
        if (execution === undefined) return 0
        const before = execution.retainedFrom
        execution.retainedFrom = Math.max(execution.retainedFrom, execution.acknowledged + 1)
        return execution.retainedFrom - before
      })
    },
  }
}
